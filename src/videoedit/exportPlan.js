import { clamp } from './time.js';
import { clipEnd } from './timeline.js';
export const EXPORT_PRESETS = Object.freeze({
  youtube1080: {
    label: 'YouTube 1080p', width: 1920, height: 1080, fps: 30,
    videoCodec: 'h264', audioCodec: 'aac', videoBitrateKbps: 12000,
    audioBitrateKbps: 192, container: 'mp4', colorSpace: 'bt709',
  },
  youtube4k: {
    label: 'YouTube 4K', width: 3840, height: 2160, fps: 30,
    videoCodec: 'h265', audioCodec: 'aac', videoBitrateKbps: 45000,
    audioBitrateKbps: 256, container: 'mp4', colorSpace: 'bt709',
  },
  verticalShorts: {
    label: 'Vertical Shorts 9:16', width: 1080, height: 1920, fps: 30,
    videoCodec: 'h264', audioCodec: 'aac', videoBitrateKbps: 10000,
    audioBitrateKbps: 160, container: 'mp4', colorSpace: 'bt709',
  },
  square: {
    label: 'Square 1:1', width: 1080, height: 1080, fps: 30,
    videoCodec: 'h264', audioCodec: 'aac', videoBitrateKbps: 9000,
    audioBitrateKbps: 160, container: 'mp4', colorSpace: 'bt709',
  },
  podcastAudio: {
    label: 'Podcast audio', width: 0, height: 0, fps: 0,
    videoCodec: null, audioCodec: 'aac', videoBitrateKbps: 0,
    audioBitrateKbps: 160, container: 'm4a', colorSpace: null,
  },
  proxy: {
    label: 'Proxy 720p', width: 1280, height: 720, fps: 25,
    videoCodec: 'h264', audioCodec: 'aac', videoBitrateKbps: 2500,
    audioBitrateKbps: 96, container: 'mp4', colorSpace: 'bt709',
  },
  masterProRes: {
    label: 'Master ProRes', width: 1920, height: 1080, fps: 25,
    videoCodec: 'prores', audioCodec: 'pcm', videoBitrateKbps: 147000,
    audioBitrateKbps: 1536, container: 'mov', colorSpace: 'bt709',
  },
  gif: {
    label: 'Animated GIF', width: 640, height: 360, fps: 15,
    videoCodec: 'gif', audioCodec: null, videoBitrateKbps: 3000,
    audioBitrateKbps: 0, container: 'gif', colorSpace: 'srgb',
  },
  webmVp9: {
    label: 'WebM VP9', width: 1920, height: 1080, fps: 30,
    videoCodec: 'vp9', audioCodec: 'opus', videoBitrateKbps: 8000,
    audioBitrateKbps: 128, container: 'webm', colorSpace: 'bt709',
  },
});
export function presetNames() {
  return Object.keys(EXPORT_PRESETS);
}
export function evenDimension(value) {
  return Math.max(2, Math.round(value / 2) * 2);
}
export function fitDimensions(sourceWidth, sourceHeight, maxWidth, maxHeight) {
  if (!(sourceWidth > 0) || !(sourceHeight > 0)) throw new RangeError('source dimensions must be positive');
  const scale = Math.min(maxWidth / sourceWidth, maxHeight / sourceHeight);
  return {
    width: evenDimension(sourceWidth * scale),
    height: evenDimension(sourceHeight * scale),
    scale,
  };
}
export function cropToAspect(width, height, aspectWidth, aspectHeight) {
  const target = aspectWidth / aspectHeight;
  const current = width / height;
  if (current > target) {
    const croppedWidth = evenDimension(height * target);
    return { width: croppedWidth, height, x: Math.floor((width - croppedWidth) / 2), y: 0 };
  }
  const croppedHeight = evenDimension(width / target);
  return { width, height: croppedHeight, x: 0, y: Math.floor((height - croppedHeight) / 2) };
}
export function recommendedBitrateKbps(width, height, fps, quality = 'standard') {
  const pixelsPerSecond = width * height * fps;
  const bitsPerPixel = { low: 0.06, standard: 0.12, high: 0.2, master: 0.8 }[quality];
  if (bitsPerPixel === undefined) throw new RangeError(`unknown quality: ${quality}`);
  return Math.round((pixelsPerSecond * bitsPerPixel) / 1000);
}
export function estimateFileSizeBytes(durationSeconds, videoBitrateKbps, audioBitrateKbps) {
  const totalKbps = videoBitrateKbps + audioBitrateKbps;
  return Math.round((totalKbps * 1000 * durationSeconds) / 8);
}
export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = units[0];
  for (let i = 1; i < units.length && value >= 1024; i += 1) {
    value /= 1024;
    unit = units[i];
  }
  return `${value.toFixed(1)} ${unit}`;
}
export function chunkPlan(duration, chunkSeconds = 30, overlapSeconds = 0.5) {
  if (!(duration > 0)) return [];
  if (!(chunkSeconds > 0)) throw new RangeError('chunkSeconds must be positive');
  const chunks = [];
  let start = 0;
  let index = 0;
  while (start < duration) {
    const end = Math.min(duration, start + chunkSeconds);
    chunks.push({
      index,
      start,
      end,
      duration: end - start,
      renderStart: Math.max(0, start - (index === 0 ? 0 : overlapSeconds)),
      renderEnd: Math.min(duration, end + (end < duration ? overlapSeconds : 0)),
    });
    start = end;
    index += 1;
  }
  return chunks;
}
export function buildSegments(timeline, range = null) {
  const start = range?.start ?? 0;
  const end = range?.end ?? timeline.duration();
  const points = new Set([start, end]);
  for (const clip of timeline.allClips()) {
    if (clip.start > start && clip.start < end) points.add(clip.start);
    const clipFinish = clipEnd(clip);
    if (clipFinish > start && clipFinish < end) points.add(clipFinish);
    if (clip.transitionIn) {
      const point = clip.start + clip.transitionIn.duration;
      if (point > start && point < end) points.add(point);
    }
    if (clip.transitionOut) {
      const point = clipFinish - clip.transitionOut.duration;
      if (point > start && point < end) points.add(point);
    }
  }
  const sorted = [...points].sort((a, b) => a - b);
  const segments = [];
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const segmentStart = sorted[i];
    const segmentEnd = sorted[i + 1];
    if (segmentEnd - segmentStart < 1e-9) continue;
    const mid = (segmentStart + segmentEnd) / 2;
    const active = timeline.clipsAt(mid).map(({ track, clip }) => ({
      trackId: track.id,
      clipId: clip.id,
      kind: track.kind,
    }));
    const signature = active.map((item) => item.clipId).join('|');
    const last = segments[segments.length - 1];
    if (last && last.signature === signature && Math.abs(last.end - segmentStart) < 1e-9) {
      last.end = segmentEnd;
      last.duration = last.end - last.start;
    } else {
      segments.push({
        index: segments.length,
        start: segmentStart,
        end: segmentEnd,
        duration: segmentEnd - segmentStart,
        active,
        signature,
      });
    }
  }
  for (const segment of segments) delete segment.signature;
  return segments;
}
export function resolveExportSettings(timeline, presetName = 'youtube1080', overrides = {}) {
  const preset = EXPORT_PRESETS[presetName];
  if (!preset) throw new RangeError(`unknown export preset: ${presetName}`);
  const settings = { ...preset, preset: presetName, ...overrides };
  if (settings.width > 0) settings.width = evenDimension(settings.width);
  if (settings.height > 0) settings.height = evenDimension(settings.height);
  if (!settings.fps) settings.fps = timeline.fps;
  if (settings.videoCodec && !overrides.videoBitrateKbps && overrides.quality) {
    settings.videoBitrateKbps = recommendedBitrateKbps(
      settings.width, settings.height, settings.fps, overrides.quality,
    );
  }
  settings.sampleRate = overrides.sampleRate ?? timeline.sampleRate ?? 48000;
  settings.channels = overrides.channels ?? 2;
  settings.subtitleMode = overrides.subtitleMode ?? 'none';
  settings.range = overrides.range ?? null;
  return settings;
}
export function validateExportSettings(settings, timeline) {
  const issues = [];
  if (settings.videoCodec) {
    if (settings.width % 2 !== 0 || settings.height % 2 !== 0) issues.push('dimensions must be even');
    if (settings.width < 16 || settings.height < 16) issues.push('dimensions too small');
    if (!(settings.fps > 0)) issues.push('fps must be positive');
    if (!(settings.videoBitrateKbps > 0)) issues.push('video bitrate must be positive');
  }
  if (settings.audioCodec && !(settings.audioBitrateKbps > 0)) issues.push('audio bitrate must be positive');
  if (timeline && timeline.duration() <= 0) issues.push('timeline is empty');
  if (settings.range && settings.range.end <= settings.range.start) issues.push('export range is empty');
  if (settings.container === 'gif' && settings.audioCodec) issues.push('GIF cannot carry audio');
  if (settings.container === 'webm' && settings.videoCodec === 'h264') issues.push('WebM needs VP8/VP9/AV1 video');
  return issues;
}
export function buildExportPlan(timeline, presetName = 'youtube1080', overrides = {}) {
  const settings = resolveExportSettings(timeline, presetName, overrides);
  const range = settings.range ?? { start: 0, end: timeline.duration() };
  const duration = Math.max(0, range.end - range.start);
  const segments = buildSegments(timeline, range);
  const audioClips = timeline.clipsInRange(range.start, range.end, 'audio')
    .concat(timeline.clipsInRange(range.start, range.end, 'video'));
  const chunks = chunkPlan(duration, overrides.chunkSeconds ?? 30);
  const estimatedSizeBytes = estimateFileSizeBytes(
    duration, settings.videoBitrateKbps, settings.audioBitrateKbps,
  );
  const warnings = validateExportSettings(settings, timeline);
  if (timeline.validate().length) warnings.push('timeline has validation issues');
  const videoTracks = timeline.tracksOfKind('video').filter((track) => !track.hidden);
  if (settings.videoCodec && videoTracks.length === 0) warnings.push('no visible video tracks');
  return {
    settings,
    range,
    duration,
    totalFrames: settings.videoCodec ? Math.ceil(duration * settings.fps) : 0,
    segments,
    segmentCount: segments.length,
    audioClipCount: audioClips.length,
    chunks,
    estimatedSizeBytes,
    estimatedSize: formatBytes(estimatedSizeBytes),
    warnings,
    requiresTranscode: settings.videoCodec !== null,
    loudnessTargetDb: overrides.loudnessTargetDb ?? -14,
    truePeakCeilingDb: overrides.truePeakCeilingDb ?? -1,
  };
}
const CODEC_ENCODERS = Object.freeze({
  h264: 'libx264',
  h265: 'libx265',
  vp9: 'libvpx-vp9',
  av1: 'libsvtav1',
  prores: 'prores_ks',
  gif: 'gif',
  aac: 'aac',
  opus: 'libopus',
  pcm: 'pcm_s16le',
  mp3: 'libmp3lame',
});
export function encoderFor(codec) {
  const encoder = CODEC_ENCODERS[codec];
  if (!encoder) throw new RangeError(`no encoder mapping for codec: ${codec}`);
  return encoder;
}
export function buildFFmpegArgs(plan, options = {}) {
  const { settings } = plan;
  const inputs = options.inputs ?? {};
  const output = options.output ?? `output.${settings.container}`;
  const args = ['ffmpeg', '-y'];
  const inputIndex = new Map();
  let nextInput = 0;
  for (const [sourceId, path] of Object.entries(inputs)) {
    args.push('-i', path);
    inputIndex.set(sourceId, nextInput);
    nextInput += 1;
  }
  if (nextInput === 0) {
    args.push('-f', 'lavfi', '-i', `color=c=black:s=${settings.width}x${settings.height}:r=${settings.fps}`);
    inputIndex.set('__black', 0);
  }
  const filters = [];
  if (settings.videoCodec) {
    filters.push(`[0:v]scale=${settings.width}:${settings.height}:force_original_aspect_ratio=decrease,pad=${settings.width}:${settings.height}:(ow-iw)/2:(oh-ih)/2,fps=${settings.fps}[vout]`);
  }
  if (settings.subtitleMode === 'burn' && options.subtitlePath) {
    const escaped = options.subtitlePath.replace(/:/g, '\\:');
    filters[0] = filters[0].replace('[vout]', `[vpre]`);
    filters.push(`[vpre]subtitles='${escaped}'[vout]`);
  }
  if (filters.length) args.push('-filter_complex', filters.join(';'));
  if (settings.videoCodec) {
    args.push('-map', '[vout]');
    args.push('-c:v', encoderFor(settings.videoCodec));
    args.push('-b:v', `${settings.videoBitrateKbps}k`);
    if (settings.videoCodec === 'h264') args.push('-pix_fmt', 'yuv420p', '-profile:v', 'high');
    if (settings.videoCodec === 'prores') args.push('-profile:v', '3');
    args.push('-r', String(settings.fps));
  } else {
    args.push('-vn');
  }
  if (settings.audioCodec) {
    args.push('-c:a', encoderFor(settings.audioCodec));
    args.push('-b:a', `${settings.audioBitrateKbps}k`);
    args.push('-ar', String(settings.sampleRate));
    args.push('-ac', String(settings.channels));
    args.push('-af', `loudnorm=I=${plan.loudnessTargetDb}:TP=${plan.truePeakCeilingDb}:LRA=11`);
  } else {
    args.push('-an');
  }
  if (plan.range.start > 0) args.push('-ss', String(plan.range.start));
  args.push('-t', String(plan.duration));
  if (settings.container === 'mp4') args.push('-movflags', '+faststart');
  args.push(output);
  return args;
}
export function deliveryChecklist(plan) {
  const checks = [];
  checks.push({ name: 'duration positive', pass: plan.duration > 0 });
  checks.push({ name: 'no export warnings', pass: plan.warnings.length === 0 });
  checks.push({ name: 'even dimensions', pass: !plan.settings.videoCodec || (plan.settings.width % 2 === 0 && plan.settings.height % 2 === 0) });
  checks.push({ name: 'loudness target set', pass: Number.isFinite(plan.loudnessTargetDb) });
  checks.push({ name: 'segments cover range', pass: plan.segments.length > 0 });
  const covered = plan.segments.reduce((sum, segment) => sum + segment.duration, 0);
  checks.push({ name: 'segment coverage matches duration', pass: Math.abs(covered - plan.duration) < 0.01 });
  return checks;
}
export function batchExportPlans(timeline, presetNamesList) {
  return presetNamesList.map((name) => buildExportPlan(timeline, name));
}
export function clampExportRange(timeline, start, end) {
  const duration = timeline.duration();
  return {
    start: clamp(start, 0, duration),
    end: clamp(end, 0, duration),
  };
}
