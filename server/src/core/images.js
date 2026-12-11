/** The browser-supplied MIME type is spoofable; confirm the file signature instead. */
export function sniffImage(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** Favicon uploads permit PNG/JPG/WebP plus standard binary .ico icons (blocking untrusted SVG scripts). */
export function sniffFavicon(buffer) {
  const img = sniffImage(buffer);
  if (img) return img;
  if (buffer && buffer.length >= 6 && buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) {
    return 'ico';
  }
  return null;
}

export const IMAGE_MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export const FAVICON_MIME = { ...IMAGE_MIME, ico: 'image/x-icon' };
