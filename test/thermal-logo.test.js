import { paperDots, prepareLogo } from '../electron/logo.js';

// Minimal stand-in for Electron's nativeImage: a w×h BGRA bitmap we control.
function fakeNativeImage({ width, height, pixel }) {
  const made = {};
  const bitmapOf = (w, h) => {
    const b = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) b.set(pixel, i * 4);
    return b;
  };
  const image = {
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    resize: ({ width: w, height: h }) => {
      made.resized = { w, h };
      return { toBitmap: () => bitmapOf(w, h) };
    },
  };
  return {
    made,
    createFromPath: () => image,
    createFromBitmap: (buf, size) => {
      made.bitmap = buf;
      made.size = size;
      return { toPNG: () => Buffer.from('PNG') };
    },
  };
}

describe('prepareLogo', () => {
  test('uses 384 dots for 58 mm paper and 576 for 80 mm', () => {
    expect(paperDots(58)).toBe(384);
    expect(paperDots(80)).toBe(576);
  });

  test('scales a large wide logo to fit paper width, width a multiple of 8, aspect kept', () => {
    const ni = fakeNativeImage({ width: 1200, height: 400, pixel: [0, 0, 0, 255] });
    const png = prepareLogo(ni, '/x/logo.jpg', { maxWidth: 384 });
    expect(png.toString()).toBe('PNG');
    expect(ni.made.size.width % 8).toBe(0);
    expect(ni.made.size.width).toBeLessThanOrEqual(384);
    // height cap (120) binds before width here: 1200x400 -> scale .3 -> 360 wide, 120 tall
    expect(ni.made.size.height).toBeLessThanOrEqual(120);
    expect(Math.abs(ni.made.size.width / ni.made.size.height - 3)).toBeLessThan(0.15);
  });

  test('never upscales a small logo', () => {
    const ni = fakeNativeImage({ width: 96, height: 48, pixel: [0, 0, 0, 255] });
    prepareLogo(ni, '/x/logo.png', { maxWidth: 384 });
    expect(ni.made.size).toEqual({ width: 96, height: 48 });
  });

  test('flattens transparent pixels to white and keeps opaque black black', () => {
    const transparent = fakeNativeImage({ width: 16, height: 8, pixel: [0, 0, 0, 0] });
    prepareLogo(transparent, '/x/logo.png', { maxWidth: 384 });
    expect([...transparent.made.bitmap.subarray(0, 4)]).toEqual([255, 255, 255, 255]);

    const black = fakeNativeImage({ width: 16, height: 8, pixel: [0, 0, 0, 255] });
    prepareLogo(black, '/x/logo.png', { maxWidth: 384 });
    expect([...black.made.bitmap.subarray(0, 4)]).toEqual([0, 0, 0, 255]);
  });

  test('returns null for an unreadable image', () => {
    const ni = { createFromPath: () => ({ isEmpty: () => true }) };
    expect(prepareLogo(ni, '/x/missing.png', { maxWidth: 384 })).toBeNull();
  });
});
