export const MIRRORING = Object.freeze({
  HORIZONTAL: "horizontal",
  VERTICAL: "vertical",
  SINGLE_LOW: "single-low",
  SINGLE_HIGH: "single-high",
  FOUR_SCREEN: "four-screen",
});

export class INesError extends Error {
  constructor(message) {
    super(message);
    this.name = "INesError";
  }
}

function toBytes(input) {
  if (input instanceof Uint8Array) {
    return input;
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (Array.isArray(input)) {
    return Uint8Array.from(input);
  }
  throw new INesError("ROM input must be a Uint8Array, ArrayBuffer or byte array");
}

export function parseINES(input) {
  const bytes = toBytes(input);
  if (bytes.length < 16) {
    throw new INesError(`iNES header truncated: ${bytes.length} byte(s)`);
  }
  if (bytes[0] !== 0x4e || bytes[1] !== 0x45 || bytes[2] !== 0x53 || bytes[3] !== 0x1a) {
    throw new INesError("missing iNES magic NES\\x1a");
  }
  const prgBanks16k = bytes[4];
  const chrBanks8k = bytes[5];
  const flags6 = bytes[6];
  const flags7 = bytes[7];
  const isNes2 = (flags7 & 0x0c) === 0x08;
  let mapper = (flags6 >> 4) | (flags7 & 0xf0);
  let submapper = 0;
  let prgSize = prgBanks16k * 0x4000;
  let chrSize = chrBanks8k * 0x2000;
  if (isNes2) {
    mapper |= (bytes[8] & 0x0f) << 8;
    submapper = bytes[8] >> 4;
    const prgMsb = bytes[9] & 0x0f;
    const chrMsb = bytes[9] >> 4;
    if (prgMsb !== 0x0f) {
      prgSize = ((prgMsb << 8) | prgBanks16k) * 0x4000;
    } else {
      const exponent = prgBanks16k >> 2;
      const multiplier = (prgBanks16k & 0x03) * 2 + 1;
      prgSize = 2 ** exponent * multiplier;
    }
    if (chrMsb !== 0x0f) {
      chrSize = ((chrMsb << 8) | chrBanks8k) * 0x2000;
    } else {
      const exponent = chrBanks8k >> 2;
      const multiplier = (chrBanks8k & 0x03) * 2 + 1;
      chrSize = 2 ** exponent * multiplier;
    }
  }
  const hasTrainer = (flags6 & 0x04) !== 0;
  const battery = (flags6 & 0x02) !== 0;
  const fourScreen = (flags6 & 0x08) !== 0;
  const vertical = (flags6 & 0x01) !== 0;
  let mirroring = MIRRORING.HORIZONTAL;
  if (fourScreen) {
    mirroring = MIRRORING.FOUR_SCREEN;
  } else if (vertical) {
    mirroring = MIRRORING.VERTICAL;
  }
  const prgRamSize = isNes2 ? 64 << (bytes[10] & 0x0f) : Math.max(1, bytes[8]) * 0x2000;
  const chrRamSize = isNes2 ? 64 << (bytes[11] & 0x0f) : (chrSize === 0 ? 0x2000 : 0);
  const tvSystem = isNes2 ? bytes[12] & 0x03 : bytes[9] & 0x01;
  let offset = 16;
  let trainer = null;
  if (hasTrainer) {
    if (bytes.length < offset + 512) {
      throw new INesError("trainer present in header but ROM is truncated");
    }
    trainer = bytes.slice(offset, offset + 512);
    offset += 512;
  }
  if (prgSize === 0) {
    throw new INesError("ROM declares zero PRG ROM");
  }
  if (bytes.length < offset + prgSize) {
    throw new INesError(
      `PRG ROM truncated: need ${prgSize} bytes at ${offset}, file has ${bytes.length}`,
    );
  }
  const prgRom = bytes.slice(offset, offset + prgSize);
  offset += prgSize;
  if (bytes.length < offset + chrSize) {
    throw new INesError(
      `CHR ROM truncated: need ${chrSize} bytes at ${offset}, file has ${bytes.length}`,
    );
  }
  const chrRom = bytes.slice(offset, offset + chrSize);
  offset += chrSize;
  const trailing = bytes.slice(offset);
  return {
    prgRom,
    chrRom,
    trainer,
    mapper,
    submapper,
    mirroring,
    battery,
    fourScreen,
    hasTrainer,
    isNes2,
    prgSize,
    chrSize,
    prgBanks16k: Math.ceil(prgSize / 0x4000),
    chrBanks8k: Math.ceil(chrSize / 0x2000),
    prgRamSize,
    chrRamSize,
    tvSystem,
    flags6,
    flags7,
    trailingBytes: trailing.length,
  };
}

export function buildINES(options = {}) {
  const prgRom = toBytes(options.prgRom ?? new Uint8Array(0x4000));
  const chrRom = toBytes(options.chrRom ?? new Uint8Array(0));
  if (prgRom.length === 0 || prgRom.length % 0x4000 !== 0) {
    throw new INesError("PRG ROM length must be a non-zero multiple of 16 KiB");
  }
  if (chrRom.length % 0x2000 !== 0) {
    throw new INesError("CHR ROM length must be a multiple of 8 KiB");
  }
  const mapper = options.mapper ?? 0;
  if (!Number.isInteger(mapper) || mapper < 0 || mapper > 255) {
    throw new INesError("buildINES supports classic iNES mapper numbers 0..255");
  }
  const header = new Uint8Array(16);
  header[0] = 0x4e;
  header[1] = 0x45;
  header[2] = 0x53;
  header[3] = 0x1a;
  header[4] = prgRom.length / 0x4000;
  header[5] = chrRom.length / 0x2000;
  let flags6 = (mapper & 0x0f) << 4;
  if (options.mirroring === MIRRORING.VERTICAL) {
    flags6 |= 0x01;
  }
  if (options.battery) {
    flags6 |= 0x02;
  }
  if (options.trainer) {
    flags6 |= 0x04;
  }
  if (options.mirroring === MIRRORING.FOUR_SCREEN) {
    flags6 |= 0x08;
  }
  header[6] = flags6;
  header[7] = mapper & 0xf0;
  header[8] = options.prgRamBanks ?? 1;
  const trainer = options.trainer ? toBytes(options.trainer) : new Uint8Array(0);
  if (trainer.length !== 0 && trainer.length !== 512) {
    throw new INesError("trainer must be exactly 512 bytes");
  }
  const out = new Uint8Array(16 + trainer.length + prgRom.length + chrRom.length);
  out.set(header, 0);
  out.set(trainer, 16);
  out.set(prgRom, 16 + trainer.length);
  out.set(chrRom, 16 + trainer.length + prgRom.length);
  return out;
}

export function describeROM(rom) {
  const parts = [];
  parts.push(`mapper ${rom.mapper}`);
  if (rom.submapper) {
    parts.push(`submapper ${rom.submapper}`);
  }
  parts.push(`PRG ${rom.prgSize} bytes`);
  parts.push(`CHR ${rom.chrSize} bytes${rom.chrSize === 0 ? " (CHR RAM)" : ""}`);
  parts.push(`${rom.mirroring} mirroring`);
  if (rom.battery) {
    parts.push("battery-backed RAM");
  }
  parts.push(rom.isNes2 ? "NES 2.0 header" : "iNES header");
  return parts.join(", ");
}
