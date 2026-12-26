import { Color } from '../gui/framebuffer.mjs';
import { EventType, Key } from '../gui/events.mjs';
import { Rect } from '../gui/geometry.mjs';
import {
  DesktopApp, SeededRandom, drawButton, drawStatusBar, drawWrapped,
  hashString, isPrintableEvent, seedFromDate, xorshift32,
} from './app.mjs';

export const ORACLE_OPENERS = Object.freeze([
  'the cloud above the temple says that',
  'a small paw on the keyboard writes that',
  'the moon keeps a note that says that',
  'sata andagi whispers from the pocket that',
  'the sleepy terminal blinks and says that',
  'a deer in the boot log murmurs that',
  'the sixteenth color hums that',
  'an old DolDoc page opens itself and says that',
  'the cursor, half asleep, spells out that',
  'a quiet beep from the speaker means that',
  'the snake, circling slowly, knows that',
  'the window that nobody opened shows that',
]);

export const ORACLE_MIDDLES = Object.freeze([
  'today is a good day to walk slowly',
  'the code likes a short nap before it runs',
  'one more andagi will not hurt the compiler',
  'sixteen colors are enough for a whole sky',
  'the bug is only a cloud shaped like a comma',
  'PawLang purrs when nobody hurries it',
  'every boot is a small morning',
  'the cursor blinks because it is sleepy, not broken',
  'the right window is the one you already opened',
  'a saved file is a prayer with a filename',
  'the shortest menu is still a road',
  'waiting is also a kind of work',
  'the temple wakes up one pixel at a time',
  'a quiet fan makes a loud idea easier to hear',
  'the path you need is already in the VFS',
  'even the oracle checks the clock sometimes',
]);

export const ORACLE_ENDINGS = Object.freeze([
  'and that is good news.',
  'then tea, then code.',
  'write it down in DolDoc.',
  'do not wake it before its time.',
  'miau.',
  'so the oracle says.',
  'and the clouds agree.',
  'now press a key, gently.',
  'the rest will find itself.',
  'keep the andagi close.',
]);

export function godWordSentence(seed, counter = 0) {
  let state = ((seed + counter) ^ 0x9e3779b9) >>> 0;
  if (state === 0) state = 0x9e3779b9;
  const rng = new SeededRandom(state);
  const opener = ORACLE_OPENERS[rng.int(0, ORACLE_OPENERS.length - 1)];
  const middle = ORACLE_MIDDLES[rng.int(0, ORACLE_MIDDLES.length - 1)];
  const ending = ORACLE_ENDINGS[rng.int(0, ORACLE_ENDINGS.length - 1)];
  return `${opener} ${middle}, ${ending}`;
}

export class GodWordOracle {
  constructor(seed = seedFromDate()) {
    this.seed = seed >>> 0;
    this.counter = 0;
    this.history = [];
    this.favorites = [];
    this.lastQuestion = '';
  }
  next() {
    const sentence = godWordSentence(this.seed, this.counter);
    this.counter++;
    this.remember('', sentence);
    return sentence;
  }
  ask(question) {
    const text = String(question ?? '').trim();
    this.lastQuestion = text;
    if (!text) return this.next();
    const mixed = (this.seed ^ hashString(text.toLowerCase()) ^ Math.imul(this.counter + 1, 0x85ebca6b)) >>> 0;
    const sentence = godWordSentence(mixed, this.counter);
    this.counter++;
    this.remember(text, sentence);
    return sentence;
  }
  remember(question, sentence) {
    this.history.push({ question, sentence, counter: this.counter - 1 });
    if (this.history.length > 64) this.history.splice(0, this.history.length - 64);
    return sentence;
  }
  latest() {
    return this.history[this.history.length - 1]?.sentence ?? null;
  }
  toggleFavorite(sentence = this.latest()) {
    if (!sentence) return false;
    const index = this.favorites.indexOf(sentence);
    if (index >= 0) {
      this.favorites.splice(index, 1);
      return false;
    }
    this.favorites.push(sentence);
    return true;
  }
  isFavorite(sentence = this.latest()) {
    return !!sentence && this.favorites.includes(sentence);
  }
  reseed(seed) {
    this.seed = seed >>> 0;
    this.counter = 0;
    return this.seed;
  }
  serialize() {
    return {
      seed: this.seed,
      counter: this.counter,
      history: this.history.slice(-16),
      favorites: [...this.favorites],
      lastQuestion: this.lastQuestion,
    };
  }
  restore(data) {
    if (!data) return this;
    this.seed = (data.seed ?? this.seed) >>> 0;
    this.counter = Math.max(0, Math.floor(data.counter ?? 0));
    this.history = Array.isArray(data.history) ? data.history.slice(-64) : [];
    this.favorites = Array.isArray(data.favorites) ? [...data.favorites] : [];
    this.lastQuestion = String(data.lastQuestion ?? '');
    return this;
  }
}

export function createGodWord(seed = seedFromDate()) {
  return new GodWordOracle(seed);
}

export class OracleApp extends DesktopApp {
  constructor(options = {}) {
    super('oracle', 'Oracle', {
      width: 400, height: 300, minWidth: 300, minHeight: 220,
      iconLabel: 'Oracle', iconColor: Color.magenta,
    });
    this.oracle = options.oracle ?? new GodWordOracle(options.seed ?? seedFromDate());
    this.question = '';
    this.sentence = '';
    this.blinkMs = 0;
    this.stars = [];
    const rng = new SeededRandom(0x05a4a);
    for (let i = 0; i < 42; i++) {
      this.stars.push({ x: rng.next(), y: rng.next(), phase: rng.int(0, 3) });
    }
    this.setStatus('ask, or just press space');
  }
  onAttach(ctx) {
    if (ctx?.oracle && ctx.oracle !== this.oracle) this.oracle = ctx.oracle;
    if (!this.sentence) this.ask('');
  }
  ask(question = this.question) {
    this.sentence = this.oracle.ask(question);
    this.setStatus(`god word #${this.oracle.counter} - seed ${this.oracle.seed}`);
    this.ctx?.notify?.('oracle', this.sentence);
    return this.sentence;
  }
  next() {
    this.sentence = this.oracle.next();
    this.setStatus(`god word #${this.oracle.counter} - seed ${this.oracle.seed}`);
    return this.sentence;
  }
  toggleFavorite() {
    const saved = this.oracle.toggleFavorite(this.sentence);
    this.setStatus(saved ? 'kept in favorites' : 'removed from favorites');
    return saved;
  }
  layout(rect) {
    const askButton = new Rect(rect.right - 86, rect.bottom - 46, 78, 24);
    const favButton = new Rect(rect.x + 8, rect.bottom - 46, 86, 24);
    const input = new Rect(rect.x + 8, rect.bottom - 78, rect.width - 16, 22);
    const sky = new Rect(rect.x + 6, rect.y + 6, rect.width - 12, Math.max(60, rect.height - 110));
    return { askButton, favButton, input, sky };
  }
  handleKey(event) {
    if (event.type !== EventType.KeyDown) return false;
    if (event.key === Key.Enter) {
      this.ask(this.question);
      this.question = '';
      return true;
    }
    if (event.key === Key.Backspace) {
      this.question = this.question.slice(0, -1);
      return true;
    }
    if (event.key === ' ' && !this.question) {
      this.next();
      return true;
    }
    if (event.ctrlKey && event.key.toLowerCase() === 'f') {
      this.toggleFavorite();
      return true;
    }
    if (isPrintableEvent(event) && this.question.length < 96) {
      this.question += event.key;
      return true;
    }
    return false;
  }
  handleMouse(event, local, rect) {
    const layout = this.layout(rect);
    const point = { x: rect.x + local.x, y: rect.y + local.y };
    if (event.type === EventType.MouseDown) {
      if (layout.askButton.contains(point.x, point.y)) {
        this.ask(this.question);
        this.question = '';
        return true;
      }
      if (layout.favButton.contains(point.x, point.y)) {
        this.toggleFavorite();
        return true;
      }
      if (layout.sky.contains(point.x, point.y)) {
        this.next();
        return true;
      }
    }
    return false;
  }
  tick(dtMs) {
    this.blinkMs += dtMs;
    return true;
  }
  draw(fb, rect, colors, active) {
    this.beginDraw();
    const layout = this.layout(rect);
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, colors.windowBg);
    fb.fillRect(layout.sky.x, layout.sky.y, layout.sky.width, layout.sky.height, Color.black);
    fb.rect(layout.sky.x, layout.sky.y, layout.sky.width, layout.sky.height, colors.border);
    const blinkPhase = Math.floor(this.blinkMs / 450) % 4;
    for (const star of this.stars) {
      const sx = layout.sky.x + 4 + Math.floor(star.x * Math.max(1, layout.sky.width - 8));
      const sy = layout.sky.y + 4 + Math.floor(star.y * Math.max(1, layout.sky.height - 8));
      const bright = (star.phase + blinkPhase) % 4 === 0;
      fb.setPixel(sx, sy, bright ? Color.white : Color.darkGray);
      if (bright) fb.setPixel(sx + 1, sy, Color.yellow);
    }
    const moonX = layout.sky.right - 34;
    const moonY = layout.sky.y + 24;
    fb.fillCircle(moonX, moonY, 13, Color.yellow);
    fb.fillCircle(moonX + 7, moonY - 4, 11, Color.black);
    fb.drawText(layout.sky.x + 10, layout.sky.y + 8, 'GOD WORD', Color.brightMagenta);
    const maxChars = Math.max(12, Math.floor((layout.sky.width - 24) / 6));
    drawWrapped(fb, layout.sky.x + 12, layout.sky.y + 30, this.sentence, maxChars, colors, {
      color: Color.white, maxLines: 7,
    });
    if (this.oracle.isFavorite(this.sentence)) {
      fb.drawText(layout.sky.x + 10, layout.sky.bottom - 14, '* kept', Color.yellow);
    }
    fb.fillRect(layout.input.x, layout.input.y, layout.input.width, layout.input.height, colors.inputBg);
    fb.bevel(layout.input.x, layout.input.y, layout.input.width, layout.input.height,
      colors.borderLight, colors.borderDark, false);
    const shown = this.question || 'type a question...';
    const inputChars = Math.max(4, Math.floor((layout.input.width - 16) / 6));
    const tail = shown.length > inputChars ? shown.slice(-inputChars) : shown;
    fb.drawText(layout.input.x + 6, layout.input.y + 8, tail,
      this.question ? colors.inputText : colors.placeholder);
    if (active && Math.floor(this.blinkMs / 500) % 2 === 0) {
      const cursorX = layout.input.x + 7 + (this.question ? tail.length * 6 : 0);
      fb.vline(Math.min(cursorX, layout.input.right - 4), layout.input.y + 5, 12, colors.focus);
    }
    drawButton(fb, layout.favButton.x, layout.favButton.y, layout.favButton.width,
      layout.favButton.height, this.oracle.isFavorite(this.sentence) ? 'Unkeep' : 'Keep', colors);
    drawButton(fb, layout.askButton.x, layout.askButton.y, layout.askButton.width,
      layout.askButton.height, 'Ask', colors, { pressed: false });
    this.addRegion('ask', layout.askButton);
    this.addRegion('favorite', layout.favButton);
    this.addRegion('sky', layout.sky);
    drawStatusBar(fb, rect, this.statusText(), colors, `${this.oracle.favorites.length} kept`);
  }
  serialize() {
    return { oracle: this.oracle.serialize(), question: this.question, sentence: this.sentence };
  }
  restore(data) {
    if (!data) return this;
    this.oracle.restore(data.oracle);
    this.question = String(data.question ?? '');
    this.sentence = String(data.sentence ?? this.oracle.latest() ?? '');
    return this;
  }
}

export { xorshift32 };
