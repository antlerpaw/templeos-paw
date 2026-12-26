import { assemble } from "./assembler.mjs";

export const BOOT_LOAD_OFFSET = 0x7c00;
export const BOOT_SECTOR_SIZE = 512;
export class BootError extends Error {
  constructor(message) {
    super(message);
    this.name = "BootError";
  }
}
export function validateBootSector(image) {
  if (!image || image.length < BOOT_SECTOR_SIZE) {
    throw new BootError("boot image is smaller than one 512-byte sector");
  }
  if (image[510] !== 0x55 || image[511] !== 0xaa) {
    throw new BootError("boot sector is missing the 0x55AA signature");
  }
  return true;
}
export function hasBootSignature(image) {
  return Boolean(image) && image.length >= 512 &&
    image[510] === 0x55 && image[511] === 0xaa;
}
export function loadBootSector(machine, image, options = {}) {
  validateBootSector(image);
  const drive = options.drive ?? machine.disk?.driveNumber ?? 0x00;
  const sector = image.slice(0, BOOT_SECTOR_SIZE);
  machine.memory.load(0x0000, BOOT_LOAD_OFFSET, sector);
  const regs = machine.cpu.regs;
  regs.ax = 0;
  regs.bx = 0;
  regs.cx = 0;
  regs.dx = drive & 0xff;
  regs.si = 0;
  regs.di = 0;
  regs.bp = 0;
  regs.cs = 0x0000;
  regs.ip = BOOT_LOAD_OFFSET;
  regs.ds = 0x0000;
  regs.es = 0x0000;
  regs.ss = 0x0000;
  regs.sp = BOOT_LOAD_OFFSET;
  regs.flags.reset();
  regs.flags.if = true;
  machine.cpu.halted = false;
  machine.cpu.waitingForKey = false;
  return { drive, loadAddress: BOOT_LOAD_OFFSET, sectorSize: BOOT_SECTOR_SIZE };
}
export function bootFromDisk(machine, options = {}) {
  if (!machine.disk) {
    throw new BootError("no disk attached to the machine");
  }
  const sector = machine.disk.readLba(0, 1);
  if (sector === null) {
    throw new BootError("could not read the first disk sector");
  }
  return loadBootSector(machine, sector, options);
}
export function makeBootableImage(sector, totalSize = BOOT_SECTOR_SIZE) {
  if (sector.length > BOOT_SECTOR_SIZE) {
    throw new BootError("boot code does not fit in one sector");
  }
  const image = new Uint8Array(Math.max(totalSize, BOOT_SECTOR_SIZE));
  image.set(sector.subarray(0, Math.min(sector.length, 510)), 0);
  image[510] = 0x55;
  image[511] = 0xaa;
  return image;
}
export const HELLO_BOOT_SOURCE = `
org 0x7c00
bits 16
start:
    cli
    xor ax, ax
    mov ds, ax
    mov es, ax
    mov ss, ax
    mov sp, 0x7c00
    sti
    mov [boot_drive], dl
    mov ah, 0x00
    mov al, 0x03
    int 0x10
    mov si, message
.print_loop:
    lodsb
    test al, al
    jz .wait_key
    mov ah, 0x0e
    mov bh, 0x00
    mov bl, 0x07
    int 0x10
    jmp .print_loop
.wait_key:
    mov ah, 0x00
    int 0x16
    mov si, key_message
.key_loop:
    lodsb
    test al, al
    jz .halt
    mov ah, 0x0e
    mov bh, 0x00
    mov bl, 0x07
    int 0x10
    jmp .key_loop
.halt:
    cli
    hlt
    jmp .halt
boot_drive: db 0
message: db "Hello from TempleOS-paw!", 13, 10, 0
key_message: db "Key received. Bye!", 13, 10, 0
times 510-($-$$) db 0
dw 0xaa55
`;
export function assembleHelloBootSector() {
  const result = assemble(HELLO_BOOT_SOURCE);
  if (result.bytes.length !== BOOT_SECTOR_SIZE) {
    throw new BootError(`hello boot sector is ${result.bytes.length} bytes, expected 512`);
  }
  validateBootSector(result.bytes);
  return result;
}
export const DISK_READ_BOOT_SOURCE = `
org 0x7c00
bits 16
start:
    cli
    xor ax, ax
    mov ds, ax
    mov es, ax
    mov ss, ax
    mov sp, 0x7c00
    sti
    mov [boot_drive], dl
    mov ah, 0x02
    mov al, 1
    mov ch, 0
    mov cl, 2
    mov dh, 0
    mov dl, [boot_drive]
    mov bx, 0x7e00
    int 0x13
    jc .error
    mov si, 0x7e00
.print_loop:
    lodsb
    test al, al
    jz .halt
    mov ah, 0x0e
    mov bh, 0
    mov bl, 0x07
    int 0x10
    jmp .print_loop
.error:
    mov al, 'E'
    mov ah, 0x0e
    int 0x10
.halt:
    cli
    hlt
    jmp .halt
boot_drive: db 0
times 510-($-$$) db 0
dw 0xaa55
`;
export function assembleDiskReadBootSector() {
  const result = assemble(DISK_READ_BOOT_SOURCE);
  validateBootSector(result.bytes);
  return result;
}
