import { deflateSync, inflateSync } from 'node:zlib';

const BADGE_SIZE = 96;
const MAX_CACHE_ENTRIES = 256;
const badgeCache = new Map();

// Standard IEEE 802.3 CRC32 lookup table for valid PNG chunks.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Encode an RGBA byte array (width * height * 4) into a valid 8-bit PNG buffer.
 */
export function encodeRgbaPng(rgba, width = BADGE_SIZE, height = BADGE_SIZE) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode a non-interlaced 8-bit PNG buffer into { width, height, rgba }.
 * Returns null if the PNG uses an unsupported format (e.g. interlaced/16-bit).
 */
export function decodePngToRgba(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33) return null;
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i += 1) {
    if (buf[i] !== sig[i]) return null;
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  let trns = null;
  const idatChunks = [];

  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) break;
    const chunk = buf.subarray(dataStart, dataEnd);

    if (type === 'IHDR' && len >= 13) {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
    } else if (type === 'PLTE') {
      palette = chunk;
    } else if (type === 'tRNS') {
      trns = chunk;
    } else if (type === 'IDAT') {
      idatChunks.push(chunk);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!width || !height || width > 2048 || height > 2048 || bitDepth !== 8 || interlace !== 0) {
    return null;
  }
  const channelsByType = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const bpp = channelsByType[colorType];
  if (!bpp || !idatChunks.length) return null;

  let inflated;
  try {
    inflated = inflateSync(Buffer.concat(idatChunks));
  } catch {
    return null;
  }

  const scanLen = width * bpp;
  if (inflated.length < (scanLen + 1) * height) return null;

  const pixels = new Uint8Array(scanLen * height);
  for (let y = 0; y < height; y += 1) {
    const srcRow = y * (scanLen + 1);
    const filter = inflated[srcRow];
    const dstRow = y * scanLen;
    for (let x = 0; x < scanLen; x += 1) {
      const rawByte = inflated[srcRow + 1 + x];
      const left = x >= bpp ? pixels[dstRow + x - bpp] : 0;
      const up = y > 0 ? pixels[(y - 1) * scanLen + x] : 0;
      const upLeft = (y > 0 && x >= bpp) ? pixels[(y - 1) * scanLen + x - bpp] : 0;
      let val = rawByte;
      if (filter === 1) val = (rawByte + left) & 0xff;
      else if (filter === 2) val = (rawByte + up) & 0xff;
      else if (filter === 3) val = (rawByte + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) val = (rawByte + paethPredictor(left, up, upLeft)) & 0xff;
      pixels[dstRow + x] = val;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const outIdx = i * 4;
    if (colorType === 6) {
      rgba[outIdx] = pixels[outIdx];
      rgba[outIdx + 1] = pixels[outIdx + 1];
      rgba[outIdx + 2] = pixels[outIdx + 2];
      rgba[outIdx + 3] = pixels[outIdx + 3];
    } else if (colorType === 2) {
      const s = i * 3;
      const r = pixels[s];
      const g = pixels[s + 1];
      const b = pixels[s + 2];
      const isTransparentKey = trns && trns.length >= 6
        && r === trns[1] && g === trns[3] && b === trns[5];
      rgba[outIdx] = r;
      rgba[outIdx + 1] = g;
      rgba[outIdx + 2] = b;
      rgba[outIdx + 3] = isTransparentKey ? 0 : 255;
    } else if (colorType === 4) {
      const s = i * 2;
      rgba[outIdx] = pixels[s];
      rgba[outIdx + 1] = pixels[s];
      rgba[outIdx + 2] = pixels[s];
      rgba[outIdx + 3] = pixels[s + 1];
    } else if (colorType === 0) {
      const g = pixels[i];
      const isTransparentKey = trns && trns.length >= 2 && g === trns[1];
      rgba[outIdx] = g;
      rgba[outIdx + 1] = g;
      rgba[outIdx + 2] = g;
      rgba[outIdx + 3] = isTransparentKey ? 0 : 255;
    } else if (colorType === 3 && palette) {
      const idx = pixels[i];
      const pIdx = idx * 3;
      rgba[outIdx] = pIdx < palette.length ? palette[pIdx] : 255;
      rgba[outIdx + 1] = pIdx + 1 < palette.length ? palette[pIdx + 1] : 255;
      rgba[outIdx + 2] = pIdx + 2 < palette.length ? palette[pIdx + 2] : 255;
      rgba[outIdx + 3] = trns && idx < trns.length ? trns[idx] : 255;
    }
  }

  return { width, height, rgba };
}

function stripSolidBorderBackground(rgba, width, height) {
  const total = width * height;
  const corners = [
    0,
    (width - 1) * 4,
    (height - 1) * width * 4,
    ((height - 1) * width + (width - 1)) * 4,
  ];
  let refR = 0;
  let refG = 0;
  let refB = 0;
  let refCount = 0;
  for (const idx of corners) {
    if (rgba[idx + 3] >= 220) {
      refR += rgba[idx];
      refG += rgba[idx + 1];
      refB += rgba[idx + 2];
      refCount += 1;
    }
  }
  if (refCount < 3) return false;
  refR /= refCount;
  refG /= refCount;
  refB /= refCount;

  // Ensure corners are uniform enough to represent a flat studio backdrop.
  let maxCornerSpread = 0;
  for (const idx of corners) {
    if (rgba[idx + 3] < 220) continue;
    const dist = Math.abs(rgba[idx] - refR) + Math.abs(rgba[idx + 1] - refG) + Math.abs(rgba[idx + 2] - refB);
    if (dist > maxCornerSpread) maxCornerSpread = dist;
  }
  if (maxCornerSpread > 70) return false;

  const isBg = (pixelIdx) => {
    const p = pixelIdx * 4;
    if (rgba[p + 3] < 20) return true;
    const dr = Math.abs(rgba[p] - refR);
    const dg = Math.abs(rgba[p + 1] - refG);
    const db = Math.abs(rgba[p + 2] - refB);
    return (dr + dg + db) <= 58;
  };

  const visited = new Uint8Array(total);
  const queue = [];
  const tryEnqueue = (x, y) => {
    const idx = y * width + x;
    if (!visited[idx] && isBg(idx)) {
      visited[idx] = 1;
      queue.push(idx);
    }
  };

  for (let x = 0; x < width; x += 1) {
    tryEnqueue(x, 0);
    tryEnqueue(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    tryEnqueue(0, y);
    tryEnqueue(width - 1, y);
  }

  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    const x = curr % width;
    const y = (curr - x) / width;
    if (x > 0) tryEnqueue(x - 1, y);
    if (x + 1 < width) tryEnqueue(x + 1, y);
    if (y > 0) tryEnqueue(x, y - 1);
    if (y + 1 < height) tryEnqueue(x, y + 1);
  }

  let cleared = 0;
  for (let i = 0; i < total; i += 1) {
    if (visited[i]) {
      rgba[i * 4 + 3] = 0;
      cleared += 1;
    }
  }
  return cleared > total * 0.06;
}

function pngRgbaToMonochromeBadge(decoded) {
  const { width, height, rgba } = decoded;
  const copy = new Uint8Array(rgba);
  stripSolidBorderBackground(copy, width, height);

  // Measure alpha & luminance distribution to avoid outputting an all-white square.
  let opaqueCount = 0;
  let darkOrColored = 0;
  let brightWhite = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const a = copy[p + 3];
      if (a > 36) {
        opaqueCount += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        const lum = 0.299 * copy[p] + 0.587 * copy[p + 1] + 0.114 * copy[p + 2];
        if (lum < 210) darkOrColored += 1;
        else if (lum > 236) brightWhite += 1;
      }
    }
  }

  const total = width * height;
  const opaqueRatio = opaqueCount / total;
  if (opaqueRatio < 0.03 || opaqueRatio > 0.90 || maxX <= minX || maxY <= minY) {
    return null;
  }

  // When a logo has both colored/dark shapes AND bright white highlights (like emblems),
  // etch out pure-white highlights to preserve crisp internal shape contrast in Android's mask.
  const etchWhiteDetails = (darkOrColored / opaqueCount) > 0.14 && (brightWhite / opaqueCount) > 0.12;

  const srcW = maxX - minX + 1;
  const srcH = maxY - minY + 1;
  const innerSize = BADGE_SIZE - 16; // 8px padding each side so status bar icon breathes
  const scale = Math.min(innerSize / srcW, innerSize / srcH);
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));
  const offsetX = Math.floor((BADGE_SIZE - drawW) / 2);
  const offsetY = Math.floor((BADGE_SIZE - drawH) / 2);

  const out = new Uint8Array(BADGE_SIZE * BADGE_SIZE * 4);
  for (let dy = 0; dy < drawH; dy += 1) {
    const sy = Math.min(maxY, Math.max(minY, minY + ((dy + 0.5) / drawH) * srcH - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;

    for (let dx = 0; dx < drawW; dx += 1) {
      const sx = Math.min(maxX, Math.max(minX, minX + ((dx + 0.5) / drawW) * srcW - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;

      const sampleAt = (px, py) => {
        const idx = (py * width + px) * 4;
        let alpha = copy[idx + 3];
        if (etchWhiteDetails && alpha > 36) {
          const lum = 0.299 * copy[idx] + 0.587 * copy[idx + 1] + 0.114 * copy[idx + 2];
          if (lum > 236) alpha = 0;
        }
        return alpha;
      };

      const a00 = sampleAt(x0, y0);
      const a10 = sampleAt(x1, y0);
      const a01 = sampleAt(x0, y1);
      const a11 = sampleAt(x1, y1);
      const alpha = Math.round(
        (a00 * (1 - fx) + a10 * fx) * (1 - fy)
        + (a01 * (1 - fx) + a11 * fx) * fy,
      );

      if (alpha > 12) {
        const outIdx = ((offsetY + dy) * BADGE_SIZE + (offsetX + dx)) * 4;
        out[outIdx] = 255;
        out[outIdx + 1] = 255;
        out[outIdx + 2] = 255;
        out[outIdx + 3] = Math.min(255, alpha);
      }
    }
  }

  return encodeRgbaPng(out, BADGE_SIZE, BADGE_SIZE);
}

// 5x7 crisp bitmap glyphs used when generating an alpha cutout monogram crest.
const FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '01010', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
};

export function extractSchoolMonogram(schoolName) {
  const words = String(schoolName || '')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return 'EM';
  if (words.length === 1) {
    const clean = words[0];
    return clean.length >= 2 ? clean.slice(0, 2) : clean;
  }
  return `${words[0][0]}${words[1][0]}`;
}

/**
 * Draw a crisp 96x96 transparent-background white academic shield with
 * transparent cutout initials, guaranteeing clean Android status-bar rendering
 * even when the school's uploaded logo is JPEG/WebP or opaque white-backed.
 */
export function renderMonogramShieldBadgePng(schoolName = 'E-MADAARIS') {
  const out = new Uint8Array(BADGE_SIZE * BADGE_SIZE * 4);
  const monogram = extractSchoolMonogram(schoolName);

  // Build anti-aliased shield silhouette inside 8..88 bounds.
  const shieldSignedDist = (x, y) => {
    const nx = Math.abs((x - 47.5) / 36);
    const ny = (y - 47.5) / 39;
    if (ny < -0.92 || ny > 0.96) return 10;
    const widthLimit = ny <= 0.1
      ? 0.96
      : Math.max(0.05, 0.96 * (1 - Math.pow((ny - 0.1) / 0.86, 1.45)));
    const cornerCut = ny < -0.68 ? Math.max(0, (-0.68 - ny) * 0.55) : 0;
    const edge = nx - (widthLimit - cornerCut);
    const topEdge = -0.90 - ny;
    const bottomEdge = ny - 0.95;
    return Math.max(edge, topEdge, bottomEdge);
  };

  for (let y = 0; y < BADGE_SIZE; y += 1) {
    for (let x = 0; x < BADGE_SIZE; x += 1) {
      const dist = shieldSignedDist(x, y);
      let alpha = 0;
      if (dist <= -0.04) alpha = 255;
      else if (dist < 0.04) alpha = Math.round(((0.04 - dist) / 0.08) * 255);

      if (alpha > 0) {
        const idx = (y * BADGE_SIZE + x) * 4;
        out[idx] = 255;
        out[idx + 1] = 255;
        out[idx + 2] = 255;
        out[idx + 3] = alpha;
      }
    }
  }

  // Etch a subtle thin shield rim divider + crisp centered monogram characters (alpha = 0).
  const pixelScale = 4;
  const charW = 5 * pixelScale;
  const charH = 7 * pixelScale;
  const gap = monogram.length > 1 ? 6 : 0;
  const totalW = monogram.length * charW + Math.max(0, monogram.length - 1) * gap;
  const startX = Math.floor((BADGE_SIZE - totalW) / 2);
  const startY = Math.floor((BADGE_SIZE - charH) / 2) - 2;

  for (let c = 0; c < monogram.length; c += 1) {
    const glyph = FONT_5X7[monogram[c]] || FONT_5X7.E;
    const gx = startX + c * (charW + gap);
    for (let row = 0; row < 7; row += 1) {
      for (let col = 0; col < 5; col += 1) {
        if (glyph[row][col] !== '1') continue;
        for (let py = 0; py < pixelScale; py += 1) {
          for (let px = 0; px < pixelScale; px += 1) {
            const tx = gx + col * pixelScale + px;
            const ty = startY + row * pixelScale + py;
            if (tx >= 0 && tx < BADGE_SIZE && ty >= 0 && ty < BADGE_SIZE) {
              out[(ty * BADGE_SIZE + tx) * 4 + 3] = 0;
            }
          }
        }
      }
    }
  }

  return encodeRgbaPng(out, BADGE_SIZE, BADGE_SIZE);
}

/**
 * Build (and cache) a 96x96 transparent monochrome PNG notification badge
 * tailored for a school's logo image buffer or school name fallback.
 */
export function buildSchoolNotificationBadgePng({ imageBuffer = null, schoolName = 'E-MADAARIS', cacheKey = '' } = {}) {
  const key = cacheKey ? `${cacheKey}:${schoolName || ''}` : '';
  if (key && badgeCache.has(key)) {
    return badgeCache.get(key);
  }

  let png = null;
  if (Buffer.isBuffer(imageBuffer) && imageBuffer.length > 32) {
    const decoded = decodePngToRgba(imageBuffer);
    if (decoded) {
      png = pngRgbaToMonochromeBadge(decoded);
    }
  }
  if (!png) {
    png = renderMonogramShieldBadgePng(schoolName);
  }

  if (key) {
    if (badgeCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = badgeCache.keys().next().value;
      if (oldestKey !== undefined) badgeCache.delete(oldestKey);
    }
    badgeCache.set(key, png);
  }
  return png;
}

const PRIVATE_HOST_RE = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[?::1\]?)/i;

/**
 * Safely download a school logo image from a public HTTPS/HTTP URL (no private-net SSRF).
 */
export async function fetchSafeBadgeSourceImage(rawUrl) {
  const urlStr = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(urlStr)) return null;
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || PRIVATE_HOST_RE.test(parsed.hostname)) {
    return null;
  }
  try {
    const response = await fetch(parsed.href, {
      redirect: 'follow',
      signal: AbortSignal.timeout(5000),
      headers: { Accept: 'image/png,image/*;q=0.8' },
    });
    if (!response.ok) return null;
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > 2 * 1024 * 1024) return null;
    const buf = Buffer.from(await response.arrayBuffer());
    return buf.length > 0 && buf.length <= 2 * 1024 * 1024 ? buf : null;
  } catch {
    return null;
  }
}
