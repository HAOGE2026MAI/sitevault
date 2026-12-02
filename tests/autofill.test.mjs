import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const SOURCE = readFileSync(new URL('../src/content/autofill.js', import.meta.url), 'utf8');

function setup(html) {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://example.com/login',
  });
  const { window } = dom;
  let listener = null;
  window.chrome = {
    runtime: {
      onMessage: {
        addListener(fn) {
          listener = fn;
        },
      },
    },
  };
  // jsdom has no layout; make every element "visible" with a size.
  window.HTMLElement.prototype.getBoundingClientRect = function rect() {
    return { width: 240, height: 28, top: 0, left: 0, right: 240, bottom: 28, x: 0, y: 0, toJSON() {} };
  };
  window.Element.prototype.scrollIntoView = function noop() {};
  window.eval(SOURCE);
  return {
    window,
    fill(data) {
      let result = null;
      listener({ type: 'sv:fill', data }, null, (value) => {
        result = value;
      });
      return result;
    },
  };
}

test('fills username, password and TOTP on a login form', () => {
  const { window, fill } = setup(`<!doctype html><body>
    <form id="login">
      <input id="user" name="username" type="text" autocomplete="username">
      <input id="pass" name="password" type="password" autocomplete="current-password">
      <input id="confirm" name="confirm" type="password" autocomplete="new-password">
      <input id="otp" name="otp" autocomplete="one-time-code" inputmode="numeric">
      <button type="submit">登录</button>
    </form>
  </body>`);

  let inputEvents = 0;
  window.document.getElementById('user').addEventListener('input', () => {
    inputEvents += 1;
  });

  const result = fill({ username: 'alice@example.com', password: 'hunter2', totp: '123456' });
  assert.equal(result.filled.username, true);
  assert.equal(result.filled.password, true);
  assert.equal(result.filled.totp, true);
  assert.equal(window.document.getElementById('user').value, 'alice@example.com');
  assert.equal(window.document.getElementById('pass').value, 'hunter2');
  assert.equal(window.document.getElementById('otp').value, '123456');
  assert.equal(window.document.getElementById('confirm').value, '', 'confirmation field is left alone');
  assert.ok(inputEvents > 0, 'fires input events for framework-driven forms');
});

test('works on a TOTP-only step (no password field)', () => {
  const { window, fill } = setup(`<!doctype html><body>
    <form>
      <label>验证码 <input name="verificationCode" inputmode="numeric" maxlength="6"></label>
    </form>
  </body>`);

  const result = fill({ username: 'alice', password: 'secret', totp: '654321' });
  assert.equal(result.filled.totp, true);
  assert.equal(result.filled.password, false);
  assert.equal(window.document.querySelector('input[name="verificationCode"]').value, '654321');
});

test('does nothing harmful when there is no login form', () => {
  const { fill } = setup('<!doctype html><body><p>Nothing here.</p><input type="search" name="q"></body>');
  const result = fill({ username: 'alice', password: 'secret', totp: '123456' });
  assert.equal(result.filled.username, false);
  assert.equal(result.filled.password, false);
  assert.equal(result.filled.totp, false);
});

test('ignores hidden or disabled password fields', () => {
  const { window, fill } = setup(`<!doctype html><body>
    <form>
      <input name="username" type="text">
      <input id="hiddenPass" name="password" type="password" disabled>
    </form>
  </body>`);
  const result = fill({ username: 'alice', password: 'secret' });
  assert.equal(result.filled.password, false);
  assert.equal(window.document.getElementById('hiddenPass').value, '');
});
