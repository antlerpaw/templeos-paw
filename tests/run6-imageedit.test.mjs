import test from "node:test";
import assert from "node:assert/strict";
import {
  RGBAImage, hexToColor, colorToHex, rgbToHsl, hslToRgb, rgbToHsv, hsvToRgb,
  TEMPLEOS_PALETTE, nearestPaletteColor, blendColors, Layer, LayerStack,
  boxBlur, gaussianBlur, sharpen, edgeDetect, emboss, convolve, KERNELS,
  invert, grayscale, sepia, posterize, adjustHsl, levels, curves, curveLut,
  brightnessContrast, gammaCorrect, threshold, templeOSQuantize, dither,
  orderedDither, floydSteinbergDither, resize, scale, crop, rotate, rotate90,
  flipHorizontal, flipVertical, floodFill, Brush, Eraser, Selection, magicWand,
  drawLine, drawRect, drawEllipse, drawGradient, histogram, imageStats,
  equalizeHistogram, autoLevels, otsuThreshold, dominantColors,
  encodePPM, decodePPM, encodeBMP, decodeBMP, encodePNG, decodePNG,
  encodeTGA, decodeTGA, detectFormat, decodeImage, History, ImageEditor,
  medianFilter, pixelate, unsharpMask, applyFilter, vignette, noise,
} from "../src/imageedit/index.js";

const red = { r: 255, g: 0, b: 0, a: 255 };
const green = { r: 0, g: 255, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };
const white = { r: 255, g: 255, b: 255, a: 255 };
const black = { r: 0, g: 0, b: 0, a: 255 };

function sampleImage() {
  const img = new RGBAImage(4, 4, white);
  img.setPixel(0, 0, red);
  img.setPixel(3, 3, blue);
  img.setPixel(1, 1, { r: 100, g: 150, b: 200, a: 128 });
  return img;
}

test("RGBAImage basics", () => {
  const img = sampleImage();
  assert.equal(img.width, 4);
  assert.equal(img.pixelCount, 16);
  assert.deepEqual(img.getPixel(0, 0), red);
  assert.deepEqual(img.getPixel(-1, 0), { r: 0, g: 0, b: 0, a: 0 });
  const clone = img.clone();
  assert.ok(img.equals(clone));
  clone.setPixel(0, 0, green);
  assert.ok(!img.equals(clone));
  assert.equal(img.diffStats(clone).changedPixels, 1);
  assert.throws(() => new RGBAImage(0, 4), RangeError);
  assert.deepEqual(hexToColor("#ff8000"), { r: 255, g: 128, b: 0, a: 255 });
  assert.equal(colorToHex(red), "#ff0000");
  const grad = RGBAImage.gradient(3, 1, black, white);
  assert.equal(grad.getPixel(0, 0).r, 0);
  assert.equal(grad.getPixel(2, 0).r, 255);
  assert.equal(grad.getPixel(1, 0).r, 128);
  const checker = RGBAImage.checkerboard(4, 4, 2, white, black);
  assert.deepEqual(checker.getPixel(0, 0), white);
  assert.deepEqual(checker.getPixel(2, 0), black);
  const json = RGBAImage.fromJSON(img.toJSON());
  assert.ok(img.equals(json));
});

test("color conversions roundtrip", () => {
  for (const c of [red, green, blue, { r: 100, g: 150, b: 200, a: 255 }, white, black]) {
    const hsl = rgbToHsl(c);
    const back = hslToRgb(hsl.h, hsl.s, hsl.l, c.a);
    assert.ok(Math.abs(back.r - c.r) <= 1, `hsl r ${back.r} vs ${c.r}`);
    assert.ok(Math.abs(back.g - c.g) <= 1);
    assert.ok(Math.abs(back.b - c.b) <= 1);
    const hsv = rgbToHsv(c);
    const back2 = hsvToRgb(hsv.h, hsv.s, hsv.v, c.a);
    assert.ok(Math.abs(back2.r - c.r) <= 1);
    assert.ok(Math.abs(back2.g - c.g) <= 1);
    assert.ok(Math.abs(back2.b - c.b) <= 1);
  }
  assert.equal(TEMPLEOS_PALETTE.length, 16);
  assert.equal(nearestPaletteColor({ r: 240, g: 90, b: 90, a: 255 }).name, "lightred");
  assert.equal(nearestPaletteColor(white).index, 15);
  assert.equal(nearestPaletteColor(black).index, 0);
});

test("blend modes", () => {
  assert.deepEqual(blendColors(white, black, "multiply"), black);
  assert.deepEqual(blendColors(black, white, "screen"), white);
  assert.deepEqual(blendColors(white, red, "normal"), red);
  assert.equal(blendColors({ r: 100, g: 100, b: 100, a: 255 }, { r: 150, g: 50, b: 200, a: 255 }, "darken").r, 100);
  assert.equal(blendColors({ r: 100, g: 100, b: 100, a: 255 }, { r: 150, g: 50, b: 200, a: 255 }, "lighten").r, 150);
  assert.deepEqual(blendColors(red, red, "difference"), black);
  const half = blendColors(white, black, "normal", 0.5);
  assert.ok(Math.abs(half.r - 128) <= 1);
  assert.throws(() => blendColors(white, black, "bogus"), RangeError);
});

test("layers and stack flatten", () => {
  const stack = new LayerStack(4, 4);
  stack.addImage(new RGBAImage(4, 4, red), { name: "base" });
  stack.addImage(new RGBAImage(2, 2, blue), { name: "top", x: 1, y: 1 });
  assert.equal(stack.length, 2);
  const flat = stack.flatten();
  assert.deepEqual(flat.getPixel(0, 0), red);
  assert.deepEqual(flat.getPixel(1, 1), blue);
  stack.layers[1].visible = false;
  assert.deepEqual(stack.flatten().getPixel(1, 1), red);
  stack.layers[1].visible = true;
  stack.layers[1].setOpacity(0.5);
  const blended = stack.flatten().getPixel(1, 1);
  assert.ok(blended.r > 100 && blended.b > 100);
  stack.layers[1].setOpacity(1);
  stack.layers[1].setBlendMode("multiply");
  assert.deepEqual(stack.flatten().getPixel(1, 1), black);
  const dup = stack.duplicateLayer(0);
  assert.equal(stack.length, 3);
  stack.removeLayer(dup.id);
  assert.equal(stack.length, 2);
  const merged = stack.mergeDown(1);
  assert.equal(stack.length, 1);
  assert.ok(merged instanceof Layer);
  const restored = LayerStack.fromJSON(stack.toJSON());
  assert.equal(restored.length, 1);
  assert.ok(restored.flatten().equals(stack.flatten()));
});

test("convolution blur sharpen edge", () => {
  const img = new RGBAImage(5, 5, black);
  img.setPixel(2, 2, white);
  const blurred = boxBlur(img, 1);
  assert.ok(blurred.getPixel(2, 2).r < 255);
  assert.ok(blurred.getPixel(2, 2).r > 0);
  assert.ok(blurred.getPixel(1, 1).r > 0);
  const gauss = gaussianBlur(img, 2);
  assert.ok(gauss.getPixel(2, 2).r > gauss.getPixel(0, 0).r);
  const flat = new RGBAImage(4, 4, { r: 100, g: 100, b: 100, a: 255 });
  assert.ok(sharpen(flat).equals(flat));
  assert.ok(boxBlur(flat, 1).equals(flat));
  const step = new RGBAImage(6, 6, black);
  for (let y = 0; y < 6; y++) for (let x = 3; x < 6; x++) step.setPixel(x, y, white);
  const edges = edgeDetect(step, "sobel");
  assert.ok(edges.getPixel(2, 3).r > 50 || edges.getPixel(3, 3).r > 50);
  assert.equal(edges.getPixel(0, 3).r, 0);
  const emb = emboss(step);
  assert.equal(emb.width, 6);
  const identity = convolve(img, KERNELS.identity);
  assert.ok(identity.equals(img));
  assert.throws(() => convolve(img, [[1, 0], [0, 1]]), RangeError);
  const med = medianFilter(img, 1);
  assert.equal(med.getPixel(2, 2).r, 0);
  assert.equal(pixelate(sampleImage(), 2).width, 4);
  assert.equal(unsharpMask(step).width, 6);
});

test("adjustments hsl levels curves", () => {
  const img = sampleImage();
  assert.deepEqual(invert(img).getPixel(0, 0), { r: 0, g: 255, b: 255, a: 255 });
  const gray = grayscale(new RGBAImage(1, 1, red));
  assert.equal(gray.getPixel(0, 0).r, gray.getPixel(0, 0).g);
  const sep = sepia(new RGBAImage(1, 1, white));
  assert.ok(sep.getPixel(0, 0).r >= sep.getPixel(0, 0).b);
  const post = posterize(new RGBAImage(1, 1, { r: 100, g: 100, b: 100, a: 255 }), 2);
  assert.ok([0, 255].includes(post.getPixel(0, 0).r));
  const hueShifted = adjustHsl(new RGBAImage(1, 1, red), 120, 1, 0);
  assert.ok(hueShifted.getPixel(0, 0).g > 200);
  const desat = adjustHsl(new RGBAImage(1, 1, red), 0, 0, 0);
  assert.equal(desat.getPixel(0, 0).r, desat.getPixel(0, 0).g);
  const lev = levels(new RGBAImage(1, 1, { r: 128, g: 128, b: 128, a: 255 }),
    { inputBlack: 128, inputWhite: 255 });
  assert.equal(lev.getPixel(0, 0).r, 0);
  const lut = curveLut([[0, 0], [128, 200], [255, 255]]);
  assert.equal(lut[0], 0);
  assert.equal(lut[255], 255);
  assert.ok(lut[128] > 150);
  const curved = curves(img, [[0, 255], [255, 0]]);
  assert.deepEqual(curved.getPixel(0, 0), { r: 0, g: 255, b: 255, a: 255 });
  assert.ok(brightnessContrast(img, 50, 0).getPixel(1, 1).r > img.getPixel(1, 1).r);
  assert.ok(gammaCorrect(new RGBAImage(1, 1, { r: 128, g: 128, b: 128, a: 255 }), 2).getPixel(0, 0).r < 128);
  assert.deepEqual(threshold(new RGBAImage(1, 1, white), 128).getPixel(0, 0), white);
  assert.deepEqual(threshold(new RGBAImage(1, 1, black), 128).getPixel(0, 0), black);
  assert.equal(applyFilter(img, "invert").getPixel(0, 0).r, 0);
  assert.throws(() => applyFilter(img, "nope"), RangeError);
  assert.equal(vignette(img, 0.5).width, 4);
  assert.ok(!noise(img, 30, 42).equals(img));
  assert.ok(noise(img, 30, 42).equals(noise(img, 30, 42)));
});

test("templeos palette and dither", () => {
  const img = RGBAImage.gradient(16, 16, black, white, "diagonal");
  const quantized = templeOSQuantize(img);
  const paletteKeys = new Set(TEMPLEOS_PALETTE.map((c) => `${c.r},${c.g},${c.b}`));
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const p = quantized.getPixel(x, y);
      assert.ok(paletteKeys.has(`${p.r},${p.g},${p.b}`), `non-palette ${p.r},${p.g},${p.b}`);
    }
  }
  for (const method of ["floyd-steinberg", "ordered", "atkinson", "none"]) {
    const out = dither(img, method);
    assert.equal(out.width, 16);
    const p = out.getPixel(8, 8);
    assert.ok(paletteKeys.has(`${p.r},${p.g},${p.b}`));
  }
  assert.ok(orderedDither(img, TEMPLEOS_PALETTE, 8).width === 16);
  assert.ok(floydSteinbergDither(img).width === 16);
});

test("transform resize rotate crop", () => {
  const img = sampleImage();
  for (const method of ["nearest", "bilinear", "bicubic", "area"]) {
    const big = resize(img, 8, 8, method);
    assert.equal(big.width, 8);
    assert.equal(big.height, 8);
    const small = resize(img, 2, 2, method);
    assert.equal(small.width, 2);
  }
  const solid = new RGBAImage(4, 4, red);
  assert.deepEqual(resize(solid, 8, 8, "bicubic").getPixel(4, 4), red);
  assert.deepEqual(resize(solid, 2, 2, "bilinear").getPixel(0, 0), red);
  assert.equal(scale(img, 2).width, 8);
  assert.equal(scale(img, 0.5).width, 2);
  const cropped = crop(img, 1, 1, 2, 2);
  assert.deepEqual(cropped.getPixel(0, 0), img.getPixel(1, 1));
  const flipped = flipHorizontal(img);
  assert.deepEqual(flipped.getPixel(3, 0), red);
  assert.deepEqual(flipVertical(img).getPixel(0, 3), red);
  const rotated = rotate90(img, true);
  assert.equal(rotated.width, 4);
  assert.deepEqual(rotated.getPixel(3, 0), red);
  assert.ok(rotate(img, 360).equals(img));
  assert.ok(rotate(img, 180).getPixel(3, 3).r === 255);
  const angled = rotate(img, 45);
  assert.ok(angled.width > 4 && angled.height > 4);
  const noExpand = rotate(img, 45, { expand: false });
  assert.equal(noExpand.width, 4);
});

test("flood fill brush selection", () => {
  const img = new RGBAImage(6, 6, white);
  drawRect(img, 1, 1, 4, 4, black, false, 0.6);
  const filled = floodFill(img, 0, 0, red);
  assert.deepEqual(filled.getPixel(0, 0), red);
  assert.ok(filled.filledCount > 0);
  const brushImg = new RGBAImage(10, 10, white);
  const brush = new Brush({ color: red, radius: 1, hardness: 1 });
  brush.strokePath(brushImg, [[1, 1], [8, 1]]);
  assert.ok(brushImg.getPixel(5, 1).r > 200 && brushImg.getPixel(5, 1).g < 100);
  const eraser = new Eraser({ radius: 2, hardness: 1 });
  eraser.stamp(brushImg, 5, 1);
  assert.ok(brushImg.getPixel(5, 1).a < 255);
  const sel = Selection.rect(10, 10, 2, 2, 3, 3);
  assert.ok(sel.contains(3, 3));
  assert.ok(!sel.contains(0, 0));
  assert.equal(sel.area(), 9);
  sel.invert();
  assert.ok(sel.contains(0, 0));
  const ellipseSel = Selection.ellipse(10, 10, 5, 5, 3, 3);
  assert.ok(ellipseSel.contains(5, 5));
  assert.ok(!ellipseSel.contains(0, 0));
  const wandImg = new RGBAImage(4, 4, white);
  wandImg.setPixel(0, 0, red);
  const wand = magicWand(wandImg, 2, 2, 10);
  assert.ok(wand.contains(2, 2));
  assert.ok(!wand.contains(0, 0));
  const lineImg = new RGBAImage(10, 10, white);
  drawLine(lineImg, 0, 0, 9, 9, black, 0.6);
  assert.ok(lineImg.getPixel(5, 5).r < 128);
  drawEllipse(lineImg, 5, 5, 3, 2, blue, true);
  assert.deepEqual(lineImg.getPixel(5, 5), blue);
  const gradImg = new RGBAImage(4, 1, white);
  drawGradient(gradImg, 0, 0, 3, 0, black, white);
  assert.equal(gradImg.getPixel(0, 0).r, 0);
  assert.equal(gradImg.getPixel(3, 0).r, 255);
});

test("histogram and stats", () => {
  const img = new RGBAImage(4, 4, white);
  img.setPixel(0, 0, black);
  const bins = histogram(img, "luminance");
  assert.equal(bins[255], 15);
  assert.equal(bins[0], 1);
  const stats = imageStats(img);
  assert.equal(stats.pixels, 16);
  assert.ok(stats.luminance.mean > 200);
  const low = new RGBAImage(4, 1);
  [50, 60, 70, 80].forEach((v, x) => low.setPixel(x, 0, { r: v, g: v, b: v, a: 255 }));
  const equalized = equalizeHistogram(low);
  assert.ok(equalized.getPixel(3, 0).r > equalized.getPixel(0, 0).r);
  assert.ok(autoLevels(low).getPixel(3, 0).r >= 200);
  const bimodal = new RGBAImage(4, 4, black);
  for (let y = 0; y < 4; y++) for (let x = 2; x < 4; x++) bimodal.setPixel(x, y, white);
  const otsu = otsuThreshold(bimodal);
  assert.ok(otsu >= 0 && otsu < 255);
  const dominant = dominantColors(img, 2);
  assert.equal(dominant[0].count, 15);
});

test("PPM BMP PNG TGA codecs roundtrip", () => {
  const img = sampleImage();
  const ppm = encodePPM(img, true);
  assert.equal(detectFormat(ppm), "ppm");
  const ppmBack = decodePPM(ppm);
  assert.equal(ppmBack.getPixel(0, 0).r, 255);
  assert.equal(ppmBack.getPixel(3, 3).b, 255);
  assert.equal(ppmBack.getPixel(1, 1).a, 255);
  const ppmAscii = decodePPM(encodePPM(img, false));
  assert.equal(ppmAscii.getPixel(0, 0).r, 255);
  const bmp = encodeBMP(img, 32);
  assert.equal(detectFormat(bmp), "bmp");
  assert.ok(decodeBMP(bmp).equals(img));
  const bmp24 = decodeBMP(encodeBMP(img, 24));
  assert.equal(bmp24.getPixel(0, 0).r, 255);
  assert.equal(bmp24.getPixel(1, 1).a, 255);
  for (const filter of [0, 1, 2, 3, 4]) {
    const png = encodePNG(img, { filter });
    assert.equal(detectFormat(png), "png");
    assert.ok(decodePNG(png).equals(img), `png filter ${filter}`);
  }
  const pngRgb = decodePNG(encodePNG(img, { alpha: false }));
  assert.equal(pngRgb.getPixel(1, 1).a, 255);
  assert.equal(pngRgb.getPixel(1, 1).r, 100);
  assert.ok(decodeImage(encodePNG(img)).equals(img));
  assert.ok(decodeTGA(encodeTGA(img)).equals(img));
  assert.throws(() => decodePNG(new Uint8Array([1, 2, 3])), RangeError);
  assert.throws(() => decodeBMP(new Uint8Array([1, 2, 3])), RangeError);
  const big = RGBAImage.gradient(32, 24, red, blue, "diagonal");
  assert.ok(decodePNG(encodePNG(big)).equals(big));
  assert.ok(decodeBMP(encodeBMP(big)).equals(big));
});

test("undo history and editor", () => {
  const img = new RGBAImage(2, 2, white);
  const history = new History(img);
  assert.equal(history.canUndo, false);
  history.push(invert(img), "invert");
  assert.equal(history.canUndo, true);
  assert.deepEqual(history.undo().getPixel(0, 0), white);
  assert.equal(history.canRedo, true);
  assert.deepEqual(history.redo().getPixel(0, 0), black);
  history.undo();
  history.push(new RGBAImage(2, 2, red), "red");
  assert.equal(history.canRedo, false);
  assert.deepEqual(history.current.getPixel(0, 0), red);
  const editor = new ImageEditor(img);
  editor.apply((im) => invert(im), "invert");
  assert.deepEqual(editor.image.getPixel(0, 0), black);
  editor.undo();
  assert.deepEqual(editor.image.getPixel(0, 0), white);
  editor.redo();
  assert.deepEqual(editor.image.getPixel(0, 0), black);
  const capped = new History(img, { maxEntries: 3 });
  for (let i = 0; i < 10; i++) capped.push(new RGBAImage(2, 2, red), `step ${i}`);
  assert.equal(capped.length, 3);
});
