import {
  OCTAVE_BANDS,
  airAbsorptionDbPerMetre,
  assertNonNegative,
  assertPositive,
  reflectionCoefficientFromAlpha,
  toVec3,
  vecDistance,
} from "./core.mjs";
import { addImpulse } from "./fft.mjs";

function axisImages(sourceCoordinate, dimension, maxOrder) {
  const images = [];
  for (let n = -maxOrder; n <= maxOrder; n++) {
    for (let parity = 0; parity <= 1; parity++) {
      const position =
        parity === 0
          ? 2 * n * dimension + sourceCoordinate
          : 2 * n * dimension - sourceCoordinate;
      const reflections = Math.abs(2 * n - parity);
      if (reflections > maxOrder) {
        continue;
      }
      let lowWallCount;
      let highWallCount;
      if (position >= sourceCoordinate) {
        highWallCount = Math.ceil(reflections / 2);
        lowWallCount = Math.floor(reflections / 2);
      } else {
        lowWallCount = Math.ceil(reflections / 2);
        highWallCount = Math.floor(reflections / 2);
      }
      images.push({
        position,
        reflections,
        lowWallCount,
        highWallCount,
        cellIndex: n,
        parity,
      });
    }
  }
  return images;
}

export function imageSources(room, source, receiver, options = {}) {
  const maxOrder = options.maxOrder ?? 3;
  const maxTime = options.maxTime ?? Infinity;
  if (!Number.isInteger(maxOrder) || maxOrder < 0) {
    throw new RangeError("maxOrder must be a non-negative integer");
  }
  const src = room.assertInside(source, "source");
  const rec = room.assertInside(receiver, "receiver");
  const c = room.speedOfSound;
  const xImages = axisImages(src.x, room.length, maxOrder);
  const yImages = axisImages(src.y, room.width, maxOrder);
  const zImages = axisImages(src.z, room.height, maxOrder);
  const results = [];
  for (const xImage of xImages) {
    for (const yImage of yImages) {
      for (const zImage of zImages) {
        const order =
          xImage.reflections + yImage.reflections + zImage.reflections;
        if (order > maxOrder) {
          continue;
        }
        const position = {
          x: xImage.position,
          y: yImage.position,
          z: zImage.position,
        };
        const distance = vecDistance(position, rec);
        const delay = distance / c;
        if (delay > maxTime) {
          continue;
        }
        const wallCounts = {
          west: xImage.lowWallCount,
          east: xImage.highWallCount,
          south: yImage.lowWallCount,
          north: yImage.highWallCount,
          floor: zImage.lowWallCount,
          ceiling: zImage.highWallCount,
        };
        const bandAmplitudes = [];
        for (let band = 0; band < OCTAVE_BANDS.length; band++) {
          let amplitude = 1 / Math.max(distance, 1e-9);
          for (const [wallName, count] of Object.entries(wallCounts)) {
            if (count === 0) {
              continue;
            }
            const alpha = room.surfaces[wallName].alpha[band];
            const coefficient = reflectionCoefficientFromAlpha(alpha);
            amplitude *= Math.pow(coefficient, count);
          }
          const airDb = airAbsorptionDbPerMetre(
            OCTAVE_BANDS[band],
            room.temperatureC,
            room.humidity,
          );
          amplitude *= Math.pow(10, (-airDb * distance) / 20);
          bandAmplitudes.push(amplitude);
        }
        results.push({
          position,
          order,
          distance,
          delay,
          wallCounts,
          bandAmplitudes,
          amplitude: bandAmplitudes[4],
        });
      }
    }
  }
  results.sort((a, b) => a.delay - b.delay);
  return results;
}

export function directSound(room, source, receiver) {
  const src = room.assertInside(source, "source");
  const rec = room.assertInside(receiver, "receiver");
  const distance = vecDistance(src, rec);
  return {
    distance,
    delay: distance / room.speedOfSound,
    amplitude: 1 / Math.max(distance, 1e-9),
    order: 0,
  };
}

export function earlyReflections(room, source, receiver, options = {}) {
  const maxDelayMs = options.maxDelayMs ?? 80;
  assertPositive(maxDelayMs, "maxDelayMs");
  const direct = directSound(room, source, receiver);
  const images = imageSources(room, source, receiver, {
    maxOrder: options.maxOrder ?? 3,
  });
  return images
    .filter((image) => image.order > 0)
    .map((image) => ({
      ...image,
      relativeDelayMs: (image.delay - direct.delay) * 1000,
      relativeLevelDb:
        20 * Math.log10(image.amplitude / Math.max(direct.amplitude, 1e-12)),
      direction: arrivalDirection(image.position, receiver),
    }))
    .filter((image) => image.relativeDelayMs <= maxDelayMs);
}

export function arrivalDirection(imagePosition, receiver) {
  const rec = toVec3(receiver);
  const dx = imagePosition.x - rec.x;
  const dy = imagePosition.y - rec.y;
  const dz = imagePosition.z - rec.z;
  const horizontal = Math.hypot(dx, dy);
  return {
    azimuth: Math.atan2(dy, dx),
    elevation: Math.atan2(dz, horizontal),
    azimuthDegrees: (Math.atan2(dy, dx) * 180) / Math.PI,
    elevationDegrees: (Math.atan2(dz, horizontal) * 180) / Math.PI,
  };
}

export function firstOrderReflections(room, source, receiver) {
  const images = imageSources(room, source, receiver, { maxOrder: 1 });
  return images.filter((image) => image.order === 1);
}

export function reflectionPathPoints(room, source, receiver, wallName) {
  const src = room.assertInside(source, "source");
  const rec = room.assertInside(receiver, "receiver");
  const mirrored = { ...src };
  switch (wallName) {
    case "west":
      mirrored.x = -src.x;
      break;
    case "east":
      mirrored.x = 2 * room.length - src.x;
      break;
    case "south":
      mirrored.y = -src.y;
      break;
    case "north":
      mirrored.y = 2 * room.width - src.y;
      break;
    case "floor":
      mirrored.z = -src.z;
      break;
    case "ceiling":
      mirrored.z = 2 * room.height - src.z;
      break;
    default:
      throw new RangeError(`unknown wall "${wallName}"`);
  }
  const axis = { west: "x", east: "x", south: "y", north: "y", floor: "z", ceiling: "z" }[
    wallName
  ];
  const planeValue = {
    west: 0,
    east: room.length,
    south: 0,
    north: room.width,
    floor: 0,
    ceiling: room.height,
  }[wallName];
  const denominator = rec[axis] - mirrored[axis];
  const t = denominator === 0 ? 0.5 : (planeValue - mirrored[axis]) / denominator;
  const bounce = {
    x: mirrored.x + t * (rec.x - mirrored.x),
    y: mirrored.y + t * (rec.y - mirrored.y),
    z: mirrored.z + t * (rec.z - mirrored.z),
  };
  const pathLength = vecDistance(src, bounce) + vecDistance(bounce, rec);
  return {
    wall: wallName,
    points: [src, bounce, rec],
    bouncePoint: bounce,
    pathLength,
    delay: pathLength / room.speedOfSound,
  };
}

export function generateRir(room, source, receiver, options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const duration = options.duration ?? 1.0;
  const maxOrder = options.maxOrder ?? 12;
  const bandIndex = options.bandIndex ?? 4;
  assertPositive(sampleRate, "sampleRate");
  assertPositive(duration, "duration");
  room.assertBandIndex(bandIndex);
  const sampleCount = Math.max(1, Math.round(duration * sampleRate));
  const rir = new Float64Array(sampleCount);
  const images = imageSources(room, source, receiver, {
    maxOrder,
    maxTime: duration,
  });
  for (const image of images) {
    const position = image.delay * sampleRate;
    if (position >= sampleCount) {
      continue;
    }
    addImpulse(rir, position, image.bandAmplitudes[bandIndex]);
  }
  return {
    samples: rir,
    sampleRate,
    duration,
    imageCount: images.length,
    bandIndex,
    frequency: OCTAVE_BANDS[bandIndex],
  };
}

export function generateMultibandRir(room, source, receiver, options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const duration = options.duration ?? 1.0;
  const maxOrder = options.maxOrder ?? 12;
  assertPositive(sampleRate, "sampleRate");
  assertPositive(duration, "duration");
  const sampleCount = Math.max(1, Math.round(duration * sampleRate));
  const bands = OCTAVE_BANDS.map(() => new Float64Array(sampleCount));
  const images = imageSources(room, source, receiver, {
    maxOrder,
    maxTime: duration,
  });
  for (const image of images) {
    const position = image.delay * sampleRate;
    if (position >= sampleCount) {
      continue;
    }
    for (let band = 0; band < OCTAVE_BANDS.length; band++) {
      addImpulse(bands[band], position, image.bandAmplitudes[band]);
    }
  }
  return {
    bands: bands.map((samples, bandIndex) => ({
      frequency: OCTAVE_BANDS[bandIndex],
      samples,
    })),
    sampleRate,
    duration,
    imageCount: images.length,
  };
}

export function stochasticLateTail(room, options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const duration = options.duration ?? 1.0;
  const startTime = options.startTime ?? 0.08;
  const bandIndex = options.bandIndex ?? 4;
  const seed = options.seed ?? 7;
  assertPositive(sampleRate, "sampleRate");
  assertPositive(duration, "duration");
  assertNonNegative(startTime, "startTime");
  const rt60 = room.rt60(bandIndex, "eyring");
  const decayConstant = 6.91 / rt60;
  const sampleCount = Math.round(duration * sampleRate);
  const tail = new Float64Array(sampleCount);
  let state = (Math.floor(Math.abs(seed)) || 1) >>> 0;
  const nextRandom = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const startSample = Math.floor(startTime * sampleRate);
  const startAmplitude = Math.exp(-decayConstant * startTime);
  for (let i = startSample; i < sampleCount; i++) {
    const time = i / sampleRate;
    const envelope = Math.exp(-decayConstant * (time - startTime));
    tail[i] = (nextRandom() * 2 - 1) * envelope * startAmplitude;
  }
  return { samples: tail, sampleRate, rt60, startTime };
}

export function hybridRir(room, source, receiver, options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const duration = options.duration ?? 1.0;
  const crossoverTime = options.crossoverTime ?? 0.08;
  const early = generateRir(room, source, receiver, {
    sampleRate,
    duration,
    maxOrder: options.maxOrder ?? 8,
    bandIndex: options.bandIndex ?? 4,
  });
  const tail = stochasticLateTail(room, {
    sampleRate,
    duration,
    startTime: crossoverTime,
    bandIndex: options.bandIndex ?? 4,
    seed: options.seed ?? 7,
  });
  const samples = new Float64Array(early.samples.length);
  const crossoverSample = Math.floor(crossoverTime * sampleRate);
  const fadeSamples = Math.max(1, Math.floor(0.01 * sampleRate));
  let earlyEnergy = 0;
  for (let i = 0; i < crossoverSample && i < samples.length; i++) {
    earlyEnergy += early.samples[i] * early.samples[i];
  }
  let tailEnergy = 0;
  for (let i = crossoverSample; i < samples.length; i++) {
    tailEnergy += tail.samples[i] * tail.samples[i];
  }
  const tailGain =
    tailEnergy > 0 && earlyEnergy > 0
      ? Math.sqrt((earlyEnergy * 0.5) / tailEnergy)
      : 0;
  for (let i = 0; i < samples.length; i++) {
    let value = early.samples[i];
    if (i >= crossoverSample) {
      const fade = Math.min(1, (i - crossoverSample) / fadeSamples);
      value = value * (1 - fade) + tail.samples[i] * tailGain * fade;
    }
    samples[i] = value;
  }
  return {
    samples,
    sampleRate,
    duration,
    crossoverTime,
    rt60: tail.rt60,
    imageCount: early.imageCount,
  };
}

export function echogramFromImages(images, options = {}) {
  const binWidth = options.binWidth ?? 0.005;
  const duration = options.duration ?? 1.0;
  assertPositive(binWidth, "binWidth");
  assertPositive(duration, "duration");
  const binCount = Math.ceil(duration / binWidth);
  const bins = new Array(binCount).fill(0);
  const counts = new Array(binCount).fill(0);
  for (const image of images) {
    const index = Math.floor(image.delay / binWidth);
    if (index < 0 || index >= binCount) {
      continue;
    }
    bins[index] += image.amplitude * image.amplitude;
    counts[index] += 1;
  }
  return bins.map((energy, index) => ({
    time: index * binWidth,
    energy,
    levelDb: 10 * Math.log10(Math.max(energy, 1e-20)),
    count: counts[index],
  }));
}

export function imageDensityAtTime(room, time) {
  assertNonNegative(time, "time");
  const c = room.speedOfSound;
  return (4 * Math.PI * c * c * c * time * time) / room.volume;
}

export function expectedImageCount(room, time) {
  assertNonNegative(time, "time");
  const c = room.speedOfSound;
  const radius = c * time;
  return ((4 / 3) * Math.PI * radius ** 3) / room.volume;
}

export function mixingTime(room) {
  const meanFreeTime = room.meanFreeTime();
  return Math.sqrt(room.volume) / room.speedOfSound + 4 * meanFreeTime;
}
