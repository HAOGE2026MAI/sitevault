// Injected on demand by the service worker (chrome.scripting.executeScript).
// Fills the login form in the current frame; never receives vault data unless
// the user explicitly clicks "填充" for a specific account.

(() => {
  if (window.__siteVaultInjected) {
    return;
  }
  window.__siteVaultInjected = true;

  const USER_HINT = /user|email|e-mail|login|account|phone|mobile|账号|用户名|邮箱|手机/i;
  const OTP_HINT = /otp|one.?time|2fa|two.?factor|token|verif|security.?code|验证码|动态码|校验码/i;

  function isVisible(el) {
    if (!el || el.disabled || el.readOnly) {
      return false;
    }
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  }

  function collectInputs(root, out = []) {
    if (!root || !root.querySelectorAll) {
      return out;
    }
    for (const el of root.querySelectorAll('input, textarea')) {
      out.push(el);
      if (el.shadowRoot) {
        collectInputs(el.shadowRoot, out);
      }
    }
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) {
        collectInputs(el.shadowRoot, out);
      }
    }
    return out;
  }

  function inputKind(el) {
    return String(el.getAttribute('type') || (el.tagName === 'TEXTAREA' ? 'textarea' : 'text')).toLowerCase();
  }

  function clues(el) {
    return [
      el.getAttribute('name'),
      el.id,
      el.getAttribute('placeholder'),
      el.getAttribute('aria-label'),
      el.getAttribute('autocomplete'),
      el.getAttribute('data-testid'),
    ]
      .filter(Boolean)
      .join(' ');
  }

  function scorePassword(el) {
    let score = 0;
    const autocomplete = String(el.getAttribute('autocomplete') || '').toLowerCase();
    if (autocomplete === 'current-password') {
      score += 12;
    }
    if (autocomplete === 'new-password') {
      score -= 6;
    }
    if (/password|passwd|pwd|密码/i.test(clues(el))) {
      score += 4;
    }
    const form = el.form;
    if (form && form.querySelector('input[type="text"], input[type="email"], input[type="tel"]')) {
      score += 3;
    }
    const rect = el.getBoundingClientRect();
    score += Math.min(3, Math.log10(Math.max(10, rect.width * rect.height)) / 2);
    return score;
  }

  function findPasswordField(inputs) {
    const candidates = inputs
      .filter((el) => inputKind(el) === 'password' && isVisible(el))
      .map((el) => ({ el, score: scorePassword(el) }))
      .sort((a, b) => b.score - a.score);
    return candidates[0]?.el || null;
  }

  function scoreUsername(el, passwordField) {
    let score = 0;
    const autocomplete = String(el.getAttribute('autocomplete') || '').toLowerCase();
    if (autocomplete === 'username' || autocomplete === 'email') {
      score += 12;
    }
    if (inputKind(el) === 'email') {
      score += 6;
    }
    if (USER_HINT.test(clues(el))) {
      score += 6;
    }
    if (passwordField && el.form && el.form === passwordField.form) {
      score += 5;
    }
    return score;
  }

  function findUsernameField(inputs, passwordField) {
    const textKinds = new Set(['text', 'email', 'tel', 'number', '']);
    const candidates = inputs
      .filter((el) => textKinds.has(inputKind(el)) && isVisible(el))
      .filter((el) => !OTP_HINT.test(clues(el)))
      .map((el) => ({ el, score: scoreUsername(el, passwordField) }))
      .filter((candidate) => candidate.score >= 5)
      .sort((a, b) => b.score - a.score);
    return candidates[0]?.el || null;
  }

  function findOtpField(inputs) {
    const candidates = inputs
      .filter((el) => isVisible(el) && inputKind(el) !== 'password' && inputKind(el) !== 'hidden')
      .map((el) => {
        let score = 0;
        const autocomplete = String(el.getAttribute('autocomplete') || '').toLowerCase();
        if (autocomplete === 'one-time-code') {
          score += 14;
        }
        if (OTP_HINT.test(clues(el))) {
          score += 5;
        }
        if (/^\d{5,8}$/.test(String(el.maxLength))) {
          score += 2;
        }
        return { el, score };
      })
      .filter((candidate) => candidate.score >= 5)
      .sort((a, b) => b.score - a.score);
    return candidates[0]?.el || null;
  }

  function setValue(el, value) {
    if (!el || value === undefined || value === null) {
      return false;
    }
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    try {
      el.focus({ preventScroll: true });
    } catch {
      // ignore focus failures
    }
    if (descriptor?.set) {
      descriptor.set.call(el, String(value));
    } else {
      el.value = String(value);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function fill(data) {
    const inputs = collectInputs(document);
    const passwordField = findPasswordField(inputs);
    const usernameField = findUsernameField(inputs, passwordField);
    const otpField = findOtpField(inputs);

    const filled = { username: false, password: false, totp: false };
    if (data.username && usernameField) {
      filled.username = setValue(usernameField, data.username);
    }
    if (data.password && passwordField) {
      filled.password = setValue(passwordField, data.password);
    }
    if (data.totp && otpField) {
      filled.totp = setValue(otpField, data.totp);
    }

    if (passwordField) {
      try {
        passwordField.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch {
        // ignore
      }
    }
    return { filled };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== 'sv:fill') {
      return false;
    }
    try {
      sendResponse(fill(message.data || {}));
    } catch (error) {
      sendResponse({ filled: {}, error: String(error?.message || error) });
    }
    return false;
  });
})();
