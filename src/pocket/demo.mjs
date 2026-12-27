// Built-in demo cartridge: assembled PawPocket program plus generated
// tile/tilemap/music data. It scrolls a patterned background, moves a
// sprite with the joypad, DMAs OAM every frame and plays a melody.

import { assemble } from './assembler.mjs';
import { frequencyToRegister } from './audio.mjs';
import { makeCartridgeImage } from './cartridge.mjs';
import { MAPPER } from './constants.mjs';
import { Pocket } from './machine.mjs';

export const DEMO_ADDRESSES = Object.freeze({
  tiles: 0x1000,
  tilemap: 0x1100,
  notes: 0x1500,
  frame: 0xc000,
  spriteX: 0xc001,
  spriteY: 0xc002,
  noteIndex: 0xc003,
  scroll: 0xc004,
  joypadState: 0xc005,
  oamShadow: 0xc100,
});

export const DEMO_SOURCE = `
        org $0038
        reti
        org $0040
        jp vblank_handler
        org $0048
        reti
        org $0050
        reti
        org $0058
        reti
        org $0060
        reti

frame   equ $c000
sprite_x equ $c001
sprite_y equ $c002
note_index equ $c003
scroll  equ $c004
joypad_state equ $c005
oam_shadow equ $c100

        org $0200
vblank_handler:
        push af
        ld a,(frame)
        inc a
        ld (frame),a
        pop af
        reti
start:
        di
        ld sp,$fffe
        xor a,a
        ldh ($40),a
        ld hl,$1000
        ld de,$8000
        ld bc,$0100
        call copy_bytes
        ld hl,$1100
        ld de,$9800
        ld bc,$0400
        call copy_bytes
        ld hl,oam_shadow
        ld bc,$00a0
        xor a,a
        fill
        ld hl,oam_shadow
        ld a,80
        ld (hl+),a
        ld a,72
        ld (hl+),a
        ld a,4
        ld (hl+),a
        xor a,a
        ld (hl+),a
        ld a,48
        ld (hl+),a
        ld a,104
        ld (hl+),a
        ld a,5
        ld (hl+),a
        ld a,$10
        ld (hl+),a
        ld a,64
        ld (sprite_x),a
        ld (sprite_y),a
        xor a,a
        ld (frame),a
        ld (note_index),a
        ld (scroll),a
        ld a,$e4
        ldh ($47),a
        ldh ($48),a
        ld a,$1b
        ldh ($49),a
        xor a,a
        ldh ($42),a
        ldh ($43),a
        call init_audio
        call init_serial_timer
        ld a,$c1
        ldh ($46),a
        xor a,a
        ldh ($0f),a
        ld a,1
        ld ($ffff),a
        ld a,$93
        ldh ($40),a
        ei

main_loop:
wait_vblank:
        ldh a,($44)
        cp a,144
        jr c,wait_vblank
        call update
wait_visible:
        ldh a,($44)
        cp a,144
        jr nc,wait_visible
        jr main_loop

update:
        ldh a,($00)
        ld (joypad_state),a
        bit 0,a
        jr z,no_right
        ld a,(sprite_x)
        inc a
        ld (sprite_x),a
no_right:
        ld a,(joypad_state)
        bit 1,a
        jr z,no_left
        ld a,(sprite_x)
        dec a
        ld (sprite_x),a
no_left:
        ld a,(joypad_state)
        bit 2,a
        jr z,no_up
        ld a,(sprite_y)
        dec a
        ld (sprite_y),a
no_up:
        ld a,(joypad_state)
        bit 3,a
        jr z,no_down
        ld a,(sprite_y)
        inc a
        ld (sprite_y),a
no_down:
        ld a,(scroll)
        inc a
        ld (scroll),a
        ldh ($43),a
        srl a
        ldh ($42),a
        ld hl,oam_shadow
        ld a,(sprite_y)
        add a,16
        ld (hl+),a
        ld a,(sprite_x)
        add a,8
        ld (hl+),a
        inc hl
        inc hl
        ld a,(sprite_y)
        add a,48
        ld (hl+),a
        ld a,(sprite_x)
        add a,40
        ld (hl+),a
        ld a,$c1
        ldh ($46),a
        ld a,(frame)
        and a,$0f
        jr nz,no_music
        call play_note
no_music:
        ret

play_note:
        ld a,(note_index)
        inc a
        and a,7
        ld (note_index),a
        add a,a
        ld e,a
        ld d,0
        ld hl,$1500
        add hl,de
        ld a,(hl+)
        ldh ($13),a
        ld a,(hl)
        or a,$80
        ldh ($14),a
        ld a,$80
        ldh ($23),a
        ret

init_audio:
        ld a,$80
        ldh ($26),a
        ld a,$77
        ldh ($24),a
        ld a,$ff
        ldh ($25),a
        xor a,a
        ldh ($10),a
        ld a,$80
        ldh ($11),a
        ld a,$f2
        ldh ($12),a
        ld a,$40
        ldh ($16),a
        ld a,$a3
        ldh ($17),a
        ld a,$80
        ldh ($1a),a
        ld a,$20
        ldh ($1c),a
        ld a,$00
        ldh ($1d),a
        ld a,$85
        ldh ($1e),a
        ld a,$62
        ldh ($21),a
        ld a,$43
        ldh ($22),a
        ret

init_serial_timer:
        ld a,$50
        ldh ($01),a
        ld a,$81
        ldh ($02),a
        ld a,$c0
        ldh ($06),a
        ld a,$05
        ldh ($07),a
        ret

copy_bytes:
        ld a,(hl+)
        ld (de),a
        inc de
        dec bc
        ld a,b
        or a,c
        jr nz,copy_bytes
        ret
`;

function tilePixelColor(tile, x, y) {
  switch (tile) {
    case 0:
      return 0;
    case 1:
      return 3;
    case 2:
      return (x + y) % 2 === 0 ? 1 : 2;
    case 3:
      return x === 0 || y === 0 || x === 7 || y === 7 ? 3 : 0;
    case 4: {
      const dx = x - 3.5;
      const dy = y - 3.5;
      const distance = dx * dx + dy * dy;
      if (distance < 3) return 3;
      if (distance < 9) return 2;
      if (distance < 13) return 1;
      return 0;
    }
    case 5:
      return x === y || x + y === 7 ? 3 : 1;
    case 6:
      return y % 2 === 0 ? 2 : 0;
    case 7:
      return x % 2 === 0 ? 1 : 3;
    case 8:
      return (x * x + y) % 4;
    case 9:
      return x < 4 ? 1 : 2;
    case 10:
      return y < 4 ? 2 : 1;
    case 11:
      return x === 3 || x === 4 || y === 3 || y === 4 ? 3 : 0;
    case 12:
      return (x ^ y) % 4;
    case 13:
      return Math.abs(x - y) < 2 ? 2 : 0;
    case 14:
      return x === 0 || x === 7 ? 2 : y === 0 || y === 7 ? 1 : 0;
    case 15:
      return (x + 2 * y) % 4;
    default:
      return 0;
  }
}

export function buildDemoTiles() {
  const tiles = new Uint8Array(16 * 16);
  for (let tile = 0; tile < 16; tile += 1) {
    for (let y = 0; y < 8; y += 1) {
      let low = 0;
      let high = 0;
      for (let x = 0; x < 8; x += 1) {
        const color = tilePixelColor(tile, x, y);
        const bit = 7 - x;
        if ((color & 1) !== 0) low |= 1 << bit;
        if ((color & 2) !== 0) high |= 1 << bit;
      }
      tiles[tile * 16 + y * 2] = low;
      tiles[tile * 16 + y * 2 + 1] = high;
    }
  }
  return tiles;
}

export function buildDemoTilemap() {
  const map = new Uint8Array(32 * 32);
  for (let y = 0; y < 32; y += 1) {
    for (let x = 0; x < 32; x += 1) {
      let tile;
      if (x === 0 || y === 0 || x === 31 || y === 31) {
        tile = 3;
      } else if (y === 2 && x >= 2 && x < 18) {
        tile = 8 + ((x - 2) % 8);
      } else if ((x + y) % 7 === 0) {
        tile = 11;
      } else if ((x * y) % 11 === 0) {
        tile = 12;
      } else {
        tile = 2 + ((x + y) % 2) * 4;
      }
      map[y * 32 + x] = tile;
    }
  }
  return map;
}

export function buildDemoNotes() {
  const melody = [523.25, 587.33, 659.25, 783.99, 659.25, 587.33, 523.25, 440];
  const notes = new Uint8Array(melody.length * 2);
  melody.forEach((hertz, i) => {
    const register = frequencyToRegister(hertz);
    notes[i * 2] = register & 0xff;
    notes[i * 2 + 1] = (register >> 8) & 0x07;
  });
  return notes;
}

export function buildDemoRom() {
  const assembled = assemble(DEMO_SOURCE);
  return makeCartridgeImage({
    code: assembled.bytes,
    codeOffset: assembled.baseAddress,
    data: [
      [DEMO_ADDRESSES.tiles, buildDemoTiles()],
      [DEMO_ADDRESSES.tilemap, buildDemoTilemap()],
      [DEMO_ADDRESSES.notes, buildDemoNotes()],
    ],
    title: 'PAW DEMO',
    mapper: MAPPER.PAW1,
    romSize: 0x8000,
    ramSize: 0x2000,
    battery: true,
    entry: assembled.symbols.start,
  });
}

export function createDemoPocket(options = {}) {
  return new Pocket({ ...options, rom: buildDemoRom() });
}
