import { assemble } from "./assembler.mjs";
import { buildCartridgeImage, PRG_BANK_SIZE } from "./cartridge.mjs";
import { encodeTile, fontTileFor } from "./video.mjs";
import { sineTable256, XorShift32 } from "./util.mjs";
export const DEMO_SOURCE = `
        .org $D000
reset:
        SEI
        CLD
        LDX #$01FD
        TXS
        LDA #$03
        STA $C000
        LDA #$0F
        STA $C115
        LDA #$00
        STA $0010
        STA $0011
        STA $0012
        LDX #$0000
clear_ram:
        LDA #$00
        STA $0200,X
        INX
        CPX #$0100
        BNE clear_ram
        JSR setup_palette
        JSR setup_tiles
        JSR write_title
        JSR play_chime
main_loop:
        JSR wait_vblank
        INC $0010
        LDA $0010
        STA $C002
        LDA $0011
        ADD #$01
        STA $0011
        STA $C003
        JSR update_sprite
        JSR read_pad
        JMP main_loop
wait_vblank:
        LDA $C001
        BPL wait_vblank
        RTS
setup_palette:
        LDA #$00
        STA $C009
        LDX #$0000
palette_loop:
        LDA palette_data,X
        STA $C00A
        INX
        CPX #$0020
        BNE palette_loop
        RTS
setup_tiles:
        LDA #$00
        STA $C004
        STA $C005
        LDX #$0000
tile_loop:
        LDA tile_data,X
        STA $C006
        INX
        CPX #$0100
        BNE tile_loop
        RTS
write_title:
        LDA #$00
        STA $C004
        LDA #$00
        STA $C005
        LDX #$0000
title_loop:
        LDA title_data,X
        BEQ title_done
        STA $C00F
        INX
        JMP title_loop
title_done:
        RTS
update_sprite:
        LDA $0010
        STA $C007
        LDA #$50
        STA $C008
        LDA #$01
        STA $C008
        LDA #$00
        STA $C008
        LDA $0010
        STA $C008
        RTS
read_pad:
        LDA #$01
        STA $C200
        LDA #$00
        STA $C200
        LDA $C202
        STA $0012
        AND #$80
        BEQ no_right
        INC $0010
no_right:
        LDA $0012
        AND #$40
        BEQ no_left
        DEC $0010
no_left:
        RTS
play_chime:
        LDA #$9A
        STA $C100
        LDA #$00
        STA $C101
        LDA #$FD
        STA $C102
        LDA #$00
        STA $C103
        RTS
nmi_handler:
        INC $0013
        RTI
irq_handler:
        RTI
palette_data:
        .byte $0F,$00,$10,$20,$0F,$06,$16,$26
        .byte $0F,$09,$19,$29,$0F,$0C,$1C,$2C
        .byte $0F,$00,$10,$20,$0F,$06,$16,$26
        .byte $0F,$09,$19,$29,$0F,$0C,$1C,$2C
title_data:
        .byte $50,$41,$57,$20,$52,$45,$54,$52,$4F,$32,$00
tile_data:
        .fill 256,$FF
        .org $FFFA
        .word nmi_handler
        .word reset
        .word irq_handler
`;
export function buildDemoRom() {
  const assembled = assemble(DEMO_SOURCE, { origin: 0xd000 });
  const prg = new Uint8Array(PRG_BANK_SIZE * 2);
  prg.fill(0x01);
  const codeLength = Math.min(assembled.bytes.length, prg.length);
  prg.set(assembled.bytes.subarray(0, codeLength), 0);
  const chr = buildDemoChr();
  const image = buildCartridgeImage({
    prg,
    chr,
    mapper: 0,
    title: "PAW RETRO2 DEMO",
    mirroring: 0,
  });
  return { image, assembled, prg, chr };
}
export function buildDemoChr() {
  const chr = new Uint8Array(0x2000);
  const blank = encodeTile(new Uint8Array(64));
  chr.set(blank, 0);
  const solidPixels = new Uint8Array(64).fill(3);
  chr.set(encodeTile(solidPixels), 16);
  const checker = new Uint8Array(64);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) checker[y * 8 + x] = (x + y) % 2 ? 2 : 1;
  }
  chr.set(encodeTile(checker), 32);
  const heartRows = [
    ".XX..XX.",
    "XXXX.XXX",
    "XXXXXXXX",
    "XXXXXXXX",
    ".XXXXXX.",
    "..XXXX..",
    "...XX...",
    "........",
  ];
  chr.set(encodeTile(pixelsFromRows(heartRows, 3)), 48);
  const starRows = [
    "...X....",
    "...X....",
    ".XXXXX..",
    "..XXX...",
    ".XX.XX..",
    "XX...XX.",
    "........",
    "........",
  ];
  chr.set(encodeTile(pixelsFromRows(starRows, 2)), 64);
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ";
  for (let i = 0; i < chars.length; i += 1) {
    const tileIndex = 0x20 + i;
    chr.set(encodeTile(fontTileFor(chars[i])), tileIndex * 16);
  }
  return chr;
}
export function pixelsFromRows(rows, color = 3) {
  const pixels = new Uint8Array(64);
  for (let y = 0; y < Math.min(8, rows.length); y += 1) {
    const row = rows[y];
    for (let x = 0; x < Math.min(8, row.length); x += 1) {
      const ch = row[x];
      if (ch === "X" || ch === "#") pixels[y * 8 + x] = color;
      else if (ch >= "0" && ch <= "3") pixels[y * 8 + x] = Number(ch);
      else pixels[y * 8 + x] = 0;
    }
  }
  return pixels;
}
export function generatePlatformLevel(width, height, seed = 1234) {
  const rng = new XorShift32(seed);
  const level = [];
  for (let y = 0; y < height; y += 1) {
    const row = new Uint8Array(width);
    level.push(row);
  }
  for (let x = 0; x < width; x += 1) {
    level[height - 1][x] = 1;
    level[height - 2][x] = 1;
  }
  let platformY = height - 5;
  let x = 4;
  while (x < width - 6) {
    const length = rng.range(3, 7);
    for (let i = 0; i < length && x + i < width; i += 1) {
      level[platformY][x + i] = 2;
    }
    if (rng.nextFloat() < 0.6) {
      level[platformY - 1][x + Math.floor(length / 2)] = 3;
    }
    x += length + rng.range(2, 5);
    platformY += rng.range(-2, 2);
    if (platformY < 3) platformY = 3;
    if (platformY > height - 4) platformY = height - 4;
  }
  level[height - 3][2] = 4;
  level[height - 3][width - 3] = 5;
  return level;
}
export function levelToTilemap(level, tileForCell) {
  const height = level.length;
  const width = level[0].length;
  const map = new Uint16Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      map[y * width + x] = tileForCell(level[y][x], x, y);
    }
  }
  return map;
}
export function encodeLevelRle(level) {
  const flat = [];
  for (const row of level) for (const cell of row) flat.push(cell);
  const out = [];
  let i = 0;
  while (i < flat.length) {
    const value = flat[i];
    let run = 1;
    while (i + run < flat.length && flat[i + run] === value && run < 255) run += 1;
    out.push(run, value);
    i += run;
  }
  return Uint8Array.from(out);
}
export function decodeLevelRle(bytes, width, height) {
  const flat = [];
  for (let i = 0; i < bytes.length; i += 2) {
    for (let j = 0; j < bytes[i]; j += 1) flat.push(bytes[i + 1]);
  }
  if (flat.length !== width * height) throw new RangeError("level size mismatch");
  const level = [];
  for (let y = 0; y < height; y += 1) {
    level.push(Uint8Array.from(flat.slice(y * width, (y + 1) * width)));
  }
  return level;
}
export class SpriteAnimator {
  constructor(frames, ticksPerFrame = 8) {
    this.frames = frames;
    this.ticksPerFrame = ticksPerFrame;
    this.tick = 0;
    this.playing = true;
    this.loop = true;
    this.finished = false;
  }
  update() {
    if (!this.playing || this.finished) return this.currentFrame();
    this.tick += 1;
    const totalTicks = this.frames.length * this.ticksPerFrame;
    if (this.tick >= totalTicks) {
      if (this.loop) this.tick = 0;
      else {
        this.tick = totalTicks - 1;
        this.finished = true;
      }
    }
    return this.currentFrame();
  }
  currentFrame() {
    const index = Math.floor(this.tick / this.ticksPerFrame) % this.frames.length;
    return this.frames[index];
  }
  reset() {
    this.tick = 0;
    this.finished = false;
  }
}
export class PhysicsBody {
  constructor(x, y, width = 8, height = 8) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
    this.vx = 0;
    this.vy = 0;
    this.onGround = false;
    this.gravity = 0.35;
    this.maxFall = 6;
    this.friction = 0.8;
  }
  applyGravity() {
    this.vy += this.gravity;
    if (this.vy > this.maxFall) this.vy = this.maxFall;
  }
  moveAndCollide(level, solidTiles) {
    this.x += this.vx;
    this.resolveAxis(level, solidTiles, "x");
    this.y += this.vy;
    this.onGround = false;
    this.resolveAxis(level, solidTiles, "y");
    if (this.onGround) this.vx *= this.friction;
    return { x: this.x, y: this.y, onGround: this.onGround };
  }
  tileAt(level, pixelX, pixelY) {
    const tx = Math.floor(pixelX / 8);
    const ty = Math.floor(pixelY / 8);
    if (ty < 0 || ty >= level.length) return 0;
    if (tx < 0 || tx >= level[0].length) return 1;
    return level[ty][tx];
  }
  resolveAxis(level, solidTiles, axis) {
    const left = this.x;
    const right = this.x + this.width - 1;
    const top = this.y;
    const bottom = this.y + this.height - 1;
    const corners = [
      [left, top], [right, top], [left, bottom], [right, bottom],
    ];
    for (const [cx, cy] of corners) {
      const tile = this.tileAt(level, cx, cy);
      if (!solidTiles.includes(tile)) continue;
      if (axis === "x") {
        if (this.vx > 0) this.x = Math.floor(cx / 8) * 8 - this.width;
        else if (this.vx < 0) this.x = (Math.floor(cx / 8) + 1) * 8;
        this.vx = 0;
      } else {
        if (this.vy > 0) {
          this.y = Math.floor(cy / 8) * 8 - this.height;
          this.onGround = true;
        } else if (this.vy < 0) {
          this.y = (Math.floor(cy / 8) + 1) * 8;
        }
        this.vy = 0;
      }
      return;
    }
  }
  jump(strength = 6.5) {
    if (!this.onGround) return false;
    this.vy = -strength;
    this.onGround = false;
    return true;
  }
}
export function starfield(count, width, height, seed = 42) {
  const rng = new XorShift32(seed);
  const stars = [];
  for (let i = 0; i < count; i += 1) {
    stars.push({
      x: rng.range(0, width - 1),
      y: rng.range(0, height - 1),
      depth: rng.range(1, 3),
      twinklePhase: rng.range(0, 255),
    });
  }
  return stars;
}
export function updateStarfield(stars, speed, width) {
  for (const star of stars) {
    star.x -= speed * star.depth * 0.25;
    if (star.x < 0) star.x += width;
    star.twinklePhase = (star.twinklePhase + star.depth) & 0xff;
  }
  return stars;
}
export function demoSineScroller(text, frame) {
  const table = sineTable256();
  return Array.from(text).map((char, index) => ({
    char,
    x: index * 8,
    y: 100 + Math.round(table[(frame * 2 + index * 12) & 0xff] / 4),
  }));
}
export const DEMO_MELODY = ["C5", "E5", "G5", "C6", "G5", "E5", "A5", "G5", "F5", "E5", "D5", "C5"];
export const DEMO_BASSLINE = ["C3", "G2", "A2", "F2", "C3", "G2", "F2", "G2"];
