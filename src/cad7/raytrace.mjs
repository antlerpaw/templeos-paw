import {
  OCTAVE_BANDS,
  airAbsorptionDbPerMetre,
  assertPositive,
  clamp,
  seededRandom,
  toVec3,
  vecAdd,
  vecDistance,
  vecDot,
  vecLength,
  vecNormalize,
  vecReflect,
  vecScale,
  vecSub,
} from "./core.mjs";

export function fibonacciSphereDirections(count) {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError("count must be a positive integer");
  }
  const directions = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const z = 1 - (2 * (i + 0.5)) / count;
    const radius = Math.sqrt(Math.max(0, 1 - z * z));
    const theta = goldenAngle * i;
    directions.push({
      x: radius * Math.cos(theta),
      y: radius * Math.sin(theta),
      z,
    });
  }
  return directions;
}

export function randomDirections(count, seed = 1) {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError("count must be a positive integer");
  }
  const random = seededRandom(seed);
  const directions = [];
  for (let i = 0; i < count; i++) {
    const z = random() * 2 - 1;
    const theta = random() * 2 * Math.PI;
    const radius = Math.sqrt(Math.max(0, 1 - z * z));
    directions.push({
      x: radius * Math.cos(theta),
      y: radius * Math.sin(theta),
      z,
    });
  }
  return directions;
}

export function randomHemisphereDirection(normal, random) {
  const n = vecNormalize(normal);
  const helper =
    Math.abs(n.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const tangentRaw = {
    x: helper.y * n.z - helper.z * n.y,
    y: helper.z * n.x - helper.x * n.z,
    z: helper.x * n.y - helper.y * n.x,
  };
  const tangent = vecNormalize(tangentRaw);
  const bitangent = {
    x: n.y * tangent.z - n.z * tangent.y,
    y: n.z * tangent.x - n.x * tangent.z,
    z: n.x * tangent.y - n.y * tangent.x,
  };
  const cosTheta = Math.sqrt(random());
  const sinTheta = Math.sqrt(1 - cosTheta * cosTheta);
  const phi = random() * 2 * Math.PI;
  const direction = vecAdd(
    vecAdd(
      vecScale(tangent, sinTheta * Math.cos(phi)),
      vecScale(bitangent, sinTheta * Math.sin(phi)),
    ),
    vecScale(n, cosTheta),
  );
  return vecNormalize(direction);
}

const WALL_PLANES = [
  { name: "west", axis: "x", side: "low" },
  { name: "east", axis: "x", side: "high" },
  { name: "south", axis: "y", side: "low" },
  { name: "north", axis: "y", side: "high" },
  { name: "floor", axis: "z", side: "low" },
  { name: "ceiling", axis: "z", side: "high" },
];

function wallPlaneValue(room, wall) {
  if (wall.side === "low") {
    return 0;
  }
  if (wall.axis === "x") {
    return room.length;
  }
  if (wall.axis === "y") {
    return room.width;
  }
  return room.height;
}

export function nearestWallHit(room, origin, direction) {
  const o = toVec3(origin);
  const d = vecNormalize(toVec3(direction));
  let best = null;
  for (const wall of WALL_PLANES) {
    const component = d[wall.axis];
    if (Math.abs(component) < 1e-12) {
      continue;
    }
    const plane = wallPlaneValue(room, wall);
    const distance = (plane - o[wall.axis]) / component;
    if (distance <= 1e-9) {
      continue;
    }
    if (!best || distance < best.distance) {
      best = { wall: wall.name, axis: wall.axis, distance };
    }
  }
  if (!best) {
    return null;
  }
  const point = vecAdd(o, vecScale(d, best.distance));
  point.x = clamp(point.x, 0, room.length);
  point.y = clamp(point.y, 0, room.width);
  point.z = clamp(point.z, 0, room.height);
  return { ...best, point, normal: room.surfaceNormal(best.wall) };
}

export function closestApproachToSegment(point, start, end) {
  const p = toVec3(point);
  const a = toVec3(start);
  const b = toVec3(end);
  const segment = vecSub(b, a);
  const lengthSquared = vecDot(segment, segment);
  if (lengthSquared === 0) {
    return { distance: vecDistance(p, a), t: 0, point: a };
  }
  const t = clamp(vecDot(vecSub(p, a), segment) / lengthSquared, 0, 1);
  const closest = vecAdd(a, vecScale(segment, t));
  return { distance: vecDistance(p, closest), t, point: closest };
}

export function traceSingleRay(room, source, direction, options = {}) {
  const maxBounces = options.maxBounces ?? 20;
  const maxTime = options.maxTime ?? 1.0;
  const bandIndex = options.bandIndex ?? 4;
  const scatteringOverride = options.scattering ?? null;
  const random = seededRandom(options.seed ?? 3);
  room.assertBandIndex(bandIndex);
  let position = room.assertInside(source, "source");
  let dir = vecNormalize(toVec3(direction, "direction"));
  let energy = 1;
  let time = 0;
  let distanceTravelled = 0;
  const points = [{ ...position }];
  const bounces = [];
  const airDbPerMetre = airAbsorptionDbPerMetre(
    OCTAVE_BANDS[bandIndex],
    room.temperatureC,
    room.humidity,
  );
  for (let bounce = 0; bounce < maxBounces; bounce++) {
    const hit = nearestWallHit(room, position, dir);
    if (!hit) {
      break;
    }
    const segmentTime = hit.distance / room.speedOfSound;
    if (time + segmentTime > maxTime) {
      const remaining = (maxTime - time) * room.speedOfSound;
      const endPoint = vecAdd(position, vecScale(dir, remaining));
      points.push(endPoint);
      distanceTravelled += remaining;
      time = maxTime;
      break;
    }
    time += segmentTime;
    distanceTravelled += hit.distance;
    energy *= Math.pow(10, (-airDbPerMetre * hit.distance) / 10);
    const alpha = room.surfaces[hit.wall].alpha[bandIndex];
    const scattering =
      scatteringOverride ?? room.surfaces[hit.wall].scattering[bandIndex];
    energy *= 1 - alpha;
    points.push({ ...hit.point });
    bounces.push({
      wall: hit.wall,
      point: { ...hit.point },
      time,
      energyAfter: energy,
      alpha,
      scattering,
    });
    if (energy < 1e-8) {
      position = hit.point;
      break;
    }
    if (random() < scattering) {
      dir = randomHemisphereDirection(hit.normal, random);
    } else {
      dir = vecReflect(dir, hit.normal);
    }
    dir = vecNormalize(dir);
    position = vecAdd(hit.point, vecScale(dir, 1e-7));
    position.x = clamp(position.x, 0, room.length);
    position.y = clamp(position.y, 0, room.width);
    position.z = clamp(position.z, 0, room.height);
  }
  return {
    points,
    bounces,
    finalEnergy: energy,
    time,
    distanceTravelled,
    bounceCount: bounces.length,
  };
}

export function traceRays(room, source, receiver, options = {}) {
  const rayCount = options.rayCount ?? 2000;
  const maxTime = options.maxTime ?? 1.0;
  const maxBounces = options.maxBounces ?? 100;
  const bandIndex = options.bandIndex ?? 4;
  const binWidth = options.binWidth ?? 0.005;
  const receiverRadius = options.receiverRadius ?? 0.25;
  const seed = options.seed ?? 11;
  const useFibonacci = options.fibonacci ?? true;
  assertPositive(maxTime, "maxTime");
  assertPositive(binWidth, "binWidth");
  assertPositive(receiverRadius, "receiverRadius");
  room.assertBandIndex(bandIndex);
  const src = room.assertInside(source, "source");
  const rec = room.assertInside(receiver, "receiver");
  const directions = useFibonacci
    ? fibonacciSphereDirections(rayCount)
    : randomDirections(rayCount, seed);
  const random = seededRandom(seed);
  const binCount = Math.ceil(maxTime / binWidth);
  const histogram = new Float64Array(binCount);
  const arrivals = [];
  const airDbPerMetre = airAbsorptionDbPerMetre(
    OCTAVE_BANDS[bandIndex],
    room.temperatureC,
    room.humidity,
  );
  const captureCorrection =
    1 / Math.max(1, (rayCount * Math.PI * receiverRadius ** 2) / (4 * Math.PI));
  let totalCapturedEnergy = 0;
  let totalBounces = 0;
  for (let rayIndex = 0; rayIndex < rayCount; rayIndex++) {
    let position = { ...src };
    let dir = directions[rayIndex];
    let energy = 1 / rayCount;
    let time = 0;
    for (let bounce = 0; bounce <= maxBounces; bounce++) {
      const hit = nearestWallHit(room, position, dir);
      if (!hit) {
        break;
      }
      const segmentLength = hit.distance;
      const segmentTime = segmentLength / room.speedOfSound;
      if (time + segmentTime > maxTime) {
        break;
      }
      const approach = closestApproachToSegment(rec, position, hit.point);
      if (approach.distance <= receiverRadius && segmentLength > 0) {
        const arrivalTime =
          time + (approach.t * segmentLength) / room.speedOfSound;
        const binIndex = Math.floor(arrivalTime / binWidth);
        if (binIndex >= 0 && binIndex < binCount) {
          const captured =
            energy * captureCorrection * (receiverRadius * receiverRadius);
          histogram[binIndex] += captured;
          totalCapturedEnergy += captured;
          if (arrivals.length < 5000) {
            arrivals.push({
              time: arrivalTime,
              energy: captured,
              bounce,
              distance: arrivalTime * room.speedOfSound,
            });
          }
        }
      }
      time += segmentTime;
      energy *= Math.pow(10, (-airDbPerMetre * segmentLength) / 10);
      const alpha = room.surfaces[hit.wall].alpha[bandIndex];
      const scattering =
        options.scattering ?? room.surfaces[hit.wall].scattering[bandIndex];
      energy *= 1 - alpha;
      totalBounces += 1;
      if (energy < 1e-10) {
        break;
      }
      if (random() < scattering) {
        dir = randomHemisphereDirection(hit.normal, random);
      } else {
        dir = vecNormalize(vecReflect(dir, hit.normal));
      }
      position = vecAdd(hit.point, vecScale(dir, 1e-7));
      position.x = clamp(position.x, 0, room.length);
      position.y = clamp(position.y, 0, room.width);
      position.z = clamp(position.z, 0, room.height);
    }
  }
  arrivals.sort((a, b) => a.time - b.time);
  const echogram = Array.from(histogram, (energy, index) => ({
    time: index * binWidth,
    energy,
    levelDb: 10 * Math.log10(Math.max(energy, 1e-20)),
  }));
  return {
    echogram,
    arrivals,
    rayCount,
    bandIndex,
    frequency: OCTAVE_BANDS[bandIndex],
    totalCapturedEnergy,
    meanBouncesPerRay: totalBounces / rayCount,
    receiverRadius,
    binWidth,
  };
}

export function decayCurveFromEchogram(echogram) {
  const totalEnergy = echogram.reduce((sum, bin) => sum + bin.energy, 0);
  if (totalEnergy <= 0) {
    return echogram.map((bin) => ({ time: bin.time, levelDb: -Infinity }));
  }
  let remaining = totalEnergy;
  const curve = [];
  for (const bin of echogram) {
    curve.push({
      time: bin.time,
      levelDb: 10 * Math.log10(Math.max(remaining / totalEnergy, 1e-12)),
    });
    remaining -= bin.energy;
  }
  return curve;
}

export function estimateRt60FromDecay(curve, fromDb = -5, toDb = -35) {
  const points = curve.filter(
    (point) => point.levelDb <= fromDb && point.levelDb >= toDb,
  );
  if (points.length < 2) {
    return { rt60: NaN, pointsUsed: points.length, slopeDbPerSecond: NaN };
  }
  const n = points.length;
  const meanTime = points.reduce((sum, point) => sum + point.time, 0) / n;
  const meanLevel = points.reduce((sum, point) => sum + point.levelDb, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (const point of points) {
    sxx += (point.time - meanTime) ** 2;
    sxy += (point.time - meanTime) * (point.levelDb - meanLevel);
  }
  if (sxx === 0) {
    return { rt60: NaN, pointsUsed: n, slopeDbPerSecond: NaN };
  }
  const slope = sxy / sxx;
  return {
    rt60: slope < 0 ? -60 / slope : Infinity,
    pointsUsed: n,
    slopeDbPerSecond: slope,
  };
}

export function specularReflectionDirection(direction, wallName, room) {
  const normal = room.surfaceNormal(wallName);
  return vecReflect(vecNormalize(toVec3(direction)), normal);
}

export function grazingAngle(direction, wallName, room) {
  const normal = room.surfaceNormal(wallName);
  const dir = vecNormalize(toVec3(direction));
  const incidence = Math.acos(clamp(Math.abs(vecDot(dir, normal)), 0, 1));
  return Math.PI / 2 - incidence;
}

export function meanAbsorptionPathStats(room, source, options = {}) {
  const directions = fibonacciSphereDirections(options.rayCount ?? 256);
  let totalBounces = 0;
  let totalDistance = 0;
  let totalEnergy = 0;
  for (const direction of directions) {
    const trace = traceSingleRay(room, source, direction, {
      maxBounces: options.maxBounces ?? 50,
      maxTime: options.maxTime ?? 1.0,
      bandIndex: options.bandIndex ?? 4,
      seed: options.seed ?? 5,
    });
    totalBounces += trace.bounceCount;
    totalDistance += trace.distanceTravelled;
    totalEnergy += trace.finalEnergy;
  }
  const count = directions.length;
  return {
    meanBounces: totalBounces / count,
    meanDistance: totalDistance / count,
    meanFinalEnergy: totalEnergy / count,
    theoreticalMeanFreePath: room.meanFreePath(),
  };
}

export function flutterEchoCheck(room) {
  const pairs = [
    { name: "west-east", distance: room.length, walls: ["west", "east"] },
    { name: "south-north", distance: room.width, walls: ["south", "north"] },
    { name: "floor-ceiling", distance: room.height, walls: ["floor", "ceiling"] },
  ];
  return pairs.map((pair) => {
    const alphaA = room.surfaces[pair.walls[0]].alpha[4];
    const alphaB = room.surfaces[pair.walls[1]].alpha[4];
    const roundTripTime = (2 * pair.distance) / room.speedOfSound;
    const roundTripLossDb =
      -10 * Math.log10(Math.max((1 - alphaA) * (1 - alphaB), 1e-9));
    const risk =
      roundTripLossDb < 3 && pair.distance > 2
        ? "high"
        : roundTripLossDb < 6
          ? "medium"
          : "low";
    return {
      pair: pair.name,
      distance: pair.distance,
      roundTripTimeMs: roundTripTime * 1000,
      repetitionFrequency: 1 / roundTripTime,
      roundTripLossDb,
      flutterRisk: risk,
    };
  });
}

export function directionLength(direction) {
  return vecLength(toVec3(direction));
}
