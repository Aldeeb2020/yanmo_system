import { readFileSync } from 'node:fs';
import { emitKeypressEvents } from 'node:readline';

export async function inputPassword() {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) return readFileSync(0, 'utf8').replace(/\r?\n$/, '');

  const wasRaw = stdin.isRaw;
  const characters = [];
  let firstEntry;
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  return new Promise((resolve, reject) => {
    function finish() {
      stdin.off('keypress', onKeypress);
      stdin.off('end', onCancel);
      stdin.pause();
      stdin.setRawMode(wasRaw);
    }

    function onCancel() {
      finish();
      stderr.write('\n');
      reject(new Error('أُلغِي إعداد كلمة المرور.'));
    }

    function onKeypress(text, key) {
      if (key.ctrl && (key.name === 'c' || key.name === 'd')) return onCancel();
      if (key.name === 'backspace') {
        if (characters.pop() !== undefined) stderr.write('\b \b');
      } else if (key.name === 'return' || key.name === 'enter') {
        const entry = characters.join('');
        characters.length = 0;
        stderr.write('\n');
        if (firstEntry === undefined && entry.length >= 12 && entry.length <= 128) {
          firstEntry = entry;
          stderr.write('أعد كلمة المرور: ');
        } else if (entry === firstEntry) {
          finish();
          resolve(firstEntry);
        } else {
          stderr.write(firstEntry === undefined ? 'اكتب كلمة مرور من 12 إلى 128 حرفًا.\n' : 'كلمتا المرور غير متطابقتين. حاول مجددًا.\n');
          firstEntry = undefined;
          stderr.write('كلمة مرور المدير: ');
        }
      } else if (!key.ctrl && !key.meta && text && !/\p{Cc}/u.test(text)) {
        const typed = Array.from(text);
        characters.push(...typed);
        stderr.write('*'.repeat(typed.length));
      }
    }

    stderr.write('كلمة مرور المدير: ');
    stdin.on('keypress', onKeypress).once('end', onCancel);
    stdin.resume();
  });
}
