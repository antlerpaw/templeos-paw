export class Bios {
  constructor(machine) {
    this.machine = machine;
    this.equipmentWord = 0x0021;
    this.memorySizeKb = 640;
    this.lastDiskStatus = 0;
    this.videoPage = 0;
  }
  handleInterrupt(number, cpu) {
    switch (number) {
      case 0x10: return this.video(cpu);
      case 0x11: cpu.regs.ax = this.equipmentWord; return true;
      case 0x12: cpu.regs.ax = this.memorySizeKb; return true;
      case 0x13: return this.disk(cpu);
      case 0x15: return this.systemServices(cpu);
      case 0x16: return this.keyboard(cpu);
      case 0x18: cpu.halted = true; return true;
      case 0x19: cpu.halted = true; return true;
      case 0x1a: return this.timer(cpu);
      case 0x1c: return true;
      default: return false;
    }
  }
  video(cpu) {
    const regs = cpu.regs;
    const screen = this.machine.screen;
    const ah = regs.ah;
    if (ah === 0x00) {
      screen.setMode(regs.al);
      this.videoPage = 0;
      return true;
    }
    if (ah === 0x01) {
      screen.cursorShape = { start: regs.ch, end: regs.cl };
      return true;
    }
    if (ah === 0x02) {
      if (regs.bh === this.videoPage) {
        screen.setCursor(regs.dh, regs.dl);
      }
      return true;
    }
    if (ah === 0x03) {
      regs.dh = screen.cursorRow;
      regs.dl = screen.cursorColumn;
      const shape = screen.cursorShape ?? { start: 6, end: 7 };
      regs.ch = shape.start;
      regs.cl = shape.end;
      return true;
    }
    if (ah === 0x05) {
      this.videoPage = regs.al & 7;
      screen.activePage = this.videoPage;
      return true;
    }
    if (ah === 0x06) {
      screen.scrollUp(regs.al, regs.bh, regs.ch, regs.cl, regs.dh, regs.dl);
      return true;
    }
    if (ah === 0x07) {
      screen.scrollDown(regs.al, regs.bh, regs.ch, regs.cl, regs.dh, regs.dl);
      return true;
    }
    if (ah === 0x08) {
      const cell = screen.readCell(screen.cursorRow, screen.cursorColumn);
      regs.al = cell.charCode;
      regs.ah = cell.attribute;
      return true;
    }
    if (ah === 0x09) {
      screen.writeCharRepeated(regs.al, regs.bl, regs.cx, true);
      return true;
    }
    if (ah === 0x0a) {
      screen.writeCharRepeated(regs.al, regs.bl, regs.cx, false);
      return true;
    }
    if (ah === 0x0e) {
      const attribute = regs.bl === 0 ? 0x07 : regs.bl;
      screen.teletype(regs.al, attribute);
      return true;
    }
    if (ah === 0x0f) {
      regs.al = screen.mode;
      regs.ah = screen.columns;
      regs.bh = this.videoPage;
      return true;
    }
    if (ah === 0x13) {
      this.writeString(cpu);
      return true;
    }
    if (ah === 0x1a) {
      regs.al = 0x1a;
      regs.bl = 0x08;
      regs.bh = 0x00;
      return true;
    }
    return true;
  }
  writeString(cpu) {
    const regs = cpu.regs;
    const screen = this.machine.screen;
    const mode = regs.al & 3;
    const updateCursor = (mode & 1) !== 0;
    const withAttributes = (mode & 2) !== 0;
    const savedRow = screen.cursorRow;
    const savedColumn = screen.cursorColumn;
    screen.setCursor(regs.dh, regs.dl);
    let offset = regs.bp;
    for (let index = 0; index < regs.cx; index += 1) {
      const charCode = cpu.memory.read8(regs.es, offset);
      offset = (offset + 1) & 0xffff;
      let attribute = regs.bl;
      if (withAttributes) {
        attribute = cpu.memory.read8(regs.es, offset);
        offset = (offset + 1) & 0xffff;
      }
      if (charCode === 0x0d || charCode === 0x0a || charCode === 0x08 || charCode === 0x07) {
        screen.teletype(charCode, attribute);
      } else {
        screen.writeCell(screen.cursorRow, screen.cursorColumn, charCode, attribute);
        screen.advanceCursor();
      }
    }
    if (!updateCursor) {
      screen.setCursor(savedRow, savedColumn);
    }
  }
  keyboard(cpu) {
    const regs = cpu.regs;
    const keyboard = this.machine.keyboard;
    if (regs.ah === 0x00 || regs.ah === 0x10) {
      const key = keyboard.read();
      if (key === null) {
        regs.ax = 0;
        cpu.halted = true;
        cpu.waitingForKey = true;
        regs.ip = (regs.ip - 2) & 0xffff;
      } else {
        regs.al = key.ascii;
        regs.ah = key.scanCode;
      }
      return true;
    }
    if (regs.ah === 0x01 || regs.ah === 0x11) {
      const key = keyboard.peek();
      if (key === null) {
        cpu.flags.zf = true;
      } else {
        cpu.flags.zf = false;
        regs.al = key.ascii;
        regs.ah = key.scanCode;
      }
      return true;
    }
    if (regs.ah === 0x02 || regs.ah === 0x12) {
      regs.al = keyboard.shiftStatus & 0xff;
      if (regs.ah === 0x12) {
        regs.ah = (keyboard.shiftStatus >> 8) & 0xff;
      }
      return true;
    }
    if (regs.ah === 0x03) {
      keyboard.repeatRate = { delay: regs.bh, rate: regs.bl };
      return true;
    }
    if (regs.ah === 0x05) {
      keyboard.pushKey(regs.cl, regs.ch);
      regs.al = 0;
      return true;
    }
    return true;
  }
  timer(cpu) {
    const regs = cpu.regs;
    const timer = this.machine.timer;
    if (regs.ah === 0x00) {
      const ticks = timer.ticks >>> 0;
      regs.cx = (ticks >>> 16) & 0xffff;
      regs.dx = ticks & 0xffff;
      regs.al = timer.readAndClearMidnight() ? 1 : 0;
      return true;
    }
    if (regs.ah === 0x01) {
      timer.setTicks(((regs.cx << 16) >>> 0) + regs.dx);
      return true;
    }
    if (regs.ah === 0x02) {
      const time = timer.timeOfDay();
      regs.ch = this.toBcd(time.hours);
      regs.cl = this.toBcd(time.minutes);
      regs.dh = this.toBcd(time.seconds);
      regs.dl = 0;
      cpu.flags.cf = false;
      return true;
    }
    if (regs.ah === 0x04) {
      regs.ch = 0x20;
      regs.cl = 0x26;
      regs.dh = 0x12;
      regs.dl = 0x26;
      cpu.flags.cf = false;
      return true;
    }
    return true;
  }
  toBcd(value) {
    return ((Math.floor(value / 10) % 10) << 4) | (value % 10);
  }
  disk(cpu) {
    const regs = cpu.regs;
    const disk = this.machine.disk;
    if (!disk) {
      cpu.flags.cf = true;
      regs.ah = 0x01;
      return true;
    }
    if (regs.ah === 0x00) {
      this.lastDiskStatus = 0;
      cpu.flags.cf = false;
      regs.ah = 0;
      return true;
    }
    if (regs.ah === 0x01) {
      regs.ah = this.lastDiskStatus;
      cpu.flags.cf = this.lastDiskStatus !== 0;
      return true;
    }
    if (regs.ah === 0x02 || regs.ah === 0x03 || regs.ah === 0x04) {
      const count = regs.al;
      const cylinder = regs.ch | ((regs.cl & 0xc0) << 2);
      const sector = regs.cl & 0x3f;
      const head = regs.dh;
      if (regs.ah === 0x02) {
        const bytes = disk.readSectors(cylinder, head, sector, count);
        if (bytes === null) {
          return this.diskError(cpu, disk.lastStatus || 0x04);
        }
        cpu.memory.load(regs.es, regs.bx, bytes);
        regs.al = count;
        regs.ah = 0;
        cpu.flags.cf = false;
        this.lastDiskStatus = 0;
        return true;
      }
      if (regs.ah === 0x03) {
        const bytes = cpu.memory.slice(regs.es, regs.bx, count * 512);
        const ok = disk.writeSectors(cylinder, head, sector, bytes);
        if (!ok) {
          return this.diskError(cpu, disk.lastStatus || 0x04);
        }
        regs.al = count;
        regs.ah = 0;
        cpu.flags.cf = false;
        this.lastDiskStatus = 0;
        return true;
      }
      const bytes = disk.readSectors(cylinder, head, sector, count);
      if (bytes === null) {
        return this.diskError(cpu, disk.lastStatus || 0x04);
      }
      regs.al = count;
      regs.ah = 0;
      cpu.flags.cf = false;
      return true;
    }
    if (regs.ah === 0x05) {
      cpu.flags.cf = false;
      regs.ah = 0;
      return true;
    }
    if (regs.ah === 0x08) {
      const params = disk.parameters();
      const maxCylinder = Math.max(0, params.cylinders - 1);
      regs.ch = maxCylinder & 0xff;
      regs.cl = (params.sectorsPerTrack & 0x3f) | ((maxCylinder >> 2) & 0xc0);
      regs.dh = Math.max(0, params.heads - 1);
      regs.dl = 1;
      regs.bl = params.driveNumber >= 0x80 ? 0 : 4;
      cpu.flags.cf = false;
      regs.ah = 0;
      return true;
    }
    if (regs.ah === 0x15) {
      regs.ah = disk.driveNumber >= 0x80 ? 3 : 1;
      cpu.flags.cf = false;
      return true;
    }
    if (regs.ah === 0x42) {
      return this.diskExtended(cpu, true);
    }
    if (regs.ah === 0x43) {
      return this.diskExtended(cpu, false);
    }
    return this.diskError(cpu, 0x01);
  }
  diskError(cpu, status) {
    this.lastDiskStatus = status;
    cpu.flags.cf = true;
    cpu.regs.ah = status;
    cpu.regs.al = 0;
    return true;
  }
  diskExtended(cpu, isRead) {
    const regs = cpu.regs;
    const disk = this.machine.disk;
    const packetSegment = regs.ds;
    const packetOffset = regs.si;
    const size = cpu.memory.read8(packetSegment, packetOffset);
    if (size < 16) {
      return this.diskError(cpu, 0x01);
    }
    const count = cpu.memory.read16(packetSegment, (packetOffset + 2) & 0xffff);
    const bufferOffset = cpu.memory.read16(packetSegment, (packetOffset + 4) & 0xffff);
    const bufferSegment = cpu.memory.read16(packetSegment, (packetOffset + 6) & 0xffff);
    const lbaLow = cpu.memory.read16(packetSegment, (packetOffset + 8) & 0xffff);
    const lbaHigh = cpu.memory.read16(packetSegment, (packetOffset + 10) & 0xffff);
    const lba = lbaHigh * 0x10000 + lbaLow;
    if (isRead) {
      const bytes = disk.readLba(lba, count);
      if (bytes === null) {
        return this.diskError(cpu, disk.lastStatus || 0x04);
      }
      cpu.memory.load(bufferSegment, bufferOffset, bytes);
    } else {
      const bytes = cpu.memory.slice(bufferSegment, bufferOffset, count * 512);
      if (!disk.writeLba(lba, bytes)) {
        return this.diskError(cpu, disk.lastStatus || 0x04);
      }
    }
    cpu.flags.cf = false;
    regs.ah = 0;
    this.lastDiskStatus = 0;
    return true;
  }
  systemServices(cpu) {
    const regs = cpu.regs;
    if (regs.ah === 0x86) {
      const microseconds = regs.cx * 0x10000 + regs.dx;
      this.machine.timer.advance(Math.ceil(microseconds / 54925));
      cpu.flags.cf = false;
      regs.ah = 0;
      return true;
    }
    if (regs.ah === 0x88) {
      regs.ax = 0;
      cpu.flags.cf = false;
      return true;
    }
    if (regs.ax === 0xc000) {
      cpu.flags.cf = true;
      regs.ah = 0x86;
      return true;
    }
    cpu.flags.cf = true;
    regs.ah = 0x86;
    return true;
  }
}
