// Shared validation for user-supplied logo images. Only raster data URLs are
// accepted: SVG is deliberately excluded because it can carry active content.

export const MAX_LOGO_LENGTH = 400 * 1024;
const LOGO_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

export function sanitizeLogoDataUrl(value) {
  const text = String(value || '').trim();
  if (!text || text.length > MAX_LOGO_LENGTH) {
    return '';
  }
  return LOGO_RE.test(text) ? text : '';
}
