import { MIRRORING } from "./ines.mjs";

export class UnsupportedMapperError extends Error {
  constructor(mapper) {
    super(`unsupported mapper ${mapper} (implemented: 0 NROM, 1 MMC1, 2 UxROM)`);
    this.name = "UnsupportedMapperError";
    this.mapper = mapper;
  }
}

function bankOffset(bank, bankSize, romLength) {
  const banks = Math.max(1, Math.floor(romLength / bankSize));
  const wrapped = ((bank % banks) + banks) % banks;
  return wrapped * bankSize;
}

class BaseMapper {
  constructor(rom) {
    this.rom = rom;
    this.prgRom = rom.prgRom;
    this.chrRom = rom.chrRom;
    this.chrRam = rom.chrRom.length === 0 ? new Uint8Array(0x2000) : null;
    this.prgRam = new Uint8Array(0x2000);
    this.baseMirroring = rom.mirroring;
  }

  reset() {}

  mirroring() {
    return this.baseMirroring;
  }

  irqAsserted() {
    return false;
  }

  cpuRead(_address) {
    return 0;
  }

  cpuWrite(_address, _value) {}

  ppuRead(address) {
    const addr = address & 0x1fff;
    if (this.chrRam) {
      return this.chrRam[addr];
    }
    return this.chrRom[addr % this.chrRom.length];
  }

  ppuWrite(address, value) {
    if (this.chrRam) {
      this.chrRam[address & 0x1fff] = value & 0xff;
    }
  }

  readPrgRam(address) {
    if (address >= 0x6000 && address < 0x8000) {
      return this.prgRam[address - 0x6000];
    }
    return null;
  }

  writePrgRam(address, value) {
    if (address >= 0x6000 && address < 0x8000) {
      this.prgRam[address - 0x6000] = value & 0xff;
      return true;
    }
    return false;
  }

  serializeCommon() {
    return {
      prgRam: Array.from(this.prgRam),
      chrRam: this.chrRam ? Array.from(this.chrRam) : null,
    };
  }

  restoreCommon(state) {
    if (state.prgRam) {
      this.prgRam.set(state.prgRam);
    }
    if (state.chrRam && this.chrRam) {
      this.chrRam.set(state.chrRam);
    }
  }
}

export class NROMMapper extends BaseMapper {
  constructor(rom) {
    super(rom);
    this.mapperId = 0;
  }

  cpuRead(address) {
    const ram = this.readPrgRam(address);
    if (ram !== null) {
      return ram;
    }
    if (address >= 0x8000) {
      const offset = address - 0x8000;
      return this.prgRom[offset % this.prgRom.length];
    }
    return 0;
  }

  cpuWrite(address, value) {
    this.writePrgRam(address, value);
  }

  serialize() {
    return { mapper: 0, ...this.serializeCommon() };
  }

  restore(state) {
    this.restoreCommon(state);
  }
}

export class UxROMMapper extends BaseMapper {
  constructor(rom) {
    super(rom);
    this.mapperId = 2;
    this.bank = 0;
    this.bankCount = Math.max(1, Math.floor(this.prgRom.length / 0x4000));
  }

  reset() {
    this.bank = 0;
  }

  cpuRead(address) {
    const ram = this.readPrgRam(address);
    if (ram !== null) {
      return ram;
    }
    if (address >= 0x8000 && address < 0xc000) {
      const offset = bankOffset(this.bank, 0x4000, this.prgRom.length);
      return this.prgRom[offset + (address - 0x8000)];
    }
    if (address >= 0xc000) {
      const offset = bankOffset(this.bankCount - 1, 0x4000, this.prgRom.length);
      return this.prgRom[offset + (address - 0xc000)];
    }
    return 0;
  }

  cpuWrite(address, value) {
    if (this.writePrgRam(address, value)) {
      return;
    }
    if (address >= 0x8000) {
      this.bank = value & 0x0f;
    }
  }

  serialize() {
    return { mapper: 2, bank: this.bank, ...this.serializeCommon() };
  }

  restore(state) {
    this.bank = state.bank & 0x0f;
    this.restoreCommon(state);
  }
}

export class MMC1Mapper extends BaseMapper {
  constructor(rom) {
    super(rom);
    this.mapperId = 1;
    this.shiftRegister = 0x10;
    this.control = 0x0c;
    this.chrBank0 = 0;
    this.chrBank1 = 0;
    this.prgBank = 0;
  }

  reset() {
    this.shiftRegister = 0x10;
    this.control = 0x0c;
    this.chrBank0 = 0;
    this.chrBank1 = 0;
    this.prgBank = 0;
  }

  mirroring() {
    switch (this.control & 0x03) {
      case 0:
        return MIRRORING.SINGLE_LOW;
      case 1:
        return MIRRORING.SINGLE_HIGH;
      case 2:
        return MIRRORING.VERTICAL;
      default:
        return MIRRORING.HORIZONTAL;
    }
  }

  prgMode() {
    return (this.control >> 2) & 0x03;
  }

  chrMode8k() {
    return ((this.control >> 4) & 0x01) === 0;
  }

  cpuRead(address) {
    const ram = this.readPrgRam(address);
    if (ram !== null) {
      return ram;
    }
    if (address < 0x8000) {
      return 0;
    }
    const bankCount = Math.max(1, Math.floor(this.prgRom.length / 0x4000));
    const mode = this.prgMode();
    let bank;
    let within;
    if (mode === 0 || mode === 1) {
      bank = (this.prgBank & 0x0e) + (address >= 0xc000 ? 1 : 0);
      within = address & 0x3fff;
    } else if (mode === 2) {
      bank = address >= 0xc000 ? this.prgBank & 0x0f : 0;
      within = address & 0x3fff;
    } else {
      bank = address >= 0xc000 ? bankCount - 1 : this.prgBank & 0x0f;
      within = address & 0x3fff;
    }
    const offset = bankOffset(bank, 0x4000, this.prgRom.length);
    return this.prgRom[offset + within];
  }

  cpuWrite(address, value) {
    if (this.writePrgRam(address, value)) {
      return;
    }
    if (address < 0x8000) {
      return;
    }
    if (value & 0x80) {
      this.shiftRegister = 0x10;
      this.control |= 0x0c;
      return;
    }
    const complete = (this.shiftRegister & 0x01) !== 0;
    this.shiftRegister = (this.shiftRegister >> 1) | ((value & 0x01) << 4);
    if (!complete) {
      return;
    }
    const registerValue = this.shiftRegister & 0x1f;
    this.shiftRegister = 0x10;
    const region = (address >> 13) & 0x03;
    if (region === 0) {
      this.control = registerValue;
    } else if (region === 1) {
      this.chrBank0 = registerValue;
    } else if (region === 2) {
      this.chrBank1 = registerValue;
    } else {
      this.prgBank = registerValue;
    }
  }

  writeRegister(address, value) {
    for (let i = 0; i < 5; i += 1) {
      this.cpuWrite(address, (value >> i) & 0x01);
    }
  }

  ppuRead(address) {
    const addr = address & 0x1fff;
    if (this.chrRam) {
      if (this.chrMode8k()) {
        return this.chrRam[addr];
      }
      const bank = addr < 0x1000 ? this.chrBank0 : this.chrBank1;
      const offset = bankOffset(bank, 0x1000, this.chrRam.length);
      return this.chrRam[offset + (addr & 0x0fff)];
    }
    if (this.chrMode8k()) {
      const offset = bankOffset(this.chrBank0 >> 1, 0x2000, this.chrRom.length);
      return this.chrRom[offset + addr];
    }
    const bank = addr < 0x1000 ? this.chrBank0 : this.chrBank1;
    const offset = bankOffset(bank, 0x1000, this.chrRom.length);
    return this.chrRom[offset + (addr & 0x0fff)];
  }

  ppuWrite(address, value) {
    if (!this.chrRam) {
      return;
    }
    const addr = address & 0x1fff;
    if (this.chrMode8k()) {
      this.chrRam[addr] = value & 0xff;
      return;
    }
    const bank = addr < 0x1000 ? this.chrBank0 : this.chrBank1;
    const offset = bankOffset(bank, 0x1000, this.chrRam.length);
    this.chrRam[offset + (addr & 0x0fff)] = value & 0xff;
  }

  serialize() {
    return {
      mapper: 1,
      shiftRegister: this.shiftRegister,
      control: this.control,
      chrBank0: this.chrBank0,
      chrBank1: this.chrBank1,
      prgBank: this.prgBank,
      ...this.serializeCommon(),
    };
  }

  restore(state) {
    this.shiftRegister = state.shiftRegister & 0x1f;
    this.control = state.control & 0x1f;
    this.chrBank0 = state.chrBank0 & 0x1f;
    this.chrBank1 = state.chrBank1 & 0x1f;
    this.prgBank = state.prgBank & 0x1f;
    this.restoreCommon(state);
  }
}

export function createMapper(rom) {
  switch (rom.mapper) {
    case 0:
      return new NROMMapper(rom);
    case 1:
      return new MMC1Mapper(rom);
    case 2:
      return new UxROMMapper(rom);
    default:
      throw new UnsupportedMapperError(rom.mapper);
  }
}

export const SUPPORTED_MAPPERS = Object.freeze([0, 1, 2]);
