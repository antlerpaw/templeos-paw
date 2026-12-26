const R = 6371008.8;
const DEG = Math.PI / 180;
function latLon(p) {
  if (Array.isArray(p)) return { lon: p[0], lat: p[1] };
  return { lat: p.lat, lon: p.lon ?? p.lng };
}
function haversine(a, b) {
  const dLat = (b.lat - a.lat) * DEG;
  const dLon = (b.lon - a.lon) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function dbscan(points, epsilonMeters, minPoints = 3) {
  if (!(epsilonMeters > 0)) throw new RangeError("epsilon must be positive");
  if (!Number.isInteger(minPoints) || minPoints < 1) throw new RangeError("minPoints must be positive integer");
  const pts = points.map((p, index) => ({ point: p, ...latLon(p), index, cluster: undefined, visited: false }));
  const neighborsOf = (target) => pts.filter((p) => haversine(target, p) <= epsilonMeters);
  let clusterId = 0;
  for (const p of pts) {
    if (p.visited) continue;
    p.visited = true;
    const neighbors = neighborsOf(p);
    if (neighbors.length < minPoints) {
      p.cluster = -1;
      continue;
    }
    p.cluster = clusterId;
    const queue = neighbors.filter((n) => n !== p);
    while (queue.length) {
      const current = queue.shift();
      if (!current.visited) {
        current.visited = true;
        const currentNeighbors = neighborsOf(current);
        if (currentNeighbors.length >= minPoints) {
          for (const n of currentNeighbors) if (!queue.includes(n)) queue.push(n);
        }
      }
      if (current.cluster === undefined || current.cluster === -1) current.cluster = clusterId;
    }
    clusterId++;
  }
  const clusters = new Map();
  const noise = [];
  for (const p of pts) {
    if (p.cluster === -1 || p.cluster === undefined) noise.push(p.point);
    else {
      if (!clusters.has(p.cluster)) clusters.set(p.cluster, []);
      clusters.get(p.cluster).push(p.point);
    }
  }
  return {
    clusters: [...clusters.entries()].map(([id, members]) => ({ id, points: members, centroid: centroidOf(members), count: members.length })),
    noise,
    labels: pts.map((p) => p.cluster ?? -1),
  };
}
export function centroidOf(points) {
  if (!points.length) return null;
  let lat = 0;
  let lon = 0;
  for (const p of points) {
    const q = latLon(p);
    lat += q.lat;
    lon += q.lon;
  }
  return { lat: lat / points.length, lon: lon / points.length };
}
export function weightedCentroid(points, weightFn = (p) => p.weight ?? 1) {
  let lat = 0;
  let lon = 0;
  let total = 0;
  for (const p of points) {
    const w = weightFn(p);
    const q = latLon(p);
    lat += q.lat * w;
    lon += q.lon * w;
    total += w;
  }
  if (total === 0) return null;
  return { lat: lat / total, lon: lon / total, totalWeight: total };
}
export function kMeans(points, k, opts = {}) {
  if (!Number.isInteger(k) || k < 1) throw new RangeError("k must be positive integer");
  if (points.length < k) throw new RangeError("fewer points than clusters");
  const maxIter = opts.maxIterations ?? 100;
  const random = mulberry32(opts.seed ?? 42);
  const pts = points.map((p) => ({ point: p, ...latLon(p) }));
  const centroids = kMeansPlusPlusInit(pts, k, random);
  let assignments = new Array(pts.length).fill(0);
  let iterations = 0;
  for (iterations = 0; iterations < maxIter; iterations++) {
    let changed = false;
    pts.forEach((p, i) => {
      let best = 0;
      let bestDist = Infinity;
      centroids.forEach((c, ci) => {
        const d = haversine(p, c);
        if (d < bestDist) {
          bestDist = d;
          best = ci;
        }
      });
      if (assignments[i] !== best) changed = true;
      assignments[i] = best;
    });
    const sums = centroids.map(() => ({ lat: 0, lon: 0, count: 0 }));
    pts.forEach((p, i) => {
      sums[assignments[i]].lat += p.lat;
      sums[assignments[i]].lon += p.lon;
      sums[assignments[i]].count++;
    });
    sums.forEach((s, i) => {
      if (s.count > 0) centroids[i] = { lat: s.lat / s.count, lon: s.lon / s.count };
      else centroids[i] = { ...pts[Math.floor(random() * pts.length)] };
    });
    if (!changed && iterations > 0) break;
  }
  const clusters = centroids.map((centroid, id) => {
    const members = pts.filter((_, i) => assignments[i] === id).map((p) => p.point);
    return { id, centroid, points: members, count: members.length };
  });
  let inertia = 0;
  pts.forEach((p, i) => {
    inertia += haversine(p, centroids[assignments[i]]) ** 2;
  });
  return { clusters, assignments, iterations, inertia };
}
function kMeansPlusPlusInit(pts, k, random) {
  const centroids = [{ lat: pts[Math.floor(random() * pts.length)].lat, lon: pts[0].lon }];
  centroids[0] = { lat: pts[Math.floor(random() * pts.length)].lat, lon: pts[Math.floor(random() * pts.length)].lon };
  while (centroids.length < k) {
    const distances = pts.map((p) => Math.min(...centroids.map((c) => haversine(p, c) ** 2)));
    const total = distances.reduce((s, d) => s + d, 0);
    if (total === 0) {
      centroids.push({ ...pts[centroids.length % pts.length] });
      continue;
    }
    let threshold = random() * total;
    let chosen = pts[pts.length - 1];
    for (let i = 0; i < pts.length; i++) {
      threshold -= distances[i];
      if (threshold <= 0) {
        chosen = pts[i];
        break;
      }
    }
    centroids.push({ lat: chosen.lat, lon: chosen.lon });
  }
  return centroids;
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function gridCluster(points, cellSizeDegrees) {
  if (!(cellSizeDegrees > 0)) throw new RangeError("cell size must be positive");
  const cells = new Map();
  for (const p of points) {
    const q = latLon(p);
    const cx = Math.floor(q.lon / cellSizeDegrees);
    const cy = Math.floor(q.lat / cellSizeDegrees);
    const key = `${cx},${cy}`;
    if (!cells.has(key)) cells.set(key, { key, cellX: cx, cellY: cy, points: [] });
    cells.get(key).points.push(p);
  }
  return [...cells.values()].map((cell) => ({
    ...cell,
    count: cell.points.length,
    centroid: centroidOf(cell.points),
    bbox: {
      minLon: cell.cellX * cellSizeDegrees,
      maxLon: (cell.cellX + 1) * cellSizeDegrees,
      minLat: cell.cellY * cellSizeDegrees,
      maxLat: (cell.cellY + 1) * cellSizeDegrees,
    },
  }));
}
export function clusterByZoom(points, zoom, radiusPx = 40) {
  const metersPerPixel = (156543.03392 * Math.cos(0)) / 2 ** zoom;
  const radiusMeters = radiusPx * metersPerPixel;
  const cellDegrees = (radiusMeters / 111320) * 2;
  return gridCluster(points, Math.max(cellDegrees, 1e-9));
}
export function heatmapGrid(points, bbox, cols, rows, opts = {}) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) throw new RangeError("cols/rows must be positive integers");
  const weightFn = opts.weightFn ?? ((p) => p.weight ?? 1);
  const cells = new Array(cols * rows).fill(0);
  const lonSpan = bbox.maxLon - bbox.minLon;
  const latSpan = bbox.maxLat - bbox.minLat;
  if (lonSpan <= 0 || latSpan <= 0) throw new RangeError("invalid bbox");
  for (const p of points) {
    const q = latLon(p);
    if (q.lon < bbox.minLon || q.lon > bbox.maxLon || q.lat < bbox.minLat || q.lat > bbox.maxLat) continue;
    const cx = Math.min(cols - 1, Math.floor(((q.lon - bbox.minLon) / lonSpan) * cols));
    const cy = Math.min(rows - 1, Math.floor(((bbox.maxLat - q.lat) / latSpan) * rows));
    cells[cy * cols + cx] += weightFn(p);
  }
  const max = Math.max(...cells, 0);
  return {
    cols,
    rows,
    bbox,
    cells,
    max,
    normalized: cells.map((v) => (max > 0 ? v / max : 0)),
    cellAt(col, row) {
      return cells[row * cols + col];
    },
    cellBbox(col, row) {
      const w = lonSpan / cols;
      const h = latSpan / rows;
      return {
        minLon: bbox.minLon + col * w,
        maxLon: bbox.minLon + (col + 1) * w,
        maxLat: bbox.maxLat - row * h,
        minLat: bbox.maxLat - (row + 1) * h,
      };
    },
  };
}
export function kernelDensityGrid(points, bbox, cols, rows, bandwidthMeters) {
  if (!(bandwidthMeters > 0)) throw new RangeError("bandwidth must be positive");
  const cells = new Array(cols * rows).fill(0);
  const lonSpan = bbox.maxLon - bbox.minLon;
  const latSpan = bbox.maxLat - bbox.minLat;
  const pts = points.map((p) => ({ ...latLon(p), weight: p.weight ?? 1 }));
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const center = {
        lon: bbox.minLon + ((col + 0.5) / cols) * lonSpan,
        lat: bbox.maxLat - ((row + 0.5) / rows) * latSpan,
      };
      let density = 0;
      for (const p of pts) {
        const d = haversine(center, p);
        const u = d / bandwidthMeters;
        if (u < 3) density += p.weight * Math.exp(-0.5 * u * u);
      }
      cells[row * cols + col] = density;
    }
  }
  const max = Math.max(...cells, 0);
  return { cols, rows, bbox, cells, max, normalized: cells.map((v) => (max > 0 ? v / max : 0)) };
}
export function hexbin(points, radiusDegrees) {
  if (!(radiusDegrees > 0)) throw new RangeError("radius must be positive");
  const width = Math.sqrt(3) * radiusDegrees;
  const height = 2 * radiusDegrees;
  const bins = new Map();
  for (const p of points) {
    const q = latLon(p);
    const col = Math.round(q.lon / width);
    const rowOffset = col % 2 === 0 ? 0 : height * 0.75;
    const row = Math.round((q.lat - rowOffset) / (height * 0.75));
    const key = `${col},${row}`;
    if (!bins.has(key)) {
      bins.set(key, {
        key,
        col,
        row,
        center: { lon: col * width, lat: row * height * 0.75 + rowOffset },
        points: [],
      });
    }
    bins.get(key).points.push(p);
  }
  return [...bins.values()].map((bin) => ({ ...bin, count: bin.points.length }));
}
export function hierarchicalCluster(points, distanceThresholdMeters) {
  let clusters = points.map((p, i) => ({ id: i, points: [p], centroid: latLon(p) }));
  let nextId = points.length;
  const mergeDistance = (a, b) => haversine(a.centroid, b.centroid);
  while (clusters.length > 1) {
    let bestPair = null;
    let bestDist = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const d = mergeDistance(clusters[i], clusters[j]);
        if (d < bestDist) {
          bestDist = d;
          bestPair = [i, j];
        }
      }
    }
    if (bestDist > distanceThresholdMeters) break;
    const [i, j] = bestPair;
    const mergedPoints = [...clusters[i].points, ...clusters[j].points];
    const merged = { id: nextId++, points: mergedPoints, centroid: centroidOf(mergedPoints), mergeDistance: bestDist };
    clusters = clusters.filter((_, idx) => idx !== i && idx !== j);
    clusters.push(merged);
  }
  return clusters.map((c) => ({ ...c, count: c.points.length }));
}
export function silhouetteScore(points, assignments) {
  const pts = points.map((p) => latLon(p));
  const labels = [...new Set(assignments)];
  if (labels.length < 2) return 0;
  let total = 0;
  pts.forEach((p, i) => {
    const own = assignments[i];
    const same = pts.filter((_, j) => j !== i && assignments[j] === own);
    const a = same.length ? same.reduce((s, q) => s + haversine(p, q), 0) / same.length : 0;
    let b = Infinity;
    for (const label of labels) {
      if (label === own) continue;
      const others = pts.filter((_, j) => assignments[j] === label);
      if (!others.length) continue;
      const mean = others.reduce((s, q) => s + haversine(p, q), 0) / others.length;
      b = Math.min(b, mean);
    }
    total += Math.max(a, b) === 0 ? 0 : (b - a) / Math.max(a, b);
  });
  return total / pts.length;
}
