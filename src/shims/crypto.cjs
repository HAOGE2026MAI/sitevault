// kdbxweb imports Node's crypto module for its non-browser fallbacks only.
// Every code path we hit uses WebCrypto (globalThis.crypto), so this shim
// keeps esbuild from pulling node builtins into the extension bundle.

module.exports = {
  createHash() {
    throw new Error('node:crypto fallback is unavailable in the extension');
  },
  randomBytes() {
    throw new Error('node:crypto fallback is unavailable in the extension');
  },
};
