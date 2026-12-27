import { ByteWriter, ByteReader } from './bytes.mjs';
import { clamp } from './rng.mjs';

export const RESOLUTION_LADDER = Object.freeze([
  { name: 'q', width: 320, height: 180, fps: 15, bitrateBps: 150000 },
  { name: 'h', width: 640, height: 360, fps: 30, bitrateBps: 500000 },
  { name: 'f', width: 1280, height: 720, fps: 30, bitrateBps: 1500000 },
  { name: 'fhd', width: 1920, height: 1080, fps: 30, bitrateBps: 3000000 },
  { name: 'uhd', width: 3840, height: 2160, fps: 30, bitrateBps: 8000000 },
]);

export function bitrateForResolution(width, height, fps = 30, codec = 'VP8') {
  const pixels = width * height;
  const bitsPerPixel = codec === 'AV1' ? 0.06 : codec === 'VP9' ? 0.075 : codec === 'H264' ? 0.1 : 0.09;
  return Math.round(pixels * fps * bitsPerPixel);
}

export function makeSimulcastLayers(maxWidth = 1280, maxHeight = 720, codec = 'VP8') {
  const layers = [];
  const scales = [
    { rid: 'q', scale: 4, fpsScale: 0.5 },
    { rid: 'h', scale: 2, fpsScale: 1 },
    { rid: 'f', scale: 1, fpsScale: 1 },
  ];
  for (let i = 0; i < scales.length; i++) {
    const { rid, scale, fpsScale } = scales[i];
    const width = Math.max(160, Math.round(maxWidth / scale / 2) * 2);
    const height = Math.max(90, Math.round(maxHeight / scale / 2) * 2);
    const fps = Math.round(30 * fpsScale);
    layers.push({
      rid,
      layerId: i,
      spatialLayer: i,
      temporalLayer: 0,
      width,
      height,
      fps,
      scaleResolutionDownBy: scale,
      maxBitrateBps: bitrateForResolution(width, height, fps, codec),
      active: true,
      paused: false,
    });
  }
  return layers;
}

export function makeSvcLayers(spatialLayers = 3, temporalLayers = 3, maxWidth = 1280, maxHeight = 720, codec = 'VP9') {
  const layers = [];
  for (let spatial = 0; spatial < spatialLayers; spatial++) {
    const scale = 2 ** (spatialLayers - 1 - spatial);
    const width = Math.max(160, Math.round(maxWidth / scale / 2) * 2);
    const height = Math.max(90, Math.round(maxHeight / scale / 2) * 2);
    for (let temporal = 0; temporal < temporalLayers; temporal++) {
      const fps = Math.round(30 / 2 ** (temporalLayers - 1 - temporal));
      const layerId = spatial * temporalLayers + temporal;
      layers.push({
        rid: `s${spatial}t${temporal}`,
        layerId,
        spatialLayer: spatial,
        temporalLayer: temporal,
        width,
        height,
        fps,
        scaleResolutionDownBy: scale,
        maxBitrateBps: Math.round(bitrateForResolution(width, height, 30, codec) / 2 ** (temporalLayers - 1 - temporal)),
        dependsOn: dependenciesFor(spatial, temporal, temporalLayers),
        active: true,
        paused: false,
      });
    }
  }
  return layers;
}

export function dependenciesFor(spatial, temporal, temporalLayers = 3) {
  const deps = [];
  if (spatial > 0) deps.push((spatial - 1) * temporalLayers + temporal);
  if (temporal > 0) deps.push(spatial * temporalLayers + temporal - 1);
  return deps;
}

export function validateLayerGraph(layers) {
  const errors = [];
  const ids = new Set(layers.map((l) => l.layerId));
  for (const layer of layers) {
    for (const dep of layer.dependsOn || []) {
      if (!ids.has(dep)) errors.push(`layer ${layer.rid} depends on missing ${dep}`);
      if (dep === layer.layerId) errors.push(`layer ${layer.rid} depends on itself`);
    }
    if (layer.maxBitrateBps <= 0) errors.push(`layer ${layer.rid} has non-positive bitrate`);
    if (layer.width <= 0 || layer.height <= 0) errors.push(`layer ${layer.rid} has bad dimensions`);
  }
  const visited = new Set();
  const visiting = new Set();
  const byId = new Map(layers.map((l) => [l.layerId, l]));
  const visit = (id) => {
    if (visited.has(id)) return true;
    if (visiting.has(id)) return false;
    visiting.add(id);
    for (const dep of byId.get(id).dependsOn || []) {
      if (!visit(dep)) return false;
    }
    visiting.delete(id);
    visited.add(id);
    return true;
  };
  for (const layer of layers) {
    if (!visit(layer.layerId)) {
      errors.push('layer dependency cycle detected');
      break;
    }
  }
  return { valid: errors.length === 0, errors };
}

export function canDecodeLayer(layer, decodedLayerIds) {
  for (const dep of layer.dependsOn || []) {
    if (!decodedLayerIds.has(dep)) return false;
  }
  return true;
}

export class LayerSelector {
  constructor(layers, options = {}) {
    this.layers = [...layers].sort((a, b) => a.maxBitrateBps - b.maxBitrateBps);
    this.currentRid = options.initialRid || this.layers[0]?.rid || null;
    this.hysteresis = options.hysteresis ?? 0.2;
    this.switchUpHoldMs = options.switchUpHoldMs ?? 2000;
    this.lastSwitchMs = -Infinity;
    this.candidateSinceMs = null;
    this.candidateRid = null;
    this.switches = 0;
    this.keyframeRequests = 0;
    this.maxWidth = options.maxWidth ?? Infinity;
    this.maxHeight = options.maxHeight ?? Infinity;
    this.maxFps = options.maxFps ?? Infinity;
  }
  eligibleLayers() {
    return this.layers.filter(
      (layer) => layer.active && !layer.paused && layer.width <= this.maxWidth && layer.height <= this.maxHeight && layer.fps <= this.maxFps,
    );
  }
  setReceiverPreferences(prefs) {
    if (prefs.maxWidth !== undefined) this.maxWidth = prefs.maxWidth;
    if (prefs.maxHeight !== undefined) this.maxHeight = prefs.maxHeight;
    if (prefs.maxFps !== undefined) this.maxFps = prefs.maxFps;
  }
  bestForBitrate(availableBps) {
    const eligible = this.eligibleLayers();
    if (!eligible.length) return null;
    let best = eligible[0];
    for (const layer of eligible) {
      if (layer.maxBitrateBps <= availableBps) best = layer;
    }
    return best;
  }
  currentLayer() {
    return this.layers.find((l) => l.rid === this.currentRid) || null;
  }
  select(availableBps, nowMs) {
    const best = this.bestForBitrate(availableBps);
    if (!best) return { layer: null, switched: false, needsKeyframe: false };
    const current = this.currentLayer();
    if (!current || current.rid === best.rid) {
      this.currentRid = best.rid;
      this.candidateRid = null;
      return { layer: best, switched: false, needsKeyframe: false };
    }
    const switchingUp = best.maxBitrateBps > current.maxBitrateBps;
    if (switchingUp) {
      if (availableBps < best.maxBitrateBps * (1 + this.hysteresis)) {
        return { layer: current, switched: false, needsKeyframe: false, reason: 'hysteresis' };
      }
      if (this.candidateRid !== best.rid) {
        this.candidateRid = best.rid;
        this.candidateSinceMs = nowMs;
        return { layer: current, switched: false, needsKeyframe: false, reason: 'hold' };
      }
      if (nowMs - this.candidateSinceMs < this.switchUpHoldMs) {
        return { layer: current, switched: false, needsKeyframe: false, reason: 'hold' };
      }
    }
    this.currentRid = best.rid;
    this.candidateRid = null;
    this.lastSwitchMs = nowMs;
    this.switches++;
    this.keyframeRequests++;
    return { layer: best, switched: true, needsKeyframe: true, direction: switchingUp ? 'up' : 'down' };
  }
  selectSvcSet(availableBps, targetSpatial, targetTemporal) {
    const selected = [];
    let usedBps = 0;
    const sorted = [...this.layers].sort(
      (a, b) => a.spatialLayer - b.spatialLayer || a.temporalLayer - b.temporalLayer,
    );
    for (const layer of sorted) {
      if (layer.spatialLayer > targetSpatial || layer.temporalLayer > targetTemporal) continue;
      if (usedBps + layer.maxBitrateBps > availableBps && selected.length > 0) continue;
      if (!canDecodeLayer(layer, new Set(selected.map((l) => l.layerId))) && selected.length > 0) continue;
      selected.push(layer);
      usedBps += layer.maxBitrateBps;
    }
    return { layers: selected, usedBps };
  }
  snapshot() {
    return {
      currentRid: this.currentRid,
      switches: this.switches,
      keyframeRequests: this.keyframeRequests,
      eligible: this.eligibleLayers().map((l) => l.rid),
    };
  }
}

export class DynacastController {
  constructor(layers) {
    this.layers = layers;
    this.subscribersByRid = new Map(layers.map((l) => [l.rid, 0]));
  }
  subscribe(rid) {
    this.subscribersByRid.set(rid, (this.subscribersByRid.get(rid) || 0) + 1);
    this.refreshPaused();
  }
  unsubscribe(rid) {
    const count = Math.max(0, (this.subscribersByRid.get(rid) || 0) - 1);
    this.subscribersByRid.set(rid, count);
    this.refreshPaused();
  }
  refreshPaused() {
    for (const layer of this.layers) {
      layer.paused = (this.subscribersByRid.get(layer.rid) || 0) === 0;
    }
  }
  activeRids() {
    return this.layers.filter((l) => !l.paused).map((l) => l.rid);
  }
  savedBitrateBps() {
    return this.layers.filter((l) => l.paused).reduce((sum, l) => sum + l.maxBitrateBps, 0);
  }
}

export class QualityScaler {
  constructor(options = {}) {
    this.width = options.width || 1280;
    this.height = options.height || 720;
    this.fps = options.fps || 30;
    this.minWidth = options.minWidth || 320;
    this.minHeight = options.minHeight || 180;
    this.loadEwma = 0;
    this.scaleSteps = 0;
  }
  onLoadSample(cpuLoad, nowMs) {
    void nowMs;
    this.loadEwma = this.loadEwma === 0 ? cpuLoad : this.loadEwma * 0.8 + cpuLoad * 0.2;
    let action = 'none';
    if (this.loadEwma > 0.9 && this.width > this.minWidth) {
      this.width = Math.max(this.minWidth, Math.round(this.width / 1.5 / 2) * 2);
      this.height = Math.max(this.minHeight, Math.round(this.height / 1.5 / 2) * 2);
      this.scaleSteps++;
      action = 'downscale-resolution';
    } else if (this.loadEwma > 0.8 && this.fps > 15) {
      this.fps = Math.max(15, Math.round(this.fps / 2));
      action = 'downscale-fps';
    } else if (this.loadEwma < 0.4 && this.fps < 30) {
      this.fps = Math.min(30, this.fps * 2);
      action = 'upscale-fps';
    }
    return { action, width: this.width, height: this.height, fps: this.fps, load: this.loadEwma };
  }
}

export function encodeDependencyDescriptor(descriptor) {
  const writer = new ByteWriter();
  writer.u8(descriptor.spatialLayer & 0x03);
  writer.u8(descriptor.temporalLayer & 0x03);
  writer.u16(descriptor.frameId & 0xffff);
  writer.u8(descriptor.dependsOn.length);
  for (const dep of descriptor.dependsOn) writer.u16(dep & 0xffff);
  writer.u8(descriptor.decodeTargetIndications?.length || 0);
  for (const indication of descriptor.decodeTargetIndications || []) writer.u8(indication & 0x03);
  return writer.toBuffer();
}

export function decodeDependencyDescriptor(buffer) {
  const reader = new ByteReader(buffer);
  const spatialLayer = reader.u8();
  const temporalLayer = reader.u8();
  const frameId = reader.u16();
  const depCount = reader.u8();
  const dependsOn = [];
  for (let i = 0; i < depCount; i++) dependsOn.push(reader.u16());
  const indicationCount = reader.u8();
  const decodeTargetIndications = [];
  for (let i = 0; i < indicationCount; i++) decodeTargetIndications.push(reader.u8());
  return { spatialLayer, temporalLayer, frameId, dependsOn, decodeTargetIndications };
}

export function frameSizeForBitrate(bitrateBps, fps, keyframe, rng) {
  const averageBytes = bitrateBps / 8 / fps;
  const factor = keyframe ? 4.5 : 0.82;
  const jitter = rng ? 0.85 + rng.nextFloat() * 0.3 : 1;
  return Math.max(120, Math.round(averageBytes * factor * jitter));
}

export function temporalLayerForFrame(frameIndex, temporalLayers = 3) {
  if (temporalLayers <= 1) return 0;
  if (frameIndex % 4 === 0) return 0;
  if (frameIndex % 2 === 0) return 1;
  return Math.min(2, temporalLayers - 1);
}

export function isKeyframeDue(frameIndex, fps, keyframeIntervalSeconds = 5, forced = false) {
  if (forced) return true;
  if (frameIndex === 0) return true;
  return frameIndex % Math.max(1, Math.round(fps * keyframeIntervalSeconds)) === 0;
}

export function summarizeLayers(layers) {
  return layers.map((layer) => ({
    rid: layer.rid,
    width: layer.width,
    height: layer.height,
    fps: layer.fps,
    maxBitrateBps: layer.maxBitrateBps,
    spatialLayer: layer.spatialLayer,
    temporalLayer: layer.temporalLayer,
  }));
}

export function totalLayerBitrate(layers) {
  return layers.reduce((sum, layer) => sum + layer.maxBitrateBps, 0);
}

export function clampLayerToBitrate(layer, availableBps) {
  return { ...layer, effectiveBitrateBps: clamp(availableBps, 30000, layer.maxBitrateBps) };
}
