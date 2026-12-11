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

/** Reads intrinsic format and pixel dimensions from binary PNG/JPEG/WebP/ICO headers without native deps. */
export function getImageMetadata(buffer) {
  const ext = sniffFavicon(buffer);
  if (!ext) return null;
  const mime = FAVICON_MIME[ext] || 'image/png';
  let width = null;
  let height = null;

  if (ext === 'png' && buffer.length >= 24) {
    width = buffer.readUInt32BE(16);
    height = buffer.readUInt32BE(20);
  } else if (ext === 'ico' && buffer.length >= 8) {
    width = buffer[6] === 0 ? 256 : buffer[6];
    height = buffer[7] === 0 ? 256 : buffer[7];
  } else if (ext === 'webp' && buffer.length >= 30) {
    const chunk = buffer.toString('ascii', 12, 16);
    if (chunk === 'VP8X' && buffer.length >= 30) {
      width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
      height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
    } else if (chunk === 'VP8L' && buffer.length >= 25) {
      const b = buffer.readUInt32LE(21);
      width = (b & 0x3fff) + 1;
      height = ((b >> 14) & 0x3fff) + 1;
    } else if (chunk === 'VP8 ' && buffer.length >= 30) {
      width = buffer.readUInt16LE(26) & 0x3fff;
      height = buffer.readUInt16LE(28) & 0x3fff;
    }
  } else if (ext === 'jpg') {
    let i = 2;
    while (i + 9 < buffer.length) {
      if (buffer[i] !== 0xff) { i += 1; continue; }
      const marker = buffer[i + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        height = buffer.readUInt16BE(i + 5);
        width = buffer.readUInt16BE(i + 7);
        break;
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const len = buffer.readUInt16BE(i + 2);
      if (len < 2) break;
      i += 2 + len;
    }
  }

  return { ext, mime, width, height };
}
