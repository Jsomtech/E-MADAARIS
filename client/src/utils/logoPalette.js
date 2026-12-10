/**
 * Extracts a harmonious School Brand Palette strictly from a school's uploaded logo image.
 * Never injects unrequested colors (such as yellow) when the logo does not contain them.
 */

const paletteCache = new Map();

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function rgbToHex(r, g, b) {
  const toHex = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn: h = (gn - bn) / d + (gn < bn ? 6 : 0); break;
      case gn: h = (bn - rn) / d + 2; break;
      default: h = (rn - gn) / d + 4; break;
    }
    h /= 6;
  }
  return [h * 360, s * 100, l * 100];
}

function hslToRgb(h, s, l) {
  const hn = ((h % 360) + 360) % 360 / 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  if (sn === 0) {
    const val = Math.round(ln * 255);
    return [val, val, val];
  }
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const hue2rgb = (t) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(hn + 1 / 3) * 255),
    Math.round(hue2rgb(hn) * 255),
    Math.round(hue2rgb(hn - 1 / 3) * 255),
  ];
}

export function relativeLuminance(hex) {
  const clean = String(hex || '').replace('#', '');
  if (clean.length !== 6) return 0;
  const toLin = (c) => {
    const s = parseInt(c, 16) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const r = toLin(clean.slice(0, 2));
  const g = toLin(clean.slice(2, 4));
  const b = toLin(clean.slice(4, 6));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastInkFor(hex) {
  return relativeLuminance(hex) > 0.42 ? '#0f172a' : '#ffffff';
}

function hueDistance(h1, h2) {
  const diff = Math.abs(h1 - h2);
  return Math.min(diff, 360 - diff);
}

export function buildPaletteFromRgb(buckets) {
  if (!buckets.length) {
    // Purely grayscale/monochrome black-and-white logo: clean neutral slate palette
    return {
      primaryColor: '#1e293b',
      secondaryColor: '#0f172a',
      accentColor: '#64748b',
      accentInk: '#ffffff',
      primaryInk: '#ffffff',
    };
  }

  buckets.sort((a, b) => b.weight - a.weight);
  const top = buckets[0];
  const [ph, ps, pl] = rgbToHsl(top.r / top.count, top.g / top.count, top.b / top.count);

  // Primary: faithful dominant logo hue with readable contrast
  const primaryRgb = hslToRgb(ph, clamp(ps, 40, 88), clamp(pl, 28, 46));
  const primaryColor = rgbToHex(...primaryRgb);

  // Secondary: deep rich shade derived directly from the primary logo hue
  const secondaryRgb = hslToRgb(ph, clamp(ps, 38, 84), 16);
  const secondaryColor = rgbToHex(...secondaryRgb);

  // Accent: use a true second color present in the logo if found; otherwise use a crisp tonal highlight
  // of the logo's OWN hue — never invent an unrelated color like yellow.
  const second = buckets.find((b) => {
    const [bh, bs, bl] = rgbToHsl(b.r / b.count, b.g / b.count, b.b / b.count);
    const hueDiff = hueDistance(ph, bh);
    const lightDiff = Math.abs(pl - bl);
    return bs >= 30 && b.weight >= top.weight * 0.08 && (hueDiff >= 25 || lightDiff >= 22);
  });

  let accentColor;
  if (second) {
    const [ah, as, al] = rgbToHsl(second.r / second.count, second.g / second.count, second.b / second.count);
    const brightAccent = hslToRgb(ah, clamp(as, 48, 92), clamp(al, 48, 66));
    accentColor = rgbToHex(...brightAccent);
  } else {
    const tonalAccent = hslToRgb(ph, clamp(ps + 6, 48, 92), clamp(pl + 22, 56, 70));
    accentColor = rgbToHex(...tonalAccent);
  }

  return {
    primaryColor,
    secondaryColor,
    accentColor,
    accentInk: contrastInkFor(accentColor),
    primaryInk: contrastInkFor(primaryColor),
  };
}

function readPixelsFromUrl(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve({ error: 'timeout' }), 4000);

    img.onload = () => {
      clearTimeout(timer);
      try {
        const size = 72;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve({ error: 'no_ctx' });
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        const bucketMap = new Map();
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 140) continue;

          const [h, s, l] = rgbToHsl(r, g, b);
          if (l > 93 || l < 7 || s < 15) continue;

          const bin = Math.floor(h / 15) % 24;
          const weight = (s / 100) * (1 - Math.abs(l - 48) / 56);
          const cur = bucketMap.get(bin) || { r: 0, g: 0, b: 0, count: 0, weight: 0 };
          cur.r += r;
          cur.g += g;
          cur.b += b;
          cur.count += 1;
          cur.weight += Math.max(0.2, weight);
          bucketMap.set(bin, cur);
        }

        resolve({ palette: buildPaletteFromRgb([...bucketMap.values()]) });
      } catch {
        resolve({ error: 'cors' });
      }
    };

    img.onerror = () => {
      clearTimeout(timer);
      resolve({ error: 'load' });
    };
    img.src = src;
  });
}

export async function extractLogoPalette(imageUrl, fallbackSameOriginUrl = null) {
  if (!imageUrl || typeof document === 'undefined') return null;
  const key = String(imageUrl).trim();
  if (paletteCache.has(key)) return paletteCache.get(key);

  let attempt = await readPixelsFromUrl(key);
  if (!attempt.palette && fallbackSameOriginUrl) {
    attempt = await readPixelsFromUrl(fallbackSameOriginUrl);
  }
  if (attempt.palette) {
    paletteCache.set(key, attempt.palette);
    return attempt.palette;
  }
  return null;
}
