// Turns the store logo (PNG/JPG/WebP, any size, possibly transparent) into a
// PNG buffer that fits the paper: scaled down to the paper width / a sensible
// height, width a multiple of 8 dots (ESC/POS raster rows are whole bytes),
// and flattened onto white so transparent pixels don't print as black boxes.
//
// `nativeImage` is Electron's module, injected so this stays unit-testable.
export const PAPER_DOTS = { 58: 384, 80: 576 };
export const LOGO_MAX_HEIGHT = 120; // ≈ 15 mm at 203 dpi, like the h-16 logo on the on-screen bill

export function paperDots(widthMm) {
  return widthMm === 80 ? PAPER_DOTS[80] : PAPER_DOTS[58];
}

export function prepareLogo(nativeImage, filePath, { maxWidth, maxHeight = LOGO_MAX_HEIGHT }) {
  const src = nativeImage.createFromPath(filePath);
  if (!src || src.isEmpty()) return null;

  const { width, height } = src.getSize();
  if (!width || !height) return null;

  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  const w = Math.max(8, Math.floor((width * scale) / 8) * 8);
  const h = Math.max(1, Math.round((height * w) / width));

  const resized = src.resize({ width: w, height: h, quality: 'best' });
  const bgra = resized.toBitmap();
  const flat = Buffer.alloc(bgra.length);
  for (let i = 0; i < bgra.length; i += 4) {
    const a = bgra[i + 3];
    // Premultiplied BGRA over white: c + 255 * (1 - alpha)
    const bg = 255 - a;
    flat[i] = Math.min(255, bgra[i] + bg);
    flat[i + 1] = Math.min(255, bgra[i + 1] + bg);
    flat[i + 2] = Math.min(255, bgra[i + 2] + bg);
    flat[i + 3] = 255;
  }
  return nativeImage.createFromBitmap(flat, { width: w, height: h }).toPNG();
}
