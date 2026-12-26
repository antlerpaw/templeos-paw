// CD-ROM controller: command/response FIFOs, sector streaming,
// MSF addressing, XA-ADPCM audio decoding, subchannel position reports.
export function bcdToBin(v) {
  return ((v >> 4) & 15) * 10 + (v & 15);
}
export function binToBcd(v) {
  return (Math.floor(v / 10) << 4) | (v % 10);
}
export function msfToLba(m, s, f) {
  return (m * 60 + s) * 75 + f - 150;
}
export function lbaToMsf(lba) {
  const total = lba + 150;
  return {
    m: Math.floor(total / (60 * 75)),
    s: Math.floor(total / 75) % 60,
    f: total % 75,
  };
}
const XA_FILTERS = [
  [0, 0],
  [60, 0],
  [115, -52],
  [98, -55],
  [122, -60],
];
export function decodeXaSector(sector, state = { prev: [[0, 0], [0, 0]] }) {
  const samples = [];
  const stereo = (sector[19] & 1) !== 0;
  const sampleRate = (sector[19] >> 2) & 3;
  for (let group = 0; group < 18; group++) {
    const base = 24 + group * 128;
    for (let unit = 0; unit < 4; unit++) {
      const headerByte = sector[base + 4 + unit * 2];
      const shift = headerByte & 15;
      const filter = Math.min((headerByte >> 4) & 7, 4);
      const [f0, f1] = XA_FILTERS[filter];
      const channel = stereo ? unit & 1 : 0;
      let [p1, p2] = state.prev[channel];
      const decoded = [];
      for (let i = 0; i < 28; i++) {
        const byte = sector[base + 16 + i * 4 + unit];
        let nibble = stereo && unit >= 2 ? byte >> 4 : byte & 15;
        if (!stereo && unit >= 2) nibble = byte >> 4;
        if (nibble >= 8) nibble -= 16;
        let sample = (nibble << 12) >> shift;
        sample += Math.floor((p1 * f0 + p2 * f1) / 64);
        sample = Math.max(-32768, Math.min(32767, sample));
        decoded.push(sample);
        p2 = p1;
        p1 = sample;
      }
      state.prev[channel] = [p1, p2];
      if (stereo) {
        for (const s of decoded) samples.push({ channel, sample: s });
      } else {
        for (const s of decoded) samples.push({ channel: 0, sample: s });
      }
    }
  }
  const left = [];
  const right = [];
  if (stereo) {
    const byChannel = [[], []];
    for (const entry of samples) byChannel[entry.channel].push(entry.sample);
    const n = Math.min(byChannel[0].length, byChannel[1].length);
    for (let i = 0; i < n; i++) {
      left.push(byChannel[0][i]);
      right.push(byChannel[1][i]);
    }
  } else {
    for (const entry of samples) {
      left.push(entry.sample);
      right.push(entry.sample);
    }
  }
  const interleaved = new Int16Array(left.length * 2);
  for (let i = 0; i < left.length; i++) {
    interleaved[i * 2] = left[i];
    interleaved[i * 2 + 1] = right[i];
  }
  return { samples: interleaved, stereo, sampleRate: sampleRate === 0 ? 37800 : 18900 };
}
export class CdRom {
  constructor() {
    this.reset();
    this.disc = null;
    this.sectorSize = 2352;
    this.tracks = [{ number: 1, startLba: 0, type: 'data' }];
    this.onIrq = null;
    this.onAudio = null;
  }
  reset() {
    this.index = 0;
    this.paramFifo = [];
    this.responseFifo = [];
    this.dataFifo = new Uint8Array(0);
    this.dataPos = 0;
    this.irqEnable = 0;
    this.irqFlag = 0;
    this.status = 0x02;
    this.mode = 0;
    this.seekLba = 0;
    this.currentLba = 0;
    this.reading = false;
    this.playing = false;
    this.muted = false;
    this.filterFile = 0;
    this.filterChannel = 0;
    this.sectorTimer = 0;
    this.pendingSecondResponse = null;
    this.xaState = { prev: [[0, 0], [0, 0]] };
    this.volume = [0x80, 0, 0, 0x80];
    this.lastCommand = 0;
    this.shellOpen = false;
  }
  loadDisc(bytes, sectorSize = 2352, tracks = null) {
    this.disc = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.sectorSize = sectorSize;
    if (tracks) this.tracks = tracks;
    this.status = 0x02;
    this.shellOpen = false;
    return Math.floor(this.disc.length / sectorSize);
  }
  eject() {
    this.disc = null;
    this.shellOpen = true;
    this.status = 0x10;
    this.reading = false;
    this.playing = false;
  }
  sectorCount() {
    if (!this.disc) return 0;
    return Math.floor(this.disc.length / this.sectorSize);
  }
  readSector(lba) {
    if (!this.disc || lba < 0 || lba >= this.sectorCount()) return null;
    const start = lba * this.sectorSize;
    return this.disc.subarray(start, start + this.sectorSize);
  }
  raiseIrq(kind) {
    this.irqFlag = kind & 7;
    if ((this.irqEnable & 7) && this.onIrq) this.onIrq(kind);
  }
  respond(bytes, irqKind = 3) {
    this.responseFifo = bytes.slice();
    this.raiseIrq(irqKind);
  }
  errorResponse(code = 0x40) {
    this.respond([this.status | 1, code], 5);
  }
  read(offset, size) {
    const reg = offset & 3;
    if (reg === 0) {
      let v = this.index & 3;
      if (this.paramFifo.length === 0) v |= 0x08;
      if (this.paramFifo.length < 16) v |= 0x10;
      if (this.responseFifo.length > 0) v |= 0x20;
      if (this.dataPos < this.dataFifo.length) v |= 0x40;
      if (this.pendingSecondResponse) v |= 0x80;
      return v;
    }
    if (reg === 1) {
      if (this.responseFifo.length === 0) return 0;
      return this.responseFifo.shift();
    }
    if (reg === 2) {
      if (this.dataPos >= this.dataFifo.length) return 0;
      return this.dataFifo[this.dataPos++];
    }
    if (this.index === 0) return this.irqEnable | 0xe0;
    if (this.index === 1) return this.irqFlag | 0xe0;
    return 0;
  }
  write(offset, size, value) {
    const reg = offset & 3;
    value &= 0xff;
    if (reg === 0) {
      this.index = value & 3;
      return;
    }
    if (this.index === 0) {
      if (reg === 1) this.executeCommand(value);
      else if (reg === 2) {
        if (this.paramFifo.length < 16) this.paramFifo.push(value);
      } else if (reg === 3) {
        if (value & 0x80) this.deliverSector();
      }
      return;
    }
    if (this.index === 1) {
      if (reg === 1) this.volume[0] = value;
      else if (reg === 2) this.volume[1] = value;
      else if (reg === 3) this.volume[2] = value;
      return;
    }
    if (this.index === 2) {
      if (reg === 1) this.volume[3] = value;
      else if (reg === 2) this.applyVolume();
      else if (reg === 3) this.irqEnable = value & 7;
      return;
    }
    if (this.index === 3) {
      if (reg === 1) this.volume[3] = value;
      else if (reg === 2) this.applyVolume();
      else if (reg === 3) {
        this.irqFlag &= ~(value & 7);
        if (value & 0x40) this.paramFifo = [];
        if (this.irqFlag === 0 && this.pendingSecondResponse) {
          const pending = this.pendingSecondResponse;
          this.pendingSecondResponse = null;
          this.respond(pending.bytes, pending.irq);
        }
      }
    }
  }
  applyVolume() {
    this.muted = this.volume.every((v) => v === 0);
  }
  takeParams(n) {
    const params = this.paramFifo.slice(0, n);
    this.paramFifo = this.paramFifo.slice(n);
    while (params.length < n) params.push(0);
    return params;
  }
  executeCommand(cmd) {
    this.lastCommand = cmd;
    if (!this.disc && cmd !== 0x01 && cmd !== 0x19 && cmd !== 0x1a) {
      this.paramFifo = [];
      this.errorResponse(0x80);
      return;
    }
    switch (cmd) {
      case 0x01:
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        return;
      case 0x02: {
        const [m, s, f] = this.takeParams(3);
        this.seekLba = msfToLba(bcdToBin(m), bcdToBin(s), bcdToBin(f));
        this.respond([this.statusByte()]);
        return;
      }
      case 0x03: {
        const params = this.takeParams(1);
        if (params[0] !== 0) {
          const track = this.tracks.find((t) => t.number === bcdToBin(params[0]));
          if (track) this.seekLba = track.startLba;
        }
        this.currentLba = this.seekLba;
        this.playing = true;
        this.reading = false;
        this.sectorTimer = 0;
        this.respond([this.statusByte()]);
        return;
      }
      case 0x04:
        this.paramFifo = [];
        this.currentLba += 75;
        this.respond([this.statusByte()]);
        return;
      case 0x05:
        this.paramFifo = [];
        this.currentLba = Math.max(0, this.currentLba - 75);
        this.respond([this.statusByte()]);
        return;
      case 0x06:
        this.startRead(false);
        return;
      case 0x07:
        this.playing = false;
        this.reading = false;
        this.status = 0x02;
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        this.pendingSecondResponse = { bytes: [this.statusByte()], irq: 2 };
        return;
      case 0x08:
        this.playing = false;
        this.status = 0x02;
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        this.pendingSecondResponse = { bytes: [this.statusByte()], irq: 2 };
        return;
      case 0x09:
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        this.pendingSecondResponse = { bytes: [this.statusByte()], irq: 2 };
        return;
      case 0x0a:
        this.reset();
        this.respond([this.statusByte()]);
        this.pendingSecondResponse = { bytes: [this.statusByte()], irq: 2 };
        return;
      case 0x0b:
        this.muted = true;
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        return;
      case 0x0c:
        this.muted = false;
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        return;
      case 0x0d: {
        const [file, channel] = this.takeParams(2);
        this.filterFile = file;
        this.filterChannel = channel;
        this.respond([this.statusByte()]);
        return;
      }
      case 0x0e: {
        const [mode] = this.takeParams(1);
        this.mode = mode;
        this.respond([this.statusByte()]);
        return;
      }
      case 0x0f:
        this.paramFifo = [];
        this.respond([this.statusByte(), this.mode, 0, this.filterFile, this.filterChannel]);
        return;
      case 0x10: {
        this.paramFifo = [];
        const sector = this.readSector(this.currentLba);
        if (!sector || this.sectorSize < 2352) {
          this.errorResponse();
          return;
        }
        this.respond(Array.from(sector.subarray(12, 20)));
        return;
      }
      case 0x11: {
        this.paramFifo = [];
        const msf = lbaToMsf(this.currentLba);
        const track = this.currentTrack();
        this.respond([
          binToBcd(track.number),
          1,
          binToBcd(msf.m), binToBcd(msf.s), binToBcd(msf.f),
          0,
          binToBcd(msf.m), binToBcd(msf.s), binToBcd(msf.f),
        ]);
        return;
      }
      case 0x12:
        this.paramFifo = [];
        this.currentLba = this.seekLba;
        this.respond([this.statusByte()]);
        this.pendingSecondResponse = { bytes: [this.statusByte()], irq: 2 };
        return;
      case 0x13:
        this.paramFifo = [];
        this.currentLba = this.seekLba;
        this.respond([this.statusByte()]);
        this.pendingSecondResponse = { bytes: [this.statusByte()], irq: 2 };
        return;
      case 0x14:
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        return;
      case 0x15:
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        return;
      case 0x16: {
        this.paramFifo = [];
        const first = this.tracks[0] ? this.tracks[0].number : 1;
        const last = this.tracks.length ? this.tracks[this.tracks.length - 1].number : 1;
        this.respond([this.statusByte(), binToBcd(first), binToBcd(last)]);
        return;
      }
      case 0x17: {
        const [trackNo] = this.takeParams(1);
        const n = bcdToBin(trackNo);
        let lba;
        if (n === 0) lba = this.sectorCount();
        else {
          const track = this.tracks.find((t) => t.number === n);
          lba = track ? track.startLba : 0;
        }
        const msf = lbaToMsf(lba);
        this.respond([this.statusByte(), binToBcd(msf.m), binToBcd(msf.s)]);
        return;
      }
      case 0x18:
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        this.pendingSecondResponse = { bytes: [this.statusByte()], irq: 2 };
        return;
      case 0x19: {
        const params = this.takeParams(1);
        if (params[0] === 0x20) this.respond([0x94, 0x09, 0x19, 0xc0]);
        else if (params[0] === 0x04) this.respond([this.statusByte()]);
        else if (params[0] === 0x05) this.respond([0x00, 0x00]);
        else this.respond([this.statusByte()]);
        return;
      }
      case 0x1a:
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        if (this.disc) {
          this.pendingSecondResponse = {
            bytes: [this.statusByte(), 0x00, 0x20, 0x00, 0x53, 0x43, 0x45, 0x41],
            irq: 2,
          };
        } else {
          this.pendingSecondResponse = { bytes: [0x08, 0x40], irq: 5 };
        }
        return;
      case 0x1b:
        this.startRead(true);
        return;
      case 0x1c:
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        return;
      case 0x1d:
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        this.pendingSecondResponse = { bytes: [this.statusByte()], irq: 2 };
        return;
      case 0x1e:
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        this.pendingSecondResponse = { bytes: [this.statusByte()], irq: 2 };
        return;
      case 0x1f:
        this.paramFifo = [];
        this.respond([this.statusByte()]);
        this.pendingSecondResponse = { bytes: [this.statusByte()], irq: 2 };
        return;
      default:
        this.paramFifo = [];
        this.errorResponse(0x40);
    }
  }
  statusByte() {
    let s = this.status & 0x02;
    if (this.playing) s |= 0x80;
    if (this.reading) s |= 0x40;
    if (this.shellOpen) s |= 0x10;
    if (!this.disc) s |= 0x08;
    return s;
  }
  currentTrack() {
    let current = this.tracks[0] || { number: 1, startLba: 0 };
    for (const track of this.tracks) {
      if (this.currentLba >= track.startLba) current = track;
    }
    return current;
  }
  startRead(withRetry) {
    this.paramFifo = [];
    this.currentLba = this.seekLba;
    this.reading = true;
    this.playing = false;
    this.sectorTimer = 0;
    this.respond([this.statusByte()]);
  }
  sectorPeriodCycles() {
    const doubleSpeed = this.mode & 0x80;
    const sectorsPerSecond = doubleSpeed ? 150 : 75;
    return Math.floor(33868800 / sectorsPerSecond);
  }
  tick(cycles) {
    if (!this.reading && !this.playing) return;
    this.sectorTimer += cycles;
    const period = this.sectorPeriodCycles();
    while (this.sectorTimer >= period) {
      this.sectorTimer -= period;
      this.advanceSector();
      if (!this.reading && !this.playing) break;
    }
  }
  advanceSector() {
    const sector = this.readSector(this.currentLba);
    if (!sector) {
      this.reading = false;
      this.playing = false;
      this.errorResponse(0x04);
      return;
    }
    if (this.playing) {
      if (this.onAudio && !this.muted && this.sectorSize >= 2352) {
        const samples = new Int16Array(588 * 2);
        for (let i = 0; i < 588; i++) {
          samples[i * 2] = sector[i * 4] | (sector[i * 4 + 1] << 8);
          samples[i * 2 + 1] = sector[i * 4 + 2] | (sector[i * 4 + 3] << 8);
          if (samples[i * 2] >= 0x8000) samples[i * 2] -= 0x10000;
          if (samples[i * 2 + 1] >= 0x8000) samples[i * 2 + 1] -= 0x10000;
        }
        this.onAudio(samples);
      }
      this.currentLba++;
      if (this.mode & 2) {
        const msf = lbaToMsf(this.currentLba);
        const track = this.currentTrack();
        this.respond([
          this.statusByte(), binToBcd(track.number), 1,
          binToBcd(msf.m), binToBcd(msf.s), binToBcd(msf.f), 0, 0,
        ], 1);
      }
      return;
    }
    const isXa = this.sectorSize >= 2352 && (sector[18] & 0x04) !== 0;
    const xaEnabled = (this.mode & 0x40) !== 0;
    if (isXa && xaEnabled) {
      const file = sector[16];
      const channel = sector[17];
      const filterOn = (this.mode & 0x08) !== 0;
      if (!filterOn || (file === this.filterFile && channel === this.filterChannel)) {
        if (this.onAudio && !this.muted) {
          const decoded = decodeXaSector(sector, this.xaState);
          this.onAudio(decoded.samples);
        }
      }
      this.currentLba++;
      return;
    }
    this.pendingSector = sector;
    this.pendingLba = this.currentLba;
    this.currentLba++;
    this.raiseIrq(1);
    this.responseFifo = [this.statusByte()];
  }
  deliverSector() {
    if (!this.pendingSector) return;
    const sector = this.pendingSector;
    const wholeSector = (this.mode & 0x20) !== 0;
    if (this.sectorSize === 2048) {
      this.dataFifo = new Uint8Array(sector);
    } else if (wholeSector) {
      this.dataFifo = new Uint8Array(sector.subarray(12, 12 + 2340));
    } else {
      this.dataFifo = new Uint8Array(sector.subarray(24, 24 + 2048));
    }
    this.dataPos = 0;
    this.pendingSector = null;
  }
  readDataWord() {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const byte = this.dataPos < this.dataFifo.length ? this.dataFifo[this.dataPos++] : 0;
      v |= byte << (8 * i);
    }
    return v >>> 0;
  }
  snapshot() {
    return {
      status: this.status,
      mode: this.mode,
      seekLba: this.seekLba,
      currentLba: this.currentLba,
      reading: this.reading,
      playing: this.playing,
      irqEnable: this.irqEnable,
      irqFlag: this.irqFlag,
      filterFile: this.filterFile,
      filterChannel: this.filterChannel,
    };
  }
  restore(s) {
    Object.assign(this, s);
    this.paramFifo = [];
    this.responseFifo = [];
    this.dataFifo = new Uint8Array(0);
    this.dataPos = 0;
    this.pendingSector = null;
  }
}
