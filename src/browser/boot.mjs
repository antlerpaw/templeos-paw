// Boot sequence: a timed state machine that draws the temple logo,
// runs tongue-in-cheek POST checks against the real subsystems
// (framebuffer, VFS, audio, input) and hands over to the desktop.
// Driven by tick(nowMs) so tests can step it deterministically and
// the browser can drive it from requestAnimationFrame.

import { COLOR } from './palette.mjs';
import { spriteFromRows } from './framebuffer.mjs';
import { textWidth } from './font8x8.mjs';

export const BOOT_PHASE = Object.freeze({
  POWER_ON: 'power-on',
  POST: 'post',
  LOGO: 'logo',
  LOADING: 'loading',
  WELCOME: 'welcome',
  DONE: 'done',
  SKIPPED: 'skipped',
});

export const BOOT_MESSAGES = Object.freeze([
  'TempleOS-paw BIOS v3.14',
  '640x480x16 display ........ OK',
  'PC speaker ................ OK',
  'localStorage VFS .......... OK',
  'Mouse + keyboard .......... OK',
  'Random oracle ............. SEEDED',
  'Mounting /Home ............ OK',
  'Loading desktop shell ..... OK',
]);

// Temple front drawn as a sprite: pediment, six columns, steps.
// Legend chars are palette indices in hex.
export const TEMPLE_SPRITE = spriteFromRows([
  '..................E..................',
  '.................EEE.................',
  '................EEEEE................',
  '...............EEEEE EE..............'.replace(' ', 'E'),
  '..............EEEEEEEEE..............',
  '.............EEEEEEEEEEE.............',
  '............EEEEEEEEEEEEE............',
  '...........EEEEEEEEEEEEEEE...........',
  '..........EEEEEEEEEEEEEEEEE..........',
  '.........EEEEEEEEEEEEEEEEEEE.........',
  '........EEEEEEEEEEEEEEEEEEEEE........',
  '.......EEEEEEEEEEEEEEEEEEEEEEE.......',
  '......EEEEEEEEEEEEEEEEEEEEEEEEE......',
  '.....EEEEEEEEEEEEEEEEEEEEEEEEEEE.....',
  '....EEEEEEEEEEEEEEEEEEEEEEEEEEEEE....',
  '...EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE...',
  '..EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE..',
  '.EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE.',
  'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE',
  '..FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF..',
  '..FF..FF..FF..FF..FF..FF..FF..FF...'.slice(0, 37),
  '..FF..FF..FF..FF..FF..FF..FF..FF...'.slice(0, 37),
  '..FF..FF..FF..FF..FF..FF..FF..FF...'.slice(0, 37),
  '..FF..FF..FF..FF..FF..FF..FF..FF...'.slice(0, 37),
  '..FF..FF..FF..FF..FF..FF..FF..FF...'.slice(0, 37),
  '..FF..FF..FF..FF..FF..FF..FF..FF...'.slice(0, 37),
  '..FF..FF..FF..FF..FF..FF..FF..FF...'.slice(0, 37),
  '..FF..FF..FF..FF..FF..FF..FF..FF...'.slice(0, 37),
  '..FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF..',
  '.FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF.',
  'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF',
], {});

export const PAW_SPRITE = spriteFromRows([
  '....FF......FF....',
  '...FFFF....FFFF...',
  '...FFFF....FFFF...',
  '....FF......FF....',
  '..FF..........FF..',
  '.FFFF........FFFF.',
  '.FFFF........FFFF.',
  '..FF....FF....FF..',
  '.......FFFF.......',
  '......FFFFFF......',
  '.....FFFFFFFF.....',
  '....FFFFFFFFFF....',
  '...FFFFFFFFFFFF...',
  '...FFFFFFFFFFFF...',
  '....FFFFFFFFFF....',
  '.....FFFFFFFF.....',
], {});

export class BootSequence {
  constructor(options = {}) {
    this.durationMs = options.durationMs ?? 2600;
    this.messages = options.messages || BOOT_MESSAGES;
    this.checks = options.checks || [];
    this.onDone = options.onDone || null;
    this.onPhase = options.onPhase || null;
    this.phase = BOOT_PHASE.POWER_ON;
    this.startedAt = null;
    this.elapsedMs = 0;
    this.skipped = false;
    this.checkResults = [];
    this.checksRun = false;
    this.progress = 0;
  }

  start(now = 0) {
    this.startedAt = now;
    this.elapsedMs = 0;
    this.progress = 0;
    this.skipped = false;
    this.checksRun = false;
    this.checkResults = [];
    this.setPhase(BOOT_PHASE.POWER_ON);
    return this;
  }

  setPhase(phase) {
    if (this.phase === phase) return;
    this.phase = phase;
    if (this.onPhase) this.onPhase(phase, this);
  }

  get done() {
    return this.phase === BOOT_PHASE.DONE || this.phase === BOOT_PHASE.SKIPPED;
  }

  phaseFor(progress) {
    if (progress < 0.08) return BOOT_PHASE.POWER_ON;
    if (progress < 0.42) return BOOT_PHASE.POST;
    if (progress < 0.68) return BOOT_PHASE.LOGO;
    if (progress < 0.92) return BOOT_PHASE.LOADING;
    if (progress < 1) return BOOT_PHASE.WELCOME;
    return BOOT_PHASE.DONE;
  }

  runChecks() {
    this.checksRun = true;
    this.checkResults = this.checks.map((check) => {
      try {
        const ok = check.run() === true;
        return { name: check.name, ok, detail: ok ? 'OK' : 'FAIL' };
      } catch (error) {
        return { name: check.name, ok: false, detail: String(error.message || error) };
      }
    });
    return this.checkResults;
  }

  tick(now = 0) {
    if (this.done) return this.state();
    if (this.startedAt === null) this.start(now);
    this.elapsedMs = Math.max(0, now - this.startedAt);
    this.progress = Math.min(1, this.elapsedMs / this.durationMs);
    const phase = this.phaseFor(this.progress);
    if (phase === BOOT_PHASE.POST && !this.checksRun) this.runChecks();
    this.setPhase(phase);
    if (phase === BOOT_PHASE.DONE && this.onDone) this.onDone(this);
    return this.state();
  }

  skip(now = 0) {
    if (this.done) return this.state();
    if (!this.checksRun) this.runChecks();
    this.skipped = true;
    this.progress = 1;
    this.elapsedMs = this.startedAt === null ? 0 : Math.max(0, now - this.startedAt);
    this.setPhase(BOOT_PHASE.SKIPPED);
    if (this.onDone) this.onDone(this);
    return this.state();
  }

  visibleMessages() {
    if (this.phase === BOOT_PHASE.POWER_ON) return [];
    const postProgress = Math.min(1, Math.max(0, (this.progress - 0.08) / 0.34));
    const count = Math.floor(postProgress * this.messages.length);
    return this.messages.slice(0, Math.max(this.done ? this.messages.length : 0, count));
  }

  state() {
    return {
      phase: this.phase,
      progress: this.progress,
      elapsedMs: this.elapsedMs,
      skipped: this.skipped,
      done: this.done,
      messages: this.visibleMessages(),
      checks: this.checkResults,
    };
  }

  // Draw the whole boot screen for the current progress. The logo
  // columns rise during the LOGO phase (revealed row by row from the
  // steps up), the progress bar fills during LOADING, and a paw
  // print fades in via dither density during WELCOME.
  render(fb) {
    const { width, height } = fb;
    fb.clear(COLOR.BLACK);
    this.renderStars(fb);
    const logoX = Math.floor((width - TEMPLE_SPRITE.width * 4) / 2);
    const logoY = 56;
    if (this.progress >= 0.3) {
      const reveal = Math.min(1, (this.progress - 0.3) / 0.38);
      const rows = Math.floor(TEMPLE_SPRITE.height * reveal);
      fb.withClip({
        x: 0, y: logoY + (TEMPLE_SPRITE.height - rows) * 4,
        width, height: rows * 4,
      }, () => {
        fb.blitSprite(TEMPLE_SPRITE, logoX, logoY, { scale: 4 });
      });
    }
    if (this.progress >= 0.55) {
      const title = 'TempleOS-paw';
      const titleWidth = textWidth(title, { scale: 3 });
      fb.drawText(title, Math.floor((width - titleWidth) / 2), 212, COLOR.WHITE, { scale: 3 });
      const subtitle = '640x480  -  16 colours  -  one speaker';
      const subWidth = textWidth(subtitle);
      fb.drawText(subtitle, Math.floor((width - subWidth) / 2), 244, COLOR.LIGHT_CYAN);
    }
    this.renderMessages(fb);
    this.renderProgressBar(fb);
    if (this.phase === BOOT_PHASE.WELCOME || this.done) {
      const pawX = Math.floor(width / 2) - PAW_SPRITE.width;
      fb.blitSprite(PAW_SPRITE, pawX, 300, { scale: 2, tint: COLOR.LIGHT_MAGENTA });
    }
    if (!this.done) {
      const hint = 'press any key to skip';
      fb.drawText(
        hint,
        Math.floor((width - textWidth(hint)) / 2),
        height - 24,
        COLOR.DARK_GRAY,
      );
    }
    return fb;
  }

  renderStars(fb) {
    // Deterministic starfield: same sky every boot, twinkle phase
    // derived from elapsed time so it animates without state.
    const twinkle = Math.floor(this.elapsedMs / 240);
    for (let i = 0; i < 90; i += 1) {
      const x = (i * 173 + 41) % fb.width;
      const y = (i * 97 + 13) % fb.height;
      const bright = (i + twinkle) % 5 === 0;
      fb.setPixel(x, y, bright ? COLOR.WHITE : COLOR.DARK_GRAY);
      if (bright) {
        fb.setPixel(x + 1, y, COLOR.LIGHT_GRAY);
        fb.setPixel(x, y + 1, COLOR.LIGHT_GRAY);
      }
    }
  }

  renderMessages(fb) {
    const messages = this.visibleMessages();
    const startY = 336;
    messages.forEach((message, index) => {
      const isLast = index === messages.length - 1 && !this.done;
      fb.drawText(message, 120, startY + index * 11, isLast ? COLOR.LIGHT_GREEN : COLOR.GREEN);
    });
    if (this.checkResults.some((check) => !check.ok)) {
      const failed = this.checkResults.filter((check) => !check.ok);
      fb.drawText(
        `warning: ${failed.map((c) => c.name).join(', ')} check failed`,
        120,
        startY + messages.length * 11 + 4,
        COLOR.YELLOW,
      );
    }
  }

  renderProgressBar(fb) {
    const barWidth = 400;
    const barX = Math.floor((fb.width - barWidth) / 2);
    const barY = fb.height - 56;
    fb.strokeRect(barX - 2, barY - 2, barWidth + 4, 16, COLOR.LIGHT_GRAY);
    const filled = Math.floor(barWidth * this.progress);
    if (filled > 0) {
      fb.gradientRect(barX, barY, filled, 12, COLOR.BLUE, COLOR.LIGHT_CYAN, 'horizontal');
    }
    const percent = `${Math.floor(this.progress * 100)}%`;
    fb.drawText(
      percent,
      Math.floor((fb.width - textWidth(percent)) / 2),
      barY + 2,
      COLOR.WHITE,
    );
  }
}

// Standard POST checks wired to the real subsystems. Each returns a
// boolean; the boot screen reports failures but still boots, like a
// forgiving BIOS.
export function standardBootChecks({ framebuffer, vfs, beeper, input } = {}) {
  const checks = [];
  if (framebuffer) {
    checks.push({
      name: 'display',
      run: () => framebuffer.width === 640
        && framebuffer.height === 480
        && framebuffer.pixels.length === 640 * 480,
    });
  }
  if (vfs) {
    checks.push({
      name: 'vfs',
      run: () => vfs.isDirectory('/') && vfs.usage().quotaBytes > 0,
    });
  }
  if (beeper) {
    checks.push({
      name: 'speaker',
      run: () => typeof beeper.tone === 'function' && beeper.masterVolume >= 0,
    });
  }
  if (input) {
    checks.push({
      name: 'input',
      run: () => input.queue !== undefined && input.pointer !== undefined,
    });
  }
  return checks;
}
