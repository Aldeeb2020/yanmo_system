import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../app.mjs';

export const appFile = fileURLToPath(new URL('../app.mjs', import.meta.url));
export const adminPassword = 'demo-admin';
const today = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

export function dateAfter(days) {
  const date = new Date(today);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'yanmu-check-'));
  const servers = [];
  t.after(async () => {
    try {
      for (const server of servers) {
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  return {
    file: (name) => join(dir, name),
    async start(dbPath, demo = true) {
      const server = await createApp({ dbPath, demo });
      servers.push(server);
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      return 'http://127.0.0.1:' + server.address().port;
    },
  };
}

export class Client {
  constructor(origin, cookie = '') {
    this.origin = origin;
    this.cookie = cookie;
  }

  async fetch(path, { method = 'GET', body, includeCsrf = true } = {}) {
    const headers = {};
    if (this.cookie) headers.cookie = this.cookie;
    if (method !== 'GET' && includeCsrf && this.csrf) headers['x-csrf-token'] = this.csrf;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(this.origin + '/api/' + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const newCookie = response.headers.get('set-cookie');
    if (newCookie) {
      assert.match(newCookie, /HttpOnly/);
      assert.match(newCookie, /SameSite=Strict/);
      this.cookie = newCookie.split(';')[0];
    }
    return response;
  }

  async request(path, { status = 200, ...options } = {}) {
    const response = await this.fetch(path, options);
    const result = await response.json();
    assert.equal(response.status, status, path + ': ' + JSON.stringify(result));
    return result;
  }

  async login(login = 'admin', password = adminPassword) {
    const session = await this.request('login', { method: 'POST', body: { login, password } });
    this.csrf = session.csrf;
    assert.equal(session.user.login, login);
    return session;
  }

  add(kind, body) {
    return this.request(kind, { method: 'POST', body, status: 201 });
  }
}

export async function fixtures(t) {
  const env = workspace(t);
  const dbPath = env.file('demo.db');
  const origin = await env.start(dbPath);
  const admin = new Client(origin);
  await admin.login();
  return { env, dbPath, origin, admin };
}

export function runCli(args) {
  return execFileSync(process.execPath, [appFile, ...args], {
    timeout: 10_000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}
