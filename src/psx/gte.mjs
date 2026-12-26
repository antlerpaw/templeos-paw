// GTE (COP2): fixed-point geometry engine of the R3000A.
// Data registers hold vectors/colours/FIFOs, control registers hold
// matrices, translation, background/far colours, screen offset, depth cue.
function s16(v) {
  v &= 0xffff;
  return v >= 0x8000 ? v - 0x10000 : v;
}
function s32(v) {
  return v | 0;
}
function clamp(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}
export class Gte {
  constructor() {
    this.data = new Int32Array(32);
    this.ctrl = new Int32Array(32);
    this.flag = 0;
    this.reset();
  }
  reset() {
    this.data.fill(0);
    this.ctrl.fill(0);
    this.flag = 0;
    this.ctrl[26] = 0x1000;
    this.ctrl[27] = 0x1000;
    this.ctrl[28] = 0x1000;
  }
  // ---- register access -------------------------------------------------
  readData(index) {
    index &= 31;
    if (index === 1 || index === 3 || index === 5) return s16(this.data[index]);
    if (index === 8) return s16(this.data[8]);
    if (index === 9 || index === 10 || index === 11) return s16(this.data[index]);
    if (index === 15) return this.data[14];
    if (index === 28 || index === 29) return this.packIrgb();
    if (index === 31) return this.flag;
    return this.data[index] | 0;
  }
  writeData(index, value) {
    index &= 31;
    value = value | 0;
    switch (index) {
      case 15:
        this.pushSxy(value);
        return;
      case 28:
      case 29:
        this.unpackIrgb(value);
        return;
      case 30:
        this.data[30] = value;
        this.data[31] = this.countLeadingSignBits(value);
        return;
      case 31:
        return;
      default:
        this.data[index] = value;
    }
  }
  readCtrl(index) {
    index &= 31;
    if (index === 31) return this.flag;
    return this.ctrl[index] | 0;
  }
  writeCtrl(index, value) {
    index &= 31;
    value = value | 0;
    if (index === 31) {
      this.flag = value & 0x7ffff000;
      return;
    }
    this.ctrl[index] = value;
  }
  countLeadingSignBits(v) {
    if (v >= 0) {
      let n = 0;
      for (let i = 31; i >= 0; i--) {
        if ((v >>> i) & 1) break;
        n++;
      }
      return n;
    }
    let n = 0;
    for (let i = 31; i >= 0; i--) {
      if (!((v >>> i) & 1)) break;
      n++;
    }
    return n;
  }
  packIrgb() {
    const r = clamp(this.data[9] >> 7, 0, 31);
    const g = clamp(this.data[10] >> 7, 0, 31);
    const b = clamp(this.data[11] >> 7, 0, 31);
    return r | (g << 5) | (b << 10);
  }
  unpackIrgb(v) {
    this.data[9] = (v & 31) << 7;
    this.data[10] = ((v >> 5) & 31) << 7;
    this.data[11] = ((v >> 10) & 31) << 7;
  }
  // ---- helpers ----------------------------------------------------------
  vec(index) {
    const base = index * 2;
    return [s16(this.data[base]), s16(this.data[base] >> 16), s16(this.data[base + 1])];
  }
  setVec(index, x, y, z) {
    const base = index * 2;
    this.data[base] = (x & 0xffff) | ((y & 0xffff) << 16);
    this.data[base + 1] = z & 0xffff;
  }
  ir() {
    return [s16(this.data[9]), s16(this.data[10]), s16(this.data[11])];
  }
  setIr(x, y, z, lm) {
    this.data[9] = this.satIr(x, 1, lm);
    this.data[10] = this.satIr(y, 2, lm);
    this.data[11] = this.satIr(z, 3, lm);
  }
  satIr(v, which, lm) {
    const lo = lm ? 0 : -0x8000;
    if (v < lo) {
      this.flag |= 1 << (24 - which);
      return lo;
    }
    if (v > 0x7fff) {
      this.flag |= 1 << (24 - which);
      return 0x7fff;
    }
    return v;
  }
  satMac(v, which) {
    if (v < -0x80000000) {
      this.flag |= 1 << (27 - which);
      return -0x80000000;
    }
    if (v > 0x7fffffff) {
      this.flag |= 1 << (27 - which);
      return 0x7fffffff;
    }
    return Math.trunc(v);
  }
  setMac(x, y, z) {
    this.data[25] = this.satMac(x, 1);
    this.data[26] = this.satMac(y, 2);
    this.data[27] = this.satMac(z, 3);
  }
  mac() {
    return [this.data[25], this.data[26], this.data[27]];
  }
  matrix(which) {
    const base = which * 5;
    const c = this.ctrl;
    return [
      [s16(c[base]), s16(c[base] >> 16), s16(c[base + 1])],
      [s16(c[base + 1] >> 16), s16(c[base + 2]), s16(c[base + 2] >> 16)],
      [s16(c[base + 3]), s16(c[base + 3] >> 16), s16(c[base + 4])],
    ];
  }
  setMatrix(which, m) {
    const base = which * 5;
    const c = this.ctrl;
    c[base] = (m[0][0] & 0xffff) | ((m[0][1] & 0xffff) << 16);
    c[base + 1] = (m[0][2] & 0xffff) | ((m[1][0] & 0xffff) << 16);
    c[base + 2] = (m[1][1] & 0xffff) | ((m[1][2] & 0xffff) << 16);
    c[base + 3] = (m[2][0] & 0xffff) | ((m[2][1] & 0xffff) << 16);
    c[base + 4] = m[2][2] & 0xffff;
  }
  translation() {
    return [this.ctrl[5], this.ctrl[6], this.ctrl[7]];
  }
  background() {
    return [this.ctrl[13], this.ctrl[14], this.ctrl[15]];
  }
  farColour() {
    return [this.ctrl[21], this.ctrl[22], this.ctrl[23]];
  }
  pushSxy(v) {
    this.data[12] = this.data[13];
    this.data[13] = this.data[14];
    this.data[14] = v | 0;
  }
  pushSz(v) {
    this.data[16] = this.data[17];
    this.data[17] = this.data[18];
    this.data[18] = this.data[19];
    if (v < 0 || v > 0xffff) this.flag |= 1 << 18;
    this.data[19] = clamp(v, 0, 0xffff);
  }
  pushRgb(r, g, b, code) {
    this.data[20] = this.data[21];
    this.data[21] = this.data[22];
    const cr = this.satColour(r, 0);
    const cg = this.satColour(g, 1);
    const cb = this.satColour(b, 2);
    this.data[22] = cr | (cg << 8) | (cb << 16) | ((code & 0xff) << 24);
  }
  satColour(v, which) {
    if (v < 0) {
      this.flag |= 1 << (21 - which);
      return 0;
    }
    if (v > 255) {
      this.flag |= 1 << (21 - which);
      return 255;
    }
    return v;
  }
  rgbc() {
    const v = this.data[6] >>> 0;
    return [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];
  }
  // Multiply matrix (1.3.12) by vector, add translation vector (<<12),
  // shift result by sf bits. Returns [macX, macY, macZ] unshifted-ish.
  applyMatrix(mat, vec, trans, sf) {
    const out = [0, 0, 0];
    for (let row = 0; row < 3; row++) {
      let acc = trans[row] * 4096;
      acc += mat[row][0] * vec[0];
      acc += mat[row][1] * vec[1];
      acc += mat[row][2] * vec[2];
      if (acc > 0x7ffffffffff) this.flag |= 1 << (30 - row);
      if (acc < -0x80000000000) this.flag |= 1 << (27 - row);
      out[row] = sf ? Math.floor(acc / 4096) : acc;
    }
    return out;
  }
  divideH(sz) {
    const h = this.ctrl[26] & 0xffff;
    if (sz === 0 || h >= 2 * sz) {
      this.flag |= 1 << 17;
      return 0x1ffff;
    }
    const q = Math.floor((h * 0x10000) / sz);
    return clamp(q, 0, 0x1ffff);
  }
  // ---- commands ---------------------------------------------------------
  execute(word) {
    const cmd = word & 0x3f;
    const sf = (word >> 19) & 1;
    const lm = (word >> 10) & 1;
    this.flag = 0;
    switch (cmd) {
      case 0x01: this.rtps(0, sf, lm); break;
      case 0x30: this.rtps(0, sf, lm); this.rtps(1, sf, lm); this.rtps(2, sf, lm); break;
      case 0x06: this.nclip(); break;
      case 0x0c: this.op(sf, lm); break;
      case 0x10: this.dpcs(sf, lm, false); break;
      case 0x11: this.intpl(sf, lm); break;
      case 0x12: this.mvmva(word, sf, lm); break;
      case 0x13: this.ncds(0, sf, lm); break;
      case 0x14: this.cdp(sf, lm); break;
      case 0x16: this.ncds(0, sf, lm); this.ncds(1, sf, lm); this.ncds(2, sf, lm); break;
      case 0x1b: this.nccs(0, sf, lm); break;
      case 0x1c: this.cc(sf, lm); break;
      case 0x1e: this.ncs(0, sf, lm); break;
      case 0x20: this.ncs(0, sf, lm); this.ncs(1, sf, lm); this.ncs(2, sf, lm); break;
      case 0x28: this.sqr(sf, lm); break;
      case 0x29: this.dcpl(sf, lm); break;
      case 0x2a: this.dpcs(sf, lm, true); this.dpcs(sf, lm, true); this.dpcs(sf, lm, true); break;
      case 0x2d: this.avsz(3); break;
      case 0x2e: this.avsz(4); break;
      case 0x3d: this.gpf(sf, lm); break;
      case 0x3e: this.gpl(sf, lm); break;
      case 0x3f: this.nccs(0, sf, lm); this.nccs(1, sf, lm); this.nccs(2, sf, lm); break;
      default: break;
    }
    if (this.flag & 0x7f87e000) this.flag |= 1 << 31;
    return this.flag;
  }
  rtps(vIndex, sf, lm) {
    const v = this.vec(vIndex);
    const m = this.applyMatrix(this.matrix(0), v, this.translation(), sf);
    this.setMac(m[0], m[1], m[2]);
    this.setIr(m[0] >> (sf ? 0 : 12), m[1] >> (sf ? 0 : 12), m[2] >> (sf ? 0 : 12), lm);
    const sz = sf ? m[2] : m[2] >> 12;
    this.pushSz(sz);
    const q = this.divideH(clamp(sz, 0, 0xffff));
    const irx = s16(this.data[9]);
    const iry = s16(this.data[10]);
    let sx = Math.floor((irx * q + this.ctrl[24]) / 65536);
    let sy = Math.floor((iry * q + this.ctrl[25]) / 65536);
    if (sx < -1024 || sx > 1023) this.flag |= 1 << 14;
    if (sy < -1024 || sy > 1023) this.flag |= 1 << 13;
    sx = clamp(sx, -1024, 1023);
    sy = clamp(sy, -1024, 1023);
    this.pushSxy((sx & 0xffff) | ((sy & 0xffff) << 16));
    let p = q * this.ctrl[27] + this.ctrl[28];
    p = Math.floor(p / 65536);
    if (p < 0 || p > 0x1000) this.flag |= 1 << 12;
    this.data[8] = clamp(p, 0, 0x1000);
    this.data[24] = this.satMac(m[0] * (sf ? 4096 : 1), 0);
  }
  nclip() {
    const x0 = s16(this.data[12]);
    const y0 = s16(this.data[12] >> 16);
    const x1 = s16(this.data[13]);
    const y1 = s16(this.data[13] >> 16);
    const x2 = s16(this.data[14]);
    const y2 = s16(this.data[14] >> 16);
    const area = x0 * (y1 - y2) + x1 * (y2 - y0) + x2 * (y0 - y1);
    this.data[24] = s32(area);
  }
  op(sf, lm) {
    const d = [s16(this.ctrl[0]), s16(this.ctrl[2] >> 16), s16(this.ctrl[4])];
    const ir = this.ir();
    const shift = sf ? 12 : 0;
    const x = (d[2] * ir[1] - d[1] * ir[2]) >> shift;
    const y = (d[0] * ir[2] - d[2] * ir[0]) >> shift;
    const z = (d[1] * ir[0] - d[0] * ir[1]) >> shift;
    this.setMac(x, y, z);
    this.setIr(x, y, z, lm);
  }
  sqr(sf, lm) {
    const ir = this.ir();
    const shift = sf ? 12 : 0;
    const x = (ir[0] * ir[0]) >> shift;
    const y = (ir[1] * ir[1]) >> shift;
    const z = (ir[2] * ir[2]) >> shift;
    this.setMac(x, y, z);
    this.setIr(x, y, z, lm);
  }
  mvmva(word, sf, lm) {
    const mx = (word >> 17) & 3;
    const vx = (word >> 15) & 3;
    const tx = (word >> 13) & 3;
    const mat = mx === 3 ? this.reservedMatrix() : this.matrix(mx);
    let vec;
    if (vx === 3) vec = this.ir();
    else vec = this.vec(vx);
    let trans = [0, 0, 0];
    if (tx === 0) trans = this.translation();
    else if (tx === 1) trans = this.background();
    else if (tx === 2) trans = this.farColour();
    const m = this.applyMatrix(mat, vec, trans, sf);
    this.setMac(m[0], m[1], m[2]);
    this.setIr(m[0] >> (sf ? 0 : 12), m[1] >> (sf ? 0 : 12), m[2] >> (sf ? 0 : 12), lm);
  }
  reservedMatrix() {
    const r = s16(this.data[6] & 0xff) << 4;
    return [
      [-0x60, 0x60, r],
      [r, r, r],
      [0, 0, 0],
    ];
  }
  lightVector(vIndex, sf, lm) {
    const v = this.vec(vIndex);
    const m = this.applyMatrix(this.matrix(1), v, [0, 0, 0], sf);
    this.setMac(m[0], m[1], m[2]);
    const ir = [
      this.satIr(m[0] >> (sf ? 0 : 12), 1, lm),
      this.satIr(m[1] >> (sf ? 0 : 12), 2, lm),
      this.satIr(m[2] >> (sf ? 0 : 12), 3, lm),
    ];
    this.data[9] = ir[0];
    this.data[10] = ir[1];
    this.data[11] = ir[2];
    return ir;
  }
  colourFromIr(sf, lm) {
    const ir = this.ir();
    const m = this.applyMatrix(this.matrix(2), ir, this.background(), sf);
    this.setMac(m[0], m[1], m[2]);
    this.setIr(m[0] >> (sf ? 0 : 12), m[1] >> (sf ? 0 : 12), m[2] >> (sf ? 0 : 12), lm);
    return this.ir();
  }
  ncs(vIndex, sf, lm) {
    this.lightVector(vIndex, sf, lm);
    const c = this.colourFromIr(sf, lm);
    const code = this.rgbc()[3];
    this.pushRgb(c[0] >> 4, c[1] >> 4, c[2] >> 4, code);
  }
  nccs(vIndex, sf, lm) {
    this.lightVector(vIndex, sf, lm);
    const c = this.colourFromIr(sf, lm);
    const rgb = this.rgbc();
    const r = (rgb[0] * c[0]) >> 4;
    const g = (rgb[1] * c[1]) >> 4;
    const b = (rgb[2] * c[2]) >> 4;
    this.setMac(r << 4, g << 4, b << 4);
    this.setIr(r, g, b, lm);
    this.pushRgb(r >> 4, g >> 4, b >> 4, rgb[3]);
  }
  cc(sf, lm) {
    const c = this.colourFromIr(sf, lm);
    const rgb = this.rgbc();
    const r = (rgb[0] * c[0]) >> 4;
    const g = (rgb[1] * c[1]) >> 4;
    const b = (rgb[2] * c[2]) >> 4;
    this.setMac(r << 4, g << 4, b << 4);
    this.setIr(r, g, b, lm);
    this.pushRgb(r >> 4, g >> 4, b >> 4, rgb[3]);
  }
  depthCue(rgbIn, sf, lm) {
    const ir0 = s16(this.data[8]);
    const far = this.farColour();
    const out = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      const mac = ((far[i] << 12) + ir0 * ((rgbIn[i] << 4) - far[i])) >> (sf ? 12 : 0);
      out[i] = mac;
    }
    this.setMac(out[0], out[1], out[2]);
    const sh = sf ? 0 : 12;
    this.setIr(out[0] >> sh, out[1] >> sh, out[2] >> sh, lm);
    return this.ir();
  }
  dpcs(sf, lm, fromFifo) {
    let rgb;
    if (fromFifo) {
      const v = this.data[20] >>> 0;
      rgb = [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];
    } else {
      rgb = this.rgbc();
    }
    const c = this.depthCue([rgb[0], rgb[1], rgb[2]], sf, lm);
    this.pushRgb(c[0] >> 4, c[1] >> 4, c[2] >> 4, rgb[3]);
  }
  intpl(sf, lm) {
    const ir = this.ir();
    const c = this.depthCue([ir[0] >> 4, ir[1] >> 4, ir[2] >> 4], sf, lm);
    this.pushRgb(c[0] >> 4, c[1] >> 4, c[2] >> 4, this.rgbc()[3]);
  }
  dcpl(sf, lm) {
    const rgb = this.rgbc();
    const ir = this.ir();
    const mixed = [
      (rgb[0] * ir[0]) >> 12,
      (rgb[1] * ir[1]) >> 12,
      (rgb[2] * ir[2]) >> 12,
    ];
    const c = this.depthCue(mixed, sf, lm);
    this.pushRgb(c[0] >> 4, c[1] >> 4, c[2] >> 4, rgb[3]);
  }
  ncds(vIndex, sf, lm) {
    this.lightVector(vIndex, sf, lm);
    const c = this.colourFromIr(sf, lm);
    const rgb = this.rgbc();
    const mixed = [(rgb[0] * c[0]) >> 4, (rgb[1] * c[1]) >> 4, (rgb[2] * c[2]) >> 4];
    const out = this.depthCue(mixed, sf, lm);
    this.pushRgb(out[0] >> 4, out[1] >> 4, out[2] >> 4, rgb[3]);
  }
  cdp(sf, lm) {
    const c = this.colourFromIr(sf, lm);
    const rgb = this.rgbc();
    const mixed = [(rgb[0] * c[0]) >> 4, (rgb[1] * c[1]) >> 4, (rgb[2] * c[2]) >> 4];
    const out = this.depthCue(mixed, sf, lm);
    this.pushRgb(out[0] >> 4, out[1] >> 4, out[2] >> 4, rgb[3]);
  }
  avsz(n) {
    let sum;
    let zsf;
    if (n === 3) {
      sum = (this.data[17] & 0xffff) + (this.data[18] & 0xffff) + (this.data[19] & 0xffff);
      zsf = s16(this.ctrl[29]);
    } else {
      sum =
        (this.data[16] & 0xffff) +
        (this.data[17] & 0xffff) +
        (this.data[18] & 0xffff) +
        (this.data[19] & 0xffff);
      zsf = s16(this.ctrl[30]);
    }
    const otz = (zsf * sum) >> 12;
    if (otz < 0 || otz > 0xffff) this.flag |= 1 << 18;
    this.data[7] = clamp(otz, 0, 0xffff);
    this.data[24] = s32(zsf * sum);
  }
  gpf(sf, lm) {
    const ir0 = s16(this.data[8]);
    const ir = this.ir();
    const shift = sf ? 12 : 0;
    const x = (ir0 * ir[0]) >> shift;
    const y = (ir0 * ir[1]) >> shift;
    const z = (ir0 * ir[2]) >> shift;
    this.setMac(x, y, z);
    this.setIr(x >> (sf ? 0 : 12), y >> (sf ? 0 : 12), z >> (sf ? 0 : 12), lm);
    const c = this.ir();
    this.pushRgb(c[0] >> 4, c[1] >> 4, c[2] >> 4, this.rgbc()[3]);
  }
  gpl(sf, lm) {
    const ir0 = s16(this.data[8]);
    const ir = this.ir();
    const mac = this.mac();
    const shift = sf ? 12 : 0;
    const x = mac[0] + ((ir0 * ir[0]) >> shift);
    const y = mac[1] + ((ir0 * ir[1]) >> shift);
    const z = mac[2] + ((ir0 * ir[2]) >> shift);
    this.setMac(x, y, z);
    this.setIr(x >> (sf ? 0 : 12), y >> (sf ? 0 : 12), z >> (sf ? 0 : 12), lm);
    const c = this.ir();
    this.pushRgb(c[0] >> 4, c[1] >> 4, c[2] >> 4, this.rgbc()[3]);
  }
  snapshot() {
    return {
      data: Array.from(this.data),
      ctrl: Array.from(this.ctrl),
      flag: this.flag,
    };
  }
  restore(s) {
    this.data.set(s.data);
    this.ctrl.set(s.ctrl);
    this.flag = s.flag;
  }
}
export const GTE_COMMANDS = {
  RTPS: 0x01,
  NCLIP: 0x06,
  OP: 0x0c,
  DPCS: 0x10,
  INTPL: 0x11,
  MVMVA: 0x12,
  NCDS: 0x13,
  CDP: 0x14,
  NCDT: 0x16,
  NCCS: 0x1b,
  CC: 0x1c,
  NCS: 0x1e,
  NCT: 0x20,
  SQR: 0x28,
  DCPL: 0x29,
  DPCT: 0x2a,
  AVSZ3: 0x2d,
  AVSZ4: 0x2e,
  RTPT: 0x30,
  GPF: 0x3d,
  GPL: 0x3e,
  NCCT: 0x3f,
};
export function gteCommandWord(cmd, sf = 1, lm = 0, extra = 0) {
  return (0x4a000000 | (sf << 19) | (lm << 10) | (extra & 0x7e000) | cmd) >>> 0;
}
