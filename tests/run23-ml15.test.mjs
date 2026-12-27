import { test } from "node:test";
import assert from "node:assert/strict";
import * as v from "../src/ml15/index.mjs";

const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test("tensor: create, grayscale, resize, crop, flip, rotate90", () => {
  const rgb = v.imageFromArray(2, 1, 3, [255, 0, 0, 0, 0, 255]);
  const gray = v.toGrayscale(rgb);
  assert.ok(approx(gray.data[0], 0.299 * 255, 0.01));
  assert.ok(approx(gray.data[1], 0.114 * 255, 0.01));
  const img = v.imageFromRows([[0, 10], [20, 30]]);
  assert.equal(v.flipHorizontal(img).data[0], 10);
  assert.equal(v.flipVertical(img).data[0], 20);
  const rot = v.rotate90(img);
  assert.equal(rot.width, 2);
  assert.equal(rot.data[0], 20);
  const big = v.resizeBilinear(img, 4, 4);
  assert.equal(big.width, 4);
  assert.ok(big.data[5] > 0 && big.data[5] < 30);
  assert.equal(v.cropImage(img, 1, 1, 1, 1).data[0], 30);
  assert.equal(v.resizeNearest(img, 1, 1).data.length, 1);
});

test("tensor: integral image sum matches direct sum", () => {
  const img = v.imageFromRows([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
  const integral = v.integralImage(img);
  assert.equal(v.integralSum(integral, 0, 0, 3, 3), 45);
  assert.equal(v.integralSum(integral, 1, 1, 3, 3), 5 + 6 + 8 + 9);
});

test("tensor: hsv roundtrip and stats/histogram", () => {
  const rgb = v.imageFromArray(1, 1, 3, [200, 80, 40]);
  const back = v.hsvToRgb(v.rgbToHsv(rgb));
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(back.data[c] - rgb.data[c]) < 3);
  const img = v.imageFromRows([[0, 255], [255, 0]]);
  const stats = v.imageStats(img)[0];
  assert.equal(stats.mean, 127.5);
  assert.equal(v.histogram(img)[0], 2);
  assert.equal(v.histogram(img)[255], 2);
  assert.equal(v.psnr(img, img), Infinity);
  assert.ok(approx(v.ssimLite(img, img), 1, 1e-9));
});

test("rng deterministic and gaussian sane", () => {
  const a = v.makeRng(42);
  const b = v.makeRng(42);
  for (let i = 0; i < 10; i++) assert.equal(a.next(), b.next());
  const rng = v.makeRng(1);
  let sum = 0;
  const n = 4000;
  for (let i = 0; i < n; i++) sum += rng.gaussian(5, 2);
  assert.ok(Math.abs(sum / n - 5) < 0.2);
});

test("convolution: identity, box blur of constant, gaussian kernel sums to 1", () => {
  const img = v.imageFromRows([[0, 50, 0], [50, 100, 50], [0, 50, 0]]);
  const identity = v.kernelFromRows([[0, 0, 0], [0, 1, 0], [0, 0, 0]]);
  const out = v.convolve(img, identity);
  for (let i = 0; i < 9; i++) assert.equal(out.data[i], img.data[i]);
  const flat = v.createImage(9, 9, 1, 77);
  const blurred = v.gaussianBlur(flat, 5, 1.2);
  for (const val of blurred.data) assert.ok(approx(val, 77, 1e-4));
  const kernel = v.gaussianKernel1D(7, 1.5);
  assert.ok(approx([...kernel].reduce((s, x) => s + x, 0), 1, 1e-12));
  const box = v.boxBlur(flat, 3);
  assert.ok(approx(box.data[40], 77, 1e-4));
});

test("median removes salt noise, bilateral preserves step better than gaussian", () => {
  const img = v.createImage(15, 15, 1, 100);
  img.data[7 * 15 + 7] = 255;
  const med = v.medianFilter(img, 3);
  assert.equal(med.data[7 * 15 + 7], 100);
  const step = v.generateEdgeScene({ width: 32, height: 32, edgeX: 16, dark: 0, bright: 255 });
  const bil = v.bilateralFilter(step, 5, 2, 25);
  const gau = v.gaussianBlur(step, 5, 2);
  assert.ok(bil.data[16 * 32 + 14] < gau.data[16 * 32 + 14]);
});

test("sobel gradient peaks at the known edge location, direction horizontal", () => {
  const img = v.generateEdgeScene({ width: 64, height: 64, edgeX: 32, dark: 30, bright: 220 });
  const { magnitude, gx, direction } = v.gradients(img, "sobel");
  let bestX = -1;
  let best = -1;
  for (let x = 0; x < 64; x++) {
    const val = magnitude.data[32 * 64 + x];
    if (val > best) { best = val; bestX = x; }
  }
  assert.ok(Math.abs(bestX - 31.5) <= 1, `peak at ${bestX}`);
  assert.ok(gx.data[32 * 64 + bestX] > 50);
  assert.ok(Math.abs(direction.data[32 * 64 + bestX]) < 0.1);
  assert.ok(magnitude.data[32 * 64 + 5] < 1);
});

test("canny lite finds thin edge columns at boundary only", () => {
  const img = v.generateEdgeScene({ width: 64, height: 64, edgeX: 32 });
  const { edges } = v.cannyLite(img, { low: 10, high: 30 });
  const cols = new Set();
  let count = 0;
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      if (edges.data[y * 64 + x] > 0) { cols.add(x); count++; }
    }
  }
  assert.ok(count > 50);
  for (const x of cols) assert.ok(x >= 30 && x <= 33, `edge col ${x}`);
});

test("morphology: dilate grows, erode shrinks, open removes speck, skeleton thins", () => {
  const img = v.createImage(21, 21, 1, 0);
  v.drawFilledRect(img, { x: 8, y: 8, width: 5, height: 5 }, 255);
  const dilated = v.dilate(img, 3);
  const eroded = v.erode(img, 3);
  const count = (im) => [...im.data].filter((x) => x > 127).length;
  assert.equal(count(img), 25);
  assert.equal(count(dilated), 49);
  assert.equal(count(eroded), 9);
  const speck = v.createImage(21, 21, 1, 0);
  v.drawFilledRect(speck, { x: 5, y: 5, width: 9, height: 9 }, 255);
  speck.data[18 * 21 + 18] = 255;
  const opened = v.morphOpen(speck, 3);
  assert.equal(opened.data[18 * 21 + 18], 0);
  assert.ok(count(opened) >= 81);
  const bar = v.createImage(31, 31, 1, 0);
  v.drawFilledRect(bar, { x: 5, y: 13, width: 21, height: 5 }, 255);
  const skel = v.skeletonize(bar);
  assert.ok(count(skel) < count(bar) / 3);
  assert.ok(count(skel) >= 15);
});

test("distance transform: center of square is farthest", () => {
  const img = v.createImage(21, 21, 1, 0);
  v.drawFilledRect(img, { x: 5, y: 5, width: 11, height: 11 }, 255);
  const dist = v.distanceTransform(img);
  assert.ok(dist.data[10 * 21 + 10] >= 5);
  assert.ok(dist.data[5 * 21 + 5] <= 1.5);
  assert.equal(dist.data[0], 0);
});

test("otsu on bimodal image separates the two modes", () => {
  const img = v.createImage(40, 40, 1);
  const rng = v.makeRng(3);
  for (let i = 0; i < img.data.length; i++) {
    img.data[i] = i % 2 === 0 ? 30 + rng.gaussian(0, 4) : 200 + rng.gaussian(0, 4);
  }
  const t = v.otsuThresholdValue(img);
  assert.ok(t > 40 && t < 190, `otsu t=${t}`);
  const { mask } = v.otsu(img);
  let correct = 0;
  for (let i = 0; i < img.data.length; i++) {
    const predictedBright = mask.data[i] > 127;
    if (predictedBright === (i % 2 === 1)) correct++;
  }
  assert.ok(correct / img.data.length > 0.99);
});

test("multi-otsu finds three classes, adaptive threshold handles gradient bg", () => {
  const img = v.createImage(60, 20, 1);
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 60; x++) img.data[y * 60 + x] = x < 20 ? 20 : x < 40 ? 120 : 230;
  }
  const { thresholds, labels } = v.multiOtsu(img);
  assert.ok(thresholds[0] >= 20 && thresholds[0] < 120);
  assert.ok(thresholds[1] >= 120 && thresholds[1] < 230);
  assert.equal(labels.data[10 * 60 + 10], 0);
  assert.equal(labels.data[10 * 60 + 50], 2);
  const grad = v.drawGradient(64, 64, "horizontal");
  v.drawFilledCircle(grad, 48, 32, 6, 0);
  const adaptive = v.adaptiveThresholdMean(grad, 15, 10);
  assert.equal(adaptive.data[32 * 64 + 48], 0);
});

test("k-means recovers two gray clusters exactly", () => {
  const img = v.createImage(30, 30, 1);
  for (let i = 0; i < img.data.length; i++) img.data[i] = i % 3 === 0 ? 200 : 30;
  const { centers, quantized } = v.kmeansSegment(img, 2, { seed: 1 });
  const sorted = centers.map((c) => c[0]).sort((a, b) => a - b);
  assert.ok(approx(sorted[0], 30, 1));
  assert.ok(approx(sorted[1], 200, 1));
  for (let i = 0; i < img.data.length; i++) assert.ok(approx(quantized.data[i], img.data[i], 1));
});

test("connected components, region props, fill holes, contours, moments", () => {
  const mask = v.createImage(40, 40, 1, 0);
  v.drawFilledRect(mask, { x: 5, y: 5, width: 10, height: 8 }, 255);
  v.drawFilledCircle(mask, 30, 28, 5, 255);
  const { components, count } = v.connectedComponents(mask);
  assert.equal(count, 2);
  const rect = components.find((c) => c.area === 80);
  assert.ok(rect);
  assert.ok(approx(rect.centroid.x, 9.5, 0.01));
  const props = v.regionProperties(mask);
  assert.ok(props.every((p) => p.circularity > 0 && p.circularity <= 1.01));
  const ring = v.createImage(31, 31, 1, 0);
  v.drawRing(ring, 15, 15, 10, 4, 255);
  const filled = v.fillHoles(ring);
  assert.equal(filled.data[15 * 31 + 15], 255);
  const contours = v.findContours(mask);
  assert.ok(contours.length >= 2);
  const moments = v.imageMoments(mask);
  assert.ok(moments.m00 > 100);
  const hu = v.huMoments(mask);
  assert.equal(hu.length, 7);
  assert.ok(hu[0] > 0);
  const hull = v.convexHull([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 5, y: 5 }]);
  assert.equal(hull.length, 4);
});

test("watershed splits two blobs by markers, flood fill respects tolerance", () => {
  const img = v.createImage(40, 20, 1, 200);
  v.drawFilledCircle(img, 10, 10, 6, 20);
  v.drawFilledCircle(img, 30, 10, 6, 20);
  const markers = v.createImage(40, 20, 1, 0);
  markers.data[10 * 40 + 10] = 1;
  markers.data[10 * 40 + 30] = 2;
  const { labels, boundaries } = v.watershedLite(img, markers);
  assert.equal(labels.data[10 * 40 + 10], 1);
  assert.equal(labels.data[10 * 40 + 30], 2);
  assert.ok([...boundaries.data].some((x) => x === 255));
  const flood = v.floodFill(img, 10, 10, 30);
  assert.equal(flood.data[10 * 40 + 10], 255);
  assert.equal(flood.data[10 * 40 + 30], 0);
  const grown = v.regionGrowing(img, [{ x: 10, y: 10 }, { x: 30, y: 10 }], 40);
  assert.equal(grown.labels.data[10 * 40 + 30], 1);
});

test("grabcut lite and slic lite produce plausible segmentation", () => {
  const img = v.createImage(48, 48, 3);
  for (let i = 0; i < 48 * 48; i++) { img.data[i * 3] = 30; img.data[i * 3 + 1] = 30; img.data[i * 3 + 2] = 30; }
  v.drawFilledCircle(img, 24, 24, 10, [230, 40, 40]);
  const mask = v.grabCutLite(img, { x: 8, y: 8, width: 32, height: 32 }, 3);
  assert.equal(mask.data[24 * 48 + 24], 255);
  assert.equal(mask.data[2 * 48 + 2], 0);
  const slic = v.superpixelsSLICLite(img, 36, 4);
  assert.ok(slic.count >= 16);
  assert.ok([...slic.labels.data].every((x) => x >= 0));
});

test("harris and FAST find the known corner, not flat areas", () => {
  const img = v.generateCornerScene({ width: 64, height: 64, cx: 32, cy: 32 });
  const corners = v.harrisCorners(img, { maxPoints: 5, minDistance: 8 });
  assert.ok(corners.length >= 1);
  assert.ok(Math.hypot(corners[0].x - 32, corners[0].y - 32) <= 3);
  const flat = v.createImage(32, 32, 1, 128);
  const flatResponse = v.harrisResponse(flat);
  assert.ok(Math.max(...flatResponse.data) < 1e-6);
  const fast = v.fastCorners(img, 30);
  assert.ok(fast.some((p) => Math.hypot(p.x - 32, p.y - 32) <= 2));
  const refined = v.refineCornerSubpix(img, corners[0]);
  assert.ok(Math.hypot(refined.x - 32, refined.y - 32) <= 3);
  const good = v.goodFeaturesToTrack(img, { maxPoints: 5 });
  assert.ok(good.length >= 1);
});

test("blob detection finds bright disk center; LBP and HOG descriptors", () => {
  const img = v.createImage(64, 64, 1, 20);
  v.drawFilledCircle(img, 32, 32, 8, 230);
  const blobs = v.blobDetection(img, { threshold: 5 });
  assert.ok(blobs.length >= 1);
  assert.ok(Math.hypot(blobs[0].x - 32, blobs[0].y - 32) <= 3);
  const lbpHist = v.lbpHistogram(v.drawCheckerboard(32, 32, 4));
  assert.ok(approx([...lbpHist].reduce((a, b) => a + b, 0), 1, 1e-9));
  const hogA = v.hogDescriptor(v.generateShapeImage("triangle", { size: 32, seed: 5 }), { cellSize: 8 });
  const hogB = v.hogDescriptor(v.generateShapeImage("triangle", { size: 32, seed: 5 }), { cellSize: 8 });
  assert.ok(hogA.length > 100);
  assert.ok(approx(v.euclideanDistance(hogA, hogB), 0, 1e-9));
  const brief = v.briefDescriptor(img, { x: 32, y: 32 });
  assert.equal(brief.length, 16);
  assert.equal(v.hammingDistance(brief, brief), 0);
});

test("descriptor matching with ratio test and RANSAC affine recovery", () => {
  const scene = v.generateScene({ seed: 8, objectCount: 4, width: 96, height: 96 });
  const gray = v.toGrayscale(scene.image);
  const corners = v.harrisCorners(gray, { maxPoints: 30, minDistance: 6 });
  assert.ok(corners.length >= 4);
  const described = v.describeKeypoints(gray, corners, "patch");
  const descs = described.map((d) => d.descriptor);
  const shifted = v.translateImage(gray, 4, 3, 0);
  const corners2 = corners.map((c) => ({ x: c.x + 4, y: c.y + 3 }));
  const descs2 = v.describeKeypoints(shifted, corners2, "patch").map((d) => d.descriptor);
  const matches = v.matchDescriptors(descs, descs2, { ratio: 0.9 });
  assert.ok(matches.length >= 2);
  const src = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }, { x: 5, y: 7 }, { x: 100, y: 100 }];
  const dst = src.map((p) => ({ x: p.x + 5, y: p.y - 3 }));
  dst[5] = { x: 0, y: 0 };
  const { model, inliers } = v.estimateAffineRansac(src, dst, { threshold: 1, seed: 2 });
  assert.ok(inliers.length >= 5);
  const pred = v.applyAffine(model, { x: 2, y: 2 });
  assert.ok(Math.hypot(pred.x - 7, pred.y - -1) < 0.5);
});

test("hough lines recovers rho/theta, hough circles finds center", () => {
  const lineImg = v.generateLineScene({ width: 96, height: 96, rho: 40, theta: Math.PI / 4 });
  const lines = v.houghLines(lineImg, { threshold: 20 });
  assert.ok(lines.length >= 1);
  assert.ok(Math.abs(lines[0].rho - 40) <= 2);
  assert.ok(Math.abs(lines[0].theta - Math.PI / 4) <= 0.03);
  const endpoints = v.lineEndpoints(lines[0], 96, 96);
  assert.ok(endpoints && endpoints.x2 > endpoints.x1);
  const circImg = v.generateCircleScene({ width: 96, height: 96, cx: 48, cy: 48, radius: 24 });
  const circles = v.houghCircles(circImg, { minRadius: 16, maxRadius: 32, threshold: 20 });
  assert.ok(circles.length >= 1);
  assert.ok(Math.hypot(circles[0].x - 48, circles[0].y - 48) <= 3);
  assert.ok(Math.abs(circles[0].radius - 24) <= 4);
  const fit = v.fitCircle([{ x: 10, y: 0 }, { x: -10, y: 0 }, { x: 0, y: 10 }, { x: 0, y: -10 }]);
  assert.ok(approx(fit.radius, 10, 1e-6));
});

test("template matching NCC and SSD locate exact patch", () => {
  const img = v.createImage(64, 64, 1, 20);
  v.drawFilledRect(img, { x: 30, y: 20, width: 14, height: 10 }, 200);
  v.drawFilledCircle(img, 37, 25, 3, 50);
  const tpl = v.cropImage(img, 28, 18, 18, 14);
  const found = v.findTemplate(img, tpl, "ncc");
  assert.equal(found.x, 28);
  assert.equal(found.y, 18);
  assert.ok(approx(found.score, 1, 1e-6));
  const foundSsd = v.findTemplate(img, tpl, "ssd");
  assert.equal(foundSsd.x, 28);
  assert.equal(foundSsd.y, 18);
});

test("IoU, NMS, soft-NMS, detection metrics and mAP on known boxes", () => {
  const a = { x: 0, y: 0, width: 10, height: 10 };
  const b = { x: 5, y: 0, width: 10, height: 10 };
  assert.ok(approx(v.boxIoU(a, b), 50 / 150, 1e-9));
  assert.equal(v.boxIoU(a, a), 1);
  assert.equal(v.boxIoU(a, { x: 20, y: 20, width: 5, height: 5 }), 0);
  const boxes = [
    { x: 0, y: 0, width: 10, height: 10, score: 0.9, label: 0 },
    { x: 1, y: 1, width: 10, height: 10, score: 0.8, label: 0 },
    { x: 30, y: 30, width: 10, height: 10, score: 0.7, label: 0 },
  ];
  assert.equal(v.nonMaxSuppressionBoxes(boxes, 0.5).length, 2);
  assert.ok(v.softNms(boxes, 0.3).length >= 2);
  const gt = [{ x: 0, y: 0, width: 10, height: 10, label: 0 }, { x: 30, y: 30, width: 10, height: 10, label: 0 }];
  const preds = [
    { x: 0, y: 0, width: 10, height: 10, score: 0.95, label: 0 },
    { x: 50, y: 50, width: 10, height: 10, score: 0.9, label: 0 },
    { x: 30, y: 30, width: 10, height: 10, score: 0.8, label: 0 },
  ];
  const ev = v.evaluateDetections(preds, gt, 0.5);
  assert.equal(ev.tp, 2);
  assert.equal(ev.fp, 1);
  assert.equal(ev.fn, 0);
  const ap = v.averagePrecision(preds, gt, 0.5);
  assert.ok(ap > 0.8 && ap <= 1);
  const perfect = v.meanAveragePrecision(
    gt.map((g) => ({ ...g, score: 0.99 })), gt, [0.5, 0.75],
  );
  assert.ok(approx(perfect, 1, 1e-9));
});

test("sliding window detection finds bright square via classifier + NMS", () => {
  const img = v.createImage(72, 72, 1, 10);
  v.drawFilledRect(img, { x: 24, y: 24, width: 24, height: 24 }, 240);
  const classifier = (window) => {
    const mean = v.imageStats(window)[0].mean;
    return { score: mean / 255, label: 0 };
  };
  const detections = v.slidingWindowDetect(img, classifier, {
    windowWidth: 24, windowHeight: 24, step: 6, scales: [1], scoreThreshold: 0.8,
  });
  assert.ok(detections.length >= 1);
  assert.ok(v.boxIoU(detections[0], { x: 24, y: 24, width: 24, height: 24 }) > 0.7);
});

test("lucas-kanade recovers known translation, pyramidal handles larger shift", () => {
  let base = v.createImage(80, 80, 1);
  const rng = v.makeRng(7);
  for (let i = 0; i < base.data.length; i++) base.data[i] = rng.range(0, 255);
  base = v.gaussianBlur(base, 9, 2.5);
  const shifted = v.translateImage(base, 3, 2, 128);
  const [track] = v.lucasKanade(base, shifted, [{ x: 40, y: 40 }], { windowSize: 21 });
  assert.ok(Math.abs(track.dx - 3) < 0.2, `dx=${track.dx}`);
  assert.ok(Math.abs(track.dy - 2) < 0.2, `dy=${track.dy}`);
  const shiftedBig = v.translateImage(base, 6, -4, 128);
  const [trackBig] = v.lucasKanadePyramidal(base, shiftedBig, [{ x: 40, y: 40 }], { levels: 3 });
  assert.ok(Math.abs(trackBig.dx - 6) < 0.5, `dx=${trackBig.dx}`);
  assert.ok(Math.abs(trackBig.dy - -4) < 0.5, `dy=${trackBig.dy}`);
  const flow = v.hornSchunckFlow(base, shifted, { iterations: 30, alpha: 5 });
  assert.equal(flow.channels, 2);
  const dense = v.farnebackLite(base, shifted, { step: 16 });
  assert.ok(dense.length > 0);
  const meanDx = dense.reduce((s, p) => s + p.dx, 0) / dense.length;
  assert.ok(Math.abs(meanDx - 3) < 1);
});

test("synthetic scenes deterministic with seed, objects and mask consistent", () => {
  const a = v.generateScene({ seed: 4, objectCount: 3 });
  const b = v.generateScene({ seed: 4, objectCount: 3 });
  assert.equal(v.imageChecksum(a.image), v.imageChecksum(b.image));
  assert.equal(a.objects.length, 3);
  assert.ok([...a.mask.data].some((x) => x > 0));
  const c = v.generateScene({ seed: 5, objectCount: 3 });
  assert.notEqual(v.imageChecksum(a.image), v.imageChecksum(c.image));
  const shape1 = v.generateShapeImage("star", { seed: 9 });
  const shape2 = v.generateShapeImage("star", { seed: 9 });
  assert.equal(v.imageChecksum(shape1), v.imageChecksum(shape2));
});

test("augmentation preserves size, cutmix lambda in range, elastic keeps dims", () => {
  const img = v.generateShapeImage("circle", { seed: 2, size: 28 });
  const aug = v.augmentImage(img, { seed: 3, noiseStd: 5, brightness: 10, cutout: 6 });
  assert.equal(aug.width, 28);
  assert.equal(aug.height, 28);
  const other = v.generateShapeImage("square", { seed: 4, size: 28 });
  const mixed = v.cutmixImages(img, other, 1);
  assert.ok(mixed.lambda > 0 && mixed.lambda < 1);
  const elastic = v.elasticDistortion(img, 4, 1);
  assert.equal(elastic.width, 28);
  const mix = v.mixupImages(img, other, 0.5);
  assert.ok(approx(mix.data[100], (img.data[100] + other.data[100]) / 2, 1e-4));
});

test("PPM/PGM roundtrip ASCII and binary, SVG export contains shapes", () => {
  const img = v.createImage(4, 3, 3);
  for (let i = 0; i < img.data.length; i++) img.data[i] = (i * 37) % 256;
  const ppm = v.imageToPPM(img, false);
  assert.ok(ppm.startsWith("P3"));
  const parsed = v.parsePPM(ppm);
  assert.equal(parsed.width, 4);
  assert.equal(parsed.channels, 3);
  for (let i = 0; i < img.data.length; i++) assert.ok(Math.abs(parsed.data[i] - img.data[i]) <= 1);
  const binary = v.imageToPPM(img, true);
  const parsedBin = v.parsePPM(binary);
  assert.equal(parsedBin.height, 3);
  const pgm = v.imageToPGM(v.toGrayscale(img), true);
  assert.equal(v.parsePPM(pgm).channels, 1);
  const svg = v.imageToSVG(img, {
    scale: 2,
    boxes: [{ x: 1, y: 1, width: 2, height: 1, label: "cat" }],
    circles: [{ x: 2, y: 1, radius: 1 }],
    points: [{ x: 1, y: 1 }],
  });
  assert.ok(svg.includes("<svg"));
  assert.ok(svg.includes("cat"));
  assert.ok(svg.includes("<circle"));
  const roundtrip = v.deserializeImage(v.serializeImage(img));
  assert.equal(roundtrip.width, 4);
});

test("mask IoU and Dice on known masks", () => {
  const a = v.createImage(10, 10, 1, 0);
  const b = v.createImage(10, 10, 1, 0);
  v.drawFilledRect(a, { x: 0, y: 0, width: 10, height: 10 }, 255);
  v.drawFilledRect(b, { x: 5, y: 0, width: 5, height: 10 }, 255);
  assert.ok(approx(v.maskIoU(a, b), 0.5, 1e-9));
  assert.ok(approx(v.maskDice(a, b), 2 / 3, 1e-9));
  assert.equal(v.maskIoU(a, a), 1);
});

test("cnn gradient check on random input matches numeric gradients", () => {
  const model = new v.ShapeCNN({ inputSize: 8, filters1: 2, numClasses: 3, seed: 5 });
  const img = v.createImage(8, 8, 1);
  const rng = v.makeRng(9);
  for (let i = 0; i < img.data.length; i++) img.data[i] = rng.range(0, 255);
  const input = v.imageToTensor(img, 8);
  const checks = v.gradientCheck(model, input, 1);
  assert.ok(checks.length >= 5);
  for (const check of checks) assert.ok(check.error < 1e-6, `${check.name} err ${check.error}`);
});

test("cnn trains on synthetic shapes to high accuracy, checkpoint roundtrip", () => {
  const { model, trainMetrics, testMetrics } = v.trainShapeClassifier({
    perClass: 30, epochs: 14, inputSize: 16, filters1: 8,
  });
  assert.ok(trainMetrics.accuracy > 0.9, `train acc ${trainMetrics.accuracy}`);
  assert.ok(testMetrics.accuracy > 0.75, `test acc ${testMetrics.accuracy}`);
  assert.ok(model.history.at(-1).loss < model.history[0].loss);
  const checkpoint = JSON.parse(v.checkpointToJSON(model.toCheckpoint()));
  const restored = v.ShapeCNN.fromCheckpoint(v.checkpointFromJSON(JSON.stringify(checkpoint)));
  const probe = v.generateShapeImage("circle", { seed: 123 });
  const before = model.predictImage(probe);
  const after = restored.predictImage(probe);
  assert.equal(before.label, after.label);
  assert.ok(approx(before.confidence, after.confidence, 1e-9));
  const probs = model.predictProbaImage(probe);
  assert.ok(approx(probs.reduce((a, b) => a + b, 0), 1, 1e-9));
});

test("cnn with second conv stage trains and predicts", () => {
  const dataset = v.generateShapeDataset({ perClass: 12, seed: 21 });
  const model = new v.ShapeCNN({ inputSize: 16, filters1: 6, filters2: 8, numClasses: 6, seed: 3 });
  model.train(dataset.train, { epochs: 4, batchSize: 8 });
  const metrics = model.evaluate(dataset.test);
  assert.ok(metrics.accuracy >= 0 && metrics.accuracy <= 1);
  assert.equal(model.history.length, 4);
});

test("knn HOG classifier and softmax regression learn shapes above chance", () => {
  const dataset = v.generateShapeDataset({ perClass: 15, seed: 31 });
  const knn = new v.KnnClassifier(3).fit(dataset.train);
  const knnMetrics = knn.evaluate(dataset.test);
  assert.ok(knnMetrics.accuracy > 0.4, `knn acc ${knnMetrics.accuracy}`);
  const trainFeatures = v.extractHogDataset(dataset.train);
  const softmax = new v.SoftmaxRegression(trainFeatures[0].features.length, 6);
  const history = softmax.train(trainFeatures, { epochs: 30 });
  assert.ok(history.at(-1).loss < history[0].loss);
  const restored = v.SoftmaxRegression.fromCheckpoint(softmax.toCheckpoint());
  assert.deepEqual(
    restored.predictProba(trainFeatures[0].features).map((x) => Math.round(x * 1e9)),
    softmax.predictProba(trainFeatures[0].features).map((x) => Math.round(x * 1e9)),
  );
});

test("classification metrics on known predictions", () => {
  const metrics = v.classificationMetrics([0, 1, 1, 2], [0, 1, 2, 2], 3);
  assert.equal(metrics.accuracy, 0.75);
  assert.equal(metrics.confusionMatrix[2][1], 1);
  assert.ok(metrics.macroF1 > 0.6);
});

test("mean shift tracking moves toward bright blob", () => {
  const img = v.createImage(64, 64, 1, 20);
  v.drawFilledCircle(img, 40, 32, 8, 240);
  const targetHistogram = v.windowHistogram(v.toGrayscale(img), 40, 32, 8, 8);
  const tracked = v.meanShiftTrack(img, { x: 24, y: 24, width: 16, height: 16 }, { targetHistogram });
  assert.ok(Math.abs(tracked.center.x - 40) < 6, `cx=${tracked.center.x}`);
});

test("clahe, gabor, structure tensor, equalize produce valid images", () => {
  const img = v.generateScene({ seed: 2, objectCount: 3, width: 64, height: 64 }).image;
  const clahe = v.claheLite(img, 4, 4);
  assert.equal(clahe.width, 64);
  const gabor = v.gaborFilter(v.drawSinePattern(32, 32, 0.15, 0), 0, 6);
  assert.ok(Math.max(...gabor.data) > 0);
  const tensor = v.structureTensor(v.generateCornerScene({}));
  assert.equal(tensor.sxx.width, 64);
  const eq = v.equalizeHistogram(v.drawGradient(32, 32));
  assert.ok(Math.max(...eq.data) > 200);
  assert.ok(v.edgeDensity(v.generateEdgeScene({})) > 0);
});
