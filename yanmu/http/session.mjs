import { SESSION_SECONDS } from '../features/accounts/service.mjs';
import { DomainError } from '../shared/domain.mjs';
import { json, requestBody } from './transport.mjs';

const cookieName = 'yanmu_session';

export function sessionCookie(req) {
  return (req.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
}

function cookieHeader(token, secure, age = SESSION_SECONDS) {
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;
}

function loginLimiter() {
  const attempts = new Map();
  const windowMs = 60_000;
  return (key) => {
    const now = Date.now();
    for (const [ip, record] of attempts) {
      if (record.expires <= now) attempts.delete(ip);
    }
    if (!attempts.has(key) && attempts.size >= 2000) {
      throw new DomainError('حاول تسجيل الدخول بعد دقيقة.', 429);
    }
    const record = attempts.get(key) || { count: 0, expires: now + windowMs };
    if (record.count >= 15) throw new DomainError('محاولات متكررة. حاول مجددًا بعد دقيقة.', 429);
    record.count += 1;
    attempts.set(key, record);
    return () => { record.count = Math.max(0, record.count - 1); };
  };
}

export function deviceName(agent = '') {
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox'
    : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'متصفح';
  const platform = agent.match(/Android|iPhone|iPad|Windows|Macintosh|Linux/i)?.[0];
  return [browser, platform].filter(Boolean).join(' · ');
}

export function createLoginHandler(accounts, { demo, secureCookie }) {
  const limitLogin = loginLimiter();
  return async (req, res, token) => {
    const body = await requestBody(req);
    const releaseAttempt = limitLogin(req.socket.remoteAddress);
    accounts.auditLog?.loginAttempt(body?.login);
    const session = await accounts.login(body?.login, body?.password, {
      demo, device: deviceName(req.headers['user-agent']), address: req.socket.remoteAddress,
    });
    releaseAttempt();
    if (token && /^[a-zA-Z0-9_-]{43}$/.test(token)) accounts.logout(token);
    return json(res, 200, { user: session.user, csrf: session.csrf, demo }, {
      'Set-Cookie': cookieHeader(session.token, secureCookie),
    });
  };
}

export function logout(res, accounts, token, secureCookie, user) {
  accounts.transaction(() => {
    accounts.logout(token);
    accounts.auditLog?.session(user, 'logout');
  });
  return json(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader('', secureCookie, 0) });
}
