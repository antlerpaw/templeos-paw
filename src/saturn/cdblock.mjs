import { clamp, decodeU16LE, decodeU32LE } from "./util.mjs";
export const CD_SECTOR_SIZE = 2048;
export const CD_RAW_SECTOR_SIZE = 2352;
export const CD_COMMAND = Object.freeze({
  getStatus: 0x00,
  getHardwareInfo: 0x01,
  getToc: 0x02,
  getSessionInfo: 0x03,
  initialize: 0x04,
  openTray: 0x05,
  endDataTransfer: 0x06,
  playDisc: 0x10,
  seekDisc: 0x11,
  scanDisc: 0x12,
  getSubcode: 0x20,
  connectCdDevice: 0x30,
  getCdDeviceConnection: 0x31,
  getLastBufferDestination: 0x32,
  setFilterRange: 0x40,
  getFilterRange: 0x41,
  setFilterSubheader: 0x42,
  getFilterSubheader: 0x43,
  setFilterMode: 0x44,
  getFilterMode: 0x45,
  setFilterConnection: 0x46,
  getFilterConnection: 0x47,
  resetSelector: 0x48,
  getBufferSize: 0x50,
  getSectorNumber: 0x51,
  calculateActualSize: 0x52,
  getActualSize: 0x53,
  getSectorInfo: 0x54,
  executeFadSearch: 0x55,
  getFadSearchResults: 0x56,
  setSectorLength: 0x60,
  getSectorData: 0x61,
  deleteSectorData: 0x62,
  getDeleteSectorData: 0x63,
  putSectorData: 0x64,
  copySectorData: 0x65,
  moveSectorData: 0x66,
  getCopyError: 0x67,
  changeDirectory: 0x70,
  readDirectory: 0x71,
  getFileSystemScope: 0x72,
  getFileInfo: 0x73,
  readFile: 0x74,
  abortFile: 0x75,
});
export const CD_STATUS = Object.freeze({
  busy: 0x00,
  pause: 0x01,
  standby: 0x02,
  play: 0x03,
  seek: 0x04,
  scan: 0x05,
  open: 0x06,
  noDisc: 0x07,
  retry: 0x08,
  error: 0x09,
  fatal: 0x0a,
  periodic: 0x20,
  transfer: 0x40,
  wait: 0x80,
  reject: 0xff,
});
export function fadToMsf(fad) {
  const totalFrames = Math.max(0, fad + 150);
  const minutes = Math.floor(totalFrames / (75 * 60));
  const seconds = Math.floor((totalFrames % (75 * 60)) / 75);
  const frames = totalFrames % 75;
  return { minutes, seconds, frames };
}
export function msfToFad(minutes, seconds, frames) {
  return ((minutes * 60 + seconds) * 75 + frames) - 150;
}
export function formatMsf(fad) {
  const msf = fadToMsf(fad);
  const pad = (v) => String(v).padStart(2, "0");
  return `${pad(msf.minutes)}:${pad(msf.seconds)}:${pad(msf.frames)}`;
}
export class CdTrack {
  constructor(config) {
    this.number = config.number;
    this.type = config.type ?? "data";
    this.startFad = config.startFad ?? 0;
    this.lengthSectors = config.lengthSectors ?? 0;
    this.pregap = config.pregap ?? 0;
    this.control = config.control ?? (this.type === "audio" ? 0x00 : 0x04);
    this.indexes = config.indexes ?? [{ number: 1, fad: this.startFad }];
  }
  get endFad() {
    return this.startFad + this.lengthSectors - 1;
  }
  contains(fad) {
    return fad >= this.startFad && fad <= this.endFad;
  }
  tocEntry() {
    return {
      track: this.number,
      type: this.type,
      startFad: this.startFad,
      endFad: this.endFad,
      msf: formatMsf(this.startFad),
      control: this.control,
    };
  }
  serialize() {
    return { ...this, indexes: this.indexes.map((entry) => ({ ...entry })) };
  }
}
export class CdFilter {
  constructor(index) {
    this.index = index;
    this.fadStart = 0;
    this.fadCount = 0xffffffff;
    this.fileNumber = -1;
    this.channel = -1;
    this.submodeMask = 0;
    this.submodeValue = 0;
    this.codingMask = 0;
    this.codingValue = 0;
    this.mode = 0;
    this.trueConnection = index;
    this.falseConnection = -1;
    this.matchedCount = 0;
    this.rejectedCount = 0;
  }
  matches(sector) {
    const fad = sector.fad;
    if (fad < this.fadStart || fad >= this.fadStart + this.fadCount) {
      this.rejectedCount++;
      return false;
    }
    if (this.fileNumber >= 0 && sector.fileNumber !== this.fileNumber) {
      this.rejectedCount++;
      return false;
    }
    if (this.channel >= 0 && sector.channel !== this.channel) {
      this.rejectedCount++;
      return false;
    }
    if ((sector.submode & this.submodeMask) !== this.submodeValue) {
      this.rejectedCount++;
      return false;
    }
    if ((sector.codingInfo & this.codingMask) !== this.codingValue) {
      this.rejectedCount++;
      return false;
    }
    this.matchedCount++;
    return true;
  }
  serialize() {
    return { ...this };
  }
  deserialize(state) {
    Object.assign(this, state);
  }
}
export class CdBufferPartition {
  constructor(index, capacitySectors = 100) {
    this.index = index;
    this.capacitySectors = capacitySectors;
    this.sectors = [];
  }
  get size() {
    return this.sectors.length;
  }
  get free() {
    return this.capacitySectors - this.sectors.length;
  }
  put(sector) {
    if (this.sectors.length >= this.capacitySectors) return false;
    this.sectors.push(sector);
    return true;
  }
  get(position = 0, count = 1) {
    return this.sectors.slice(position, position + count);
  }
  delete(position = 0, count = 1) {
    const removed = this.sectors.splice(position, count);
    return removed.length;
  }
  clear() {
    const count = this.sectors.length;
    this.sectors = [];
    return count;
  }
  findByFad(fad) {
    return this.sectors.findIndex((sector) => sector.fad === fad);
  }
  totalBytes(sectorLength = CD_SECTOR_SIZE) {
    return this.sectors.length * sectorLength;
  }
}
export class CDBlock {
  constructor(options = {}) {
    this.disc = null;
    this.tracks = [];
    this.status = CD_STATUS.noDisc;
    this.currentFad = 0;
    this.playStartFad = 0;
    this.playEndFad = 0;
    this.repeatCount = 0;
    this.playMode = 0;
    this.sectorLength = CD_SECTOR_SIZE;
    this.filters = [];
    for (let i = 0; i < 24; i++) this.filters.push(new CdFilter(i));
    this.partitions = [];
    for (let i = 0; i < 24; i++) this.partitions.push(new CdBufferPartition(i));
    this.cdDeviceFilter = 0;
    this.lastBufferDestination = 0;
    this.transferBuffer = null;
    this.transferOffset = 0;
    this.commandResults = new Uint16Array(4);
    this.interruptFlags = 0;
    this.interruptMask = 0;
    this.onInterrupt = null;
    this.audioPosition = 0;
    this.audioPlaying = false;
    this.scanDirection = 0;
    this.directoryEntries = [];
    this.currentDirectory = "/";
    this.fileReadState = null;
    this.sectorsRead = 0;
    this.commandCount = 0;
    this.rejectedCommands = 0;
    if (options.disc) this.loadDisc(options.disc, options.tracks);
  }
  loadDisc(image, tracks = null) {
    this.disc = image instanceof Uint8Array ? image : Uint8Array.from(image);
    const sectorSize = this.detectSectorSize();
    const sectorCount = Math.floor(this.disc.length / sectorSize);
    if (tracks && tracks.length) {
      this.tracks = tracks.map((track, i) => new CdTrack({ number: i + 1, ...track }));
    } else {
      this.tracks = [new CdTrack({ number: 1, type: "data", startFad: 0, lengthSectors: sectorCount })];
    }
    this.status = CD_STATUS.pause;
    this.currentFad = this.tracks[0].startFad;
    this.parseIsoDirectory();
    return { sectorCount, sectorSize, tracks: this.tracks.length };
  }
  eject() {
    this.disc = null;
    this.tracks = [];
    this.status = CD_STATUS.noDisc;
    this.audioPlaying = false;
    for (const partition of this.partitions) partition.clear();
  }
  detectSectorSize() {
    if (!this.disc) return CD_SECTOR_SIZE;
    if (this.disc.length % CD_RAW_SECTOR_SIZE === 0 && this.disc.length % CD_SECTOR_SIZE !== 0) {
      return CD_RAW_SECTOR_SIZE;
    }
    if (this.disc.length >= CD_RAW_SECTOR_SIZE) {
      const sync = [0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x00];
      let matches = true;
      for (let i = 0; i < sync.length; i++) if (this.disc[i] !== sync[i]) matches = false;
      if (matches) return CD_RAW_SECTOR_SIZE;
    }
    return CD_SECTOR_SIZE;
  }
  sectorCount() {
    if (!this.disc) return 0;
    return Math.floor(this.disc.length / this.detectSectorSize());
  }
  trackAt(fad) {
    return this.tracks.find((track) => track.contains(fad)) ?? null;
  }
  readRawSector(fad) {
    if (!this.disc) throw new Error("no disc inserted");
    const sectorSize = this.detectSectorSize();
    const offset = fad * sectorSize;
    if (offset < 0 || offset + sectorSize > this.disc.length) {
      throw new RangeError(`sector ${fad} out of range`);
    }
    const raw = this.disc.subarray(offset, offset + sectorSize);
    if (sectorSize === CD_RAW_SECTOR_SIZE) {
      return {
        fad,
        data: Uint8Array.from(raw.subarray(16, 16 + CD_SECTOR_SIZE)),
        raw: Uint8Array.from(raw),
        fileNumber: raw[16 + 0] ?? 0,
        channel: 0,
        submode: raw[18] ?? 0,
        codingInfo: raw[19] ?? 0,
        track: this.trackAt(fad)?.number ?? 0,
      };
    }
    return {
      fad,
      data: Uint8Array.from(raw),
      raw: Uint8Array.from(raw),
      fileNumber: 0,
      channel: 0,
      submode: 0x08,
      codingInfo: 0,
      track: this.trackAt(fad)?.number ?? 0,
    };
  }
  readSector(fad) {
    const sector = this.readRawSector(fad);
    this.sectorsRead++;
    this.currentFad = fad;
    return sector;
  }
  routeSector(sector) {
    let filterIndex = this.cdDeviceFilter;
    const visited = new Set();
    while (filterIndex >= 0 && filterIndex < this.filters.length && !visited.has(filterIndex)) {
      visited.add(filterIndex);
      const filter = this.filters[filterIndex];
      const matched = filter.matches(sector);
      const destination = matched ? filter.trueConnection : filter.falseConnection;
      if (destination < 0) return -1;
      if (matched) {
        const partition = this.partitions[destination];
        if (partition && partition.put(sector)) {
          this.lastBufferDestination = destination;
          return destination;
        }
        return -1;
      }
      filterIndex = destination;
    }
    return -1;
  }
  play(startFad, endFad = null, repeat = 0) {
    if (!this.disc) return CD_STATUS.reject;
    this.playStartFad = startFad;
    this.playEndFad = endFad ?? this.sectorCount() - 1;
    this.currentFad = startFad;
    this.repeatCount = repeat;
    this.status = CD_STATUS.play;
    const track = this.trackAt(startFad);
    this.audioPlaying = track?.type === "audio";
    this.audioPosition = 0;
    return this.status;
  }
  pause() {
    if (this.status === CD_STATUS.play) this.status = CD_STATUS.pause;
    this.audioPlaying = false;
    return this.status;
  }
  seek(fad) {
    if (!this.disc) return CD_STATUS.reject;
    this.currentFad = clamp(fad, 0, Math.max(0, this.sectorCount() - 1));
    this.status = CD_STATUS.pause;
    return this.status;
  }
  scan(direction) {
    this.scanDirection = Math.sign(direction);
    this.status = CD_STATUS.scan;
    return this.status;
  }
  tick(sectors = 1) {
    if (!this.disc) return this.status;
    if (this.status === CD_STATUS.play) {
      for (let i = 0; i < sectors; i++) {
        if (this.currentFad > this.playEndFad) {
          if (this.repeatCount > 0 || this.repeatCount === 0x0f) {
            if (this.repeatCount !== 0x0f) this.repeatCount--;
            this.currentFad = this.playStartFad;
          } else {
            this.status = CD_STATUS.pause;
            this.audioPlaying = false;
            this.raiseInterrupt(0x0002);
            break;
          }
        }
        const track = this.trackAt(this.currentFad);
        if (track && track.type === "data") {
          try {
            const sector = this.readSector(this.currentFad);
            this.routeSector(sector);
          } catch {
            this.status = CD_STATUS.error;
            break;
          }
        }
        this.currentFad++;
      }
    } else if (this.status === CD_STATUS.scan) {
      this.currentFad = clamp(this.currentFad + this.scanDirection * 10 * sectors, 0, this.sectorCount() - 1);
    }
    return this.status;
  }
  raiseInterrupt(flag) {
    this.interruptFlags |= flag;
    if (this.onInterrupt && (this.interruptFlags & ~this.interruptMask)) {
      this.onInterrupt(this.interruptFlags);
    }
  }
  getToc() {
    return this.tracks.map((track) => track.tocEntry());
  }
  getSubcode() {
    const track = this.trackAt(this.currentFad);
    return {
      track: track?.number ?? 0,
      index: 1,
      fad: this.currentFad,
      msf: formatMsf(this.currentFad),
      relativeMsf: formatMsf(Math.max(0, this.currentFad - (track?.startFad ?? 0))),
      control: track?.control ?? 0,
    };
  }
  parseIsoDirectory() {
    this.directoryEntries = [];
    if (!this.disc || this.sectorCount() <= 16) return this.directoryEntries;
    try {
      const primary = this.readRawSector(16).data;
      const type = primary[0];
      const identifier = new TextDecoder().decode(primary.subarray(1, 6));
      if (type !== 1 || identifier !== "CD001") return this.directoryEntries;
      const rootRecord = primary.subarray(156, 190);
      const rootExtent = decodeU32LE(rootRecord, 2);
      const rootSize = decodeU32LE(rootRecord, 10);
      this.directoryEntries = this.readDirectoryRecords(rootExtent, rootSize);
    } catch {
      this.directoryEntries = [];
    }
    return this.directoryEntries;
  }
  readDirectoryRecords(extent, size) {
    const entries = [];
    const sectorTotal = Math.ceil(size / CD_SECTOR_SIZE);
    for (let s = 0; s < sectorTotal; s++) {
      const data = this.readRawSector(extent + s).data;
      let offset = 0;
      while (offset < CD_SECTOR_SIZE) {
        const recordLength = data[offset];
        if (recordLength === 0) break;
        const record = data.subarray(offset, offset + recordLength);
        const fileExtent = decodeU32LE(record, 2);
        const fileSize = decodeU32LE(record, 10);
        const flags = record[25];
        const nameLength = record[32];
        let name = new TextDecoder().decode(record.subarray(33, 33 + nameLength));
        if (nameLength === 1 && record[33] === 0) name = ".";
        else if (nameLength === 1 && record[33] === 1) name = "..";
        else name = name.replace(/;1$/, "");
        entries.push({
          name,
          extent: fileExtent,
          size: fileSize,
          isDirectory: Boolean(flags & 2),
          flags,
        });
        offset += recordLength;
      }
    }
    return entries;
  }
  findFile(name) {
    const wanted = name.toUpperCase();
    return this.directoryEntries.find((entry) => entry.name.toUpperCase() === wanted) ?? null;
  }
  readFile(name) {
    const entry = this.findFile(name);
    if (!entry || entry.isDirectory) return null;
    const sectors = Math.ceil(entry.size / CD_SECTOR_SIZE);
    const out = new Uint8Array(entry.size);
    for (let i = 0; i < sectors; i++) {
      const sector = this.readRawSector(entry.extent + i);
      const count = Math.min(CD_SECTOR_SIZE, entry.size - i * CD_SECTOR_SIZE);
      out.set(sector.data.subarray(0, count), i * CD_SECTOR_SIZE);
    }
    return out;
  }
  getAudioSamples(frames) {
    const out = new Float32Array(frames);
    if (!this.audioPlaying || !this.disc) return out;
    const track = this.trackAt(this.currentFad);
    if (!track || track.type !== "audio") return out;
    const sectorSize = this.detectSectorSize();
    for (let i = 0; i < frames; i++) {
      const byteOffset = this.currentFad * sectorSize + this.audioPosition * 4;
      if (byteOffset + 1 >= this.disc.length) {
        this.audioPlaying = false;
        break;
      }
      const value = (this.disc[byteOffset] | (this.disc[byteOffset + 1] << 8)) << 16 >> 16;
      out[i] = value / 32768;
      this.audioPosition++;
      if (this.audioPosition >= sectorSize / 4) {
        this.audioPosition = 0;
        this.currentFad++;
        if (this.currentFad > this.playEndFad) {
          this.audioPlaying = false;
          this.status = CD_STATUS.pause;
          break;
        }
      }
    }
    return out;
  }
  executeCommand(command, params = [0, 0, 0, 0]) {
    this.commandCount++;
    const [p0, p1, p2, p3] = params;
    const results = [this.status, 0, 0, 0];
    switch (command) {
      case CD_COMMAND.getStatus:
        results[1] = this.currentFad & 0xffff;
        results[2] = (this.currentFad >>> 16) & 0xffff;
        results[3] = this.trackAt(this.currentFad)?.number ?? 0;
        break;
      case CD_COMMAND.getHardwareInfo:
        results[1] = 0x0100;
        results[2] = 0x0002;
        results[3] = this.disc ? 1 : 0;
        break;
      case CD_COMMAND.getToc: {
        const toc = this.getToc();
        const bytes = new Uint8Array(Math.max(4, toc.length * 4));
        toc.forEach((entry, i) => {
          bytes[i * 4] = entry.track;
          bytes[i * 4 + 1] = entry.control;
          bytes[i * 4 + 2] = (entry.startFad >>> 8) & 0xff;
          bytes[i * 4 + 3] = entry.startFad & 0xff;
        });
        this.beginTransfer(bytes);
        results[1] = toc.length;
        break;
      }
      case CD_COMMAND.initialize:
        this.status = this.disc ? CD_STATUS.pause : CD_STATUS.noDisc;
        this.interruptFlags = 0;
        break;
      case CD_COMMAND.openTray:
        this.eject();
        this.status = CD_STATUS.open;
        break;
      case CD_COMMAND.playDisc: {
        const start = ((p0 & 0xffff) << 16) | (p1 & 0xffff);
        const end = p2 || p3 ? ((p2 & 0xffff) << 16) | (p3 & 0xffff) : null;
        results[0] = this.play(start, end);
        break;
      }
      case CD_COMMAND.seekDisc: {
        const fad = ((p0 & 0xffff) << 16) | (p1 & 0xffff);
        results[0] = this.seek(fad);
        break;
      }
      case CD_COMMAND.scanDisc:
        results[0] = this.scan(p0 & 0x8000 ? -1 : 1);
        break;
      case CD_COMMAND.getSubcode: {
        const sub = this.getSubcode();
        results[1] = sub.track;
        results[2] = sub.fad & 0xffff;
        results[3] = (sub.fad >>> 16) & 0xffff;
        break;
      }
      case CD_COMMAND.connectCdDevice:
        this.cdDeviceFilter = p0 & 31;
        break;
      case CD_COMMAND.getCdDeviceConnection:
        results[1] = this.cdDeviceFilter;
        break;
      case CD_COMMAND.getLastBufferDestination:
        results[1] = this.lastBufferDestination;
        break;
      case CD_COMMAND.setFilterRange: {
        const filter = this.filters[p0 & 23];
        filter.fadStart = ((p1 & 0xffff) << 16) | (p2 & 0xffff);
        filter.fadCount = p3 || 0xffffffff;
        break;
      }
      case CD_COMMAND.getFilterRange: {
        const filter = this.filters[p0 & 23];
        results[1] = (filter.fadStart >>> 16) & 0xffff;
        results[2] = filter.fadStart & 0xffff;
        results[3] = filter.fadCount & 0xffff;
        break;
      }
      case CD_COMMAND.setFilterSubheader: {
        const filter = this.filters[p0 & 23];
        filter.fileNumber = (p1 >>> 8) & 0xff;
        filter.channel = p1 & 0xff;
        filter.submodeMask = (p2 >>> 8) & 0xff;
        filter.submodeValue = p2 & 0xff;
        filter.codingMask = (p3 >>> 8) & 0xff;
        filter.codingValue = p3 & 0xff;
        break;
      }
      case CD_COMMAND.setFilterMode:
        this.filters[p0 & 23].mode = p1 & 0xff;
        break;
      case CD_COMMAND.setFilterConnection: {
        const filter = this.filters[p0 & 23];
        filter.trueConnection = p1 & 31;
        filter.falseConnection = (p1 >>> 8) & 0xff;
        if (filter.falseConnection === 0xff) filter.falseConnection = -1;
        break;
      }
      case CD_COMMAND.resetSelector: {
        const which = p0 & 0xff;
        if (which === 0xff) {
          for (const partition of this.partitions) partition.clear();
        } else if (this.partitions[which]) {
          this.partitions[which].clear();
        }
        break;
      }
      case CD_COMMAND.getBufferSize: {
        let used = 0;
        let free = 0;
        for (const partition of this.partitions) {
          used += partition.size;
          free += partition.free;
        }
        results[1] = free;
        results[2] = used;
        results[3] = this.partitions.length;
        break;
      }
      case CD_COMMAND.getSectorNumber:
        results[1] = this.partitions[p0 & 23]?.size ?? 0;
        break;
      case CD_COMMAND.getSectorInfo: {
        const partition = this.partitions[p0 & 23];
        const sector = partition?.sectors[p1] ?? null;
        results[1] = sector ? sector.fad & 0xffff : 0xffff;
        results[2] = sector ? (sector.fad >>> 16) & 0xffff : 0xffff;
        results[3] = sector?.track ?? 0;
        break;
      }
      case CD_COMMAND.setSectorLength:
        this.sectorLength = [2048, 2336, 2340, 2352][p0 & 3] ?? 2048;
        results[1] = this.sectorLength;
        break;
      case CD_COMMAND.getSectorData: {
        const partition = this.partitions[p0 & 23];
        const position = p1 & 0xffff;
        const count = Math.max(1, p2 & 0xffff);
        const sectors = partition ? partition.get(position, count) : [];
        const bytes = new Uint8Array(sectors.length * this.sectorLength);
        sectors.forEach((sector, i) => {
          const source = this.sectorLength > CD_SECTOR_SIZE ? sector.raw : sector.data;
          bytes.set(source.subarray(0, this.sectorLength), i * this.sectorLength);
        });
        this.beginTransfer(bytes);
        results[1] = bytes.length & 0xffff;
        results[2] = (bytes.length >>> 16) & 0xffff;
        break;
      }
      case CD_COMMAND.deleteSectorData: {
        const partition = this.partitions[p0 & 23];
        results[1] = partition ? partition.delete(p1, Math.max(1, p2)) : 0;
        break;
      }
      case CD_COMMAND.copySectorData:
      case CD_COMMAND.moveSectorData: {
        const source = this.partitions[p0 & 23];
        const destination = this.partitions[p1 & 23];
        const count = Math.max(1, p2 & 0xffff);
        let moved = 0;
        if (source && destination) {
          const sectors = source.get(0, count);
          for (const sector of sectors) if (destination.put(sector)) moved++;
          if (command === CD_COMMAND.moveSectorData) source.delete(0, moved);
        }
        results[1] = moved;
        break;
      }
      case CD_COMMAND.readDirectory:
        this.parseIsoDirectory();
        results[1] = this.directoryEntries.length;
        break;
      case CD_COMMAND.getFileInfo: {
        const entry = this.directoryEntries[p0];
        if (!entry) {
          results[0] = CD_STATUS.reject;
          this.rejectedCommands++;
        } else {
          results[1] = entry.extent & 0xffff;
          results[2] = entry.size & 0xffff;
          results[3] = (entry.size >>> 16) & 0xffff;
        }
        break;
      }
      case CD_COMMAND.readFile: {
        const entry = this.directoryEntries[p0];
        if (!entry) {
          results[0] = CD_STATUS.reject;
          this.rejectedCommands++;
        } else {
          const data = this.readFile(entry.name);
          this.beginTransfer(data ?? new Uint8Array(0));
          results[1] = entry.size & 0xffff;
          results[2] = (entry.size >>> 16) & 0xffff;
        }
        break;
      }
      case CD_COMMAND.endDataTransfer:
        this.transferBuffer = null;
        this.transferOffset = 0;
        break;
      default:
        results[0] = CD_STATUS.reject;
        this.rejectedCommands++;
        break;
    }
    this.commandResults.set(results.map((value) => value & 0xffff));
    return { status: results[0], results: [...this.commandResults] };
  }
  beginTransfer(bytes) {
    this.transferBuffer = bytes;
    this.transferOffset = 0;
    return bytes.length;
  }
  readTransferWord() {
    if (!this.transferBuffer || this.transferOffset >= this.transferBuffer.length) return 0;
    const value = decodeU16LE(this.transferBuffer, this.transferOffset);
    this.transferOffset += 2;
    return value;
  }
  readTransferBytes(count) {
    if (!this.transferBuffer) return new Uint8Array(0);
    const slice = this.transferBuffer.subarray(this.transferOffset, this.transferOffset + count);
    this.transferOffset += slice.length;
    return Uint8Array.from(slice);
  }
  readRegister(offset) {
    const index = (offset >>> 1) & 15;
    if (index === 0) return this.interruptFlags;
    if (index === 1) return this.interruptMask;
    if (index >= 2 && index <= 5) return this.commandResults[index - 2];
    if (index === 6) return this.readTransferWord();
    if (index === 7) return this.status;
    return 0;
  }
  writeRegister(offset, value) {
    const index = (offset >>> 1) & 15;
    if (index === 0) this.interruptFlags &= ~value;
    else if (index === 1) this.interruptMask = value & 0xffff;
    else if (index === 2) this.pendingCommand = value & 0xff;
    else if (index >= 3 && index <= 6) {
      if (!this.pendingParams) this.pendingParams = [0, 0, 0, 0];
      this.pendingParams[index - 3] = value & 0xffff;
    } else if (index === 7 && value & 1) {
      this.executeCommand(this.pendingCommand ?? 0, this.pendingParams ?? [0, 0, 0, 0]);
    }
  }
  serialize() {
    return {
      status: this.status,
      currentFad: this.currentFad,
      playStartFad: this.playStartFad,
      playEndFad: this.playEndFad,
      repeatCount: this.repeatCount,
      sectorLength: this.sectorLength,
      cdDeviceFilter: this.cdDeviceFilter,
      lastBufferDestination: this.lastBufferDestination,
      interruptFlags: this.interruptFlags,
      interruptMask: this.interruptMask,
      audioPosition: this.audioPosition,
      audioPlaying: this.audioPlaying,
      sectorsRead: this.sectorsRead,
      commandCount: this.commandCount,
      tracks: this.tracks.map((track) => track.serialize()),
      filters: this.filters.map((filter) => filter.serialize()),
      partitions: this.partitions.map((partition) => partition.sectors.map((sector) => sector.fad)),
      hasDisc: Boolean(this.disc),
      discLength: this.disc?.length ?? 0,
    };
  }
  deserialize(state, discImage = null) {
    if (discImage) this.loadDisc(discImage, state.tracks);
    this.status = state.status;
    this.currentFad = state.currentFad;
    this.playStartFad = state.playStartFad;
    this.playEndFad = state.playEndFad;
    this.repeatCount = state.repeatCount;
    this.sectorLength = state.sectorLength;
    this.cdDeviceFilter = state.cdDeviceFilter;
    this.lastBufferDestination = state.lastBufferDestination;
    this.interruptFlags = state.interruptFlags;
    this.interruptMask = state.interruptMask;
    this.audioPosition = state.audioPosition;
    this.audioPlaying = state.audioPlaying;
    this.sectorsRead = state.sectorsRead;
    this.commandCount = state.commandCount;
    state.filters.forEach((filterState, i) => this.filters[i].deserialize(filterState));
    if (this.disc) {
      state.partitions.forEach((fads, i) => {
        this.partitions[i].clear();
        for (const fad of fads) {
          try {
            this.partitions[i].put(this.readRawSector(fad));
          } catch {
            break;
          }
        }
      });
    }
  }
}
export function buildIsoImage(files) {
  const entries = Object.entries(files);
  const dataStartSector = 20;
  let nextSector = dataStartSector;
  const fileInfos = entries.map(([name, content]) => {
    const bytes = content instanceof Uint8Array ? content : new TextEncoder().encode(String(content));
    const sectors = Math.max(1, Math.ceil(bytes.length / CD_SECTOR_SIZE));
    const info = { name: name.toUpperCase(), bytes, extent: nextSector, size: bytes.length, sectors };
    nextSector += sectors;
    return info;
  });
  const totalSectors = nextSector;
  const image = new Uint8Array(totalSectors * CD_SECTOR_SIZE);
  const writeSector = (sector, data) => {
    image.set(data.subarray(0, CD_SECTOR_SIZE), sector * CD_SECTOR_SIZE);
  };
  const primary = new Uint8Array(CD_SECTOR_SIZE);
  primary[0] = 1;
  primary.set(new TextEncoder().encode("CD001"), 1);
  primary[6] = 1;
  primary.set(new TextEncoder().encode("SATURN-LITE".padEnd(32, " ")), 40);
  primary.set(new TextEncoder().encode("TEMPLEOS-PAW".padEnd(32, " ")), 40 + 32);
  const root = new Uint8Array(34);
  root[0] = 34;
  const writeBoth32 = (buffer, offset, value) => {
    buffer[offset] = value & 0xff;
    buffer[offset + 1] = (value >>> 8) & 0xff;
    buffer[offset + 2] = (value >>> 16) & 0xff;
    buffer[offset + 3] = (value >>> 24) & 0xff;
    buffer[offset + 4] = (value >>> 24) & 0xff;
    buffer[offset + 5] = (value >>> 16) & 0xff;
    buffer[offset + 6] = (value >>> 8) & 0xff;
    buffer[offset + 7] = value & 0xff;
  };
  writeBoth32(root, 2, 19);
  writeBoth32(root, 10, CD_SECTOR_SIZE);
  root[25] = 2;
  root[32] = 1;
  root[33] = 0;
  primary.set(root, 156);
  writeSector(16, primary);
  const directory = new Uint8Array(CD_SECTOR_SIZE);
  let offset = 0;
  const addRecord = (name, extent, size, isDirectory) => {
    const nameBytes = name === "." ? new Uint8Array([0]) : name === ".." ? new Uint8Array([1]) : new TextEncoder().encode(`${name};1`);
    const recordLength = 33 + nameBytes.length + (nameBytes.length % 2 === 0 ? 1 : 0);
    const record = new Uint8Array(recordLength);
    record[0] = recordLength;
    writeBoth32(record, 2, extent);
    writeBoth32(record, 10, size);
    record[25] = isDirectory ? 2 : 0;
    record[28] = 1;
    record[32] = nameBytes.length;
    record.set(nameBytes, 33);
    directory.set(record, offset);
    offset += recordLength;
  };
  addRecord(".", 19, CD_SECTOR_SIZE, true);
  addRecord("..", 19, CD_SECTOR_SIZE, true);
  for (const info of fileInfos) addRecord(info.name, info.extent, info.size, false);
  writeSector(19, directory);
  for (const info of fileInfos) {
    image.set(info.bytes, info.extent * CD_SECTOR_SIZE);
  }
  return image;
}
