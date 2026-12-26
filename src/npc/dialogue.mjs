// Dialogue: a small grammar engine for generated speech, plus a
// condition-gated dialogue tree with per-NPC conversation memory.
// Lines are composed from fragments by rule, never picked from a
// giant canned table.

import { clamp } from './rng.mjs';
import { reputationTier } from './reputation.mjs';

export class Grammar {
  constructor(rules = {}) {
    this.rules = new Map();
    for (const [name, alternatives] of Object.entries(rules)) {
      this.define(name, alternatives);
    }
  }

  define(name, alternatives) {
    const normalized = alternatives.map((alt) => (
      typeof alt === 'string' ? { text: alt, weight: 1 } : alt
    ));
    this.rules.set(name, normalized);
    return this;
  }

  has(name) {
    return this.rules.has(name);
  }

  expand(template, rng, variables = {}, depth = 0) {
    if (depth > 12) return template;
    return template.replace(/\{([a-zA-Z0-9_-]+)\}/g, (match, name) => {
      if (name in variables) return String(variables[name]);
      const alternatives = this.rules.get(name);
      if (!alternatives) return match;
      const chosen = rng.pickWeighted(
        alternatives.map((alt) => ({ value: alt.text, weight: alt.weight ?? 1 })),
      );
      return this.expand(chosen, rng, variables, depth + 1);
    });
  }

  generate(ruleName, rng, variables = {}) {
    return this.expand(`{${ruleName}}`, rng, variables);
  }
}

export function villageGrammar() {
  const grammar = new Grammar();
  grammar.define('greeting-warm', [
    'ah, {playerName}! {warm-aside}',
    '{playerName}, good to see you. {warm-aside}',
    'there you are, {playerName}. {warm-aside}',
  ]);
  grammar.define('warm-aside', [
    'the {landmark} looks fine today, does it not?',
    'i saved you the good {goods}, just in case.',
    'come, stand out of the {weather-noun} a while.',
    'your last visit is still talked about, kindly.',
  ]);
  grammar.define('greeting-neutral', [
    '{time-greeting}. {neutral-aside}',
    'oh. {time-greeting}, {playerName}.',
    '{time-greeting}. need something from a {profession}?',
  ]);
  grammar.define('neutral-aside', [
    'mind the {landmark}, it is slick today.',
    'trade is {trade-mood} lately.',
    'the bell rang {bell-count} times this morning.',
  ]);
  grammar.define('greeting-wary', [
    'you again. {wary-aside}',
    '{time-greeting}. keep your hands where i see them.',
    'hm. what is it this time, {playerName}?',
  ]);
  grammar.define('wary-aside', [
    'folk have been talking, you know.',
    'i have not forgotten. neither has the village.',
    'state your business plainly.',
  ]);
  grammar.define('time-greeting', [
    'good morning', 'good day', 'good evening', 'well met',
  ]);
  grammar.define('landmark', [
    'stone well', 'old bridge', 'paw plaza', 'bell shrine', 'wheat fields',
  ]);
  grammar.define('goods', [
    'sata andagi', 'rye loaf', 'berry basket', 'honey jar', 'cheese wheel',
  ]);
  grammar.define('weather-noun', ['wind', 'drizzle', 'sun', 'dust']);
  grammar.define('trade-mood', ['slow', 'brisk', 'strange', 'honest enough']);
  grammar.define('bell-count', ['twice', 'three times', 'once, late']);
  grammar.define('rumor-open', [
    'did you hear?', 'between us,', 'the plaza says', 'my cousin swears',
  ]);
  grammar.define('rumor-body', [
    'the {landmark} hums on quiet nights',
    'someone left {goods} on the shrine steps again',
    'prices for {goods} will climb before the festival',
    'a fox with a bell collar watches the fields at dawn',
    'the river gave back a pearl last week',
    '{npcName} has been working past bell-time again',
  ]);
  grammar.define('farewell', [
    'walk soft, {playerName}.',
    'mind the path home.',
    'the bell keep you.',
    'come back when the {landmark} is quiet.',
  ]);
  grammar.define('work-talk', [
    'a {profession} learns patience from {material}.',
    'my hands know {material} better than my head does.',
    'level {level} at this trade, and still the {material} surprises me.',
    'work is {trade-mood}, but the village eats, so i work.',
  ]);
  grammar.define('material', [
    'oak', 'iron', 'wool', 'stone', 'wheat', 'paper', 'herbs', 'clay',
  ]);
  grammar.define('need-talk', [
    { text: 'my stomach is composing complaints.', weight: 1 },
    { text: 'sleep first, philosophy later.', weight: 1 },
    { text: 'it is good just to talk to someone.', weight: 1 },
  ]);
  grammar.define('quest-offer', [
    'could you {questVerb} for me, {playerName}? i will pay {reward} pawmarks.',
    'i need help: {questVerb}. {reward} pawmarks in it for you.',
    'the village would thank you to {questVerb}. {reward} pawmarks, fair and square.',
  ]);
  grammar.define('quest-thanks', [
    'you did it! the village owes you, {playerName}.',
    'fine work. take these {reward} pawmarks with my thanks.',
    'the bell will ring kindly for you tonight.',
  ]);
  return grammar;
}

export function timeGreeting(hour) {
  if (hour < 5) return 'up late';
  if (hour < 12) return 'good morning';
  if (hour < 18) return 'good day';
  return 'good evening';
}

export function evaluateCondition(condition, context) {
  if (!condition) return true;
  if (Array.isArray(condition.all)) {
    return condition.all.every((c) => evaluateCondition(c, context));
  }
  if (Array.isArray(condition.any)) {
    return condition.any.some((c) => evaluateCondition(c, context));
  }
  if (condition.not) return !evaluateCondition(condition.not, context);
  if (condition.minReputation !== undefined) {
    return (context.reputation ?? 0) >= condition.minReputation;
  }
  if (condition.maxReputation !== undefined) {
    return (context.reputation ?? 0) <= condition.maxReputation;
  }
  if (condition.hourBetween) {
    const [from, to] = condition.hourBetween;
    const hour = context.hour ?? 12;
    return from <= to ? (hour >= from && hour < to) : (hour >= from || hour < to);
  }
  if (condition.profession) return context.profession === condition.profession;
  if (condition.questState) {
    const state = context.questStates?.[condition.questState.id];
    return state === condition.questState.is;
  }
  if (condition.flag) {
    return Boolean(context.flags?.[condition.flag]) === (condition.is ?? true);
  }
  if (condition.minLevel !== undefined) {
    return (context.npcLevel ?? 1) >= condition.minLevel;
  }
  if (condition.mood) return context.mood === condition.mood;
  if (condition.weather) return context.weather === condition.weather;
  if (condition.minFamiliarity !== undefined) {
    return (context.familiarity ?? 0) >= condition.minFamiliarity;
  }
  return true;
}

export class DialogueTree {
  constructor(nodes) {
    this.nodes = new Map();
    for (const node of nodes) this.nodes.set(node.id, node);
    if (!this.nodes.has('start')) throw new Error('dialogue tree needs a start node');
  }

  node(id) {
    return this.nodes.get(id) ?? null;
  }

  availableOptions(nodeId, context) {
    const node = this.node(nodeId);
    if (!node) return [];
    return (node.options ?? []).filter(
      (option) => evaluateCondition(option.condition, context),
    );
  }

  validate() {
    const problems = [];
    for (const node of this.nodes.values()) {
      for (const option of node.options ?? []) {
        if (option.next && !this.nodes.has(option.next)) {
          problems.push(`${node.id} -> missing ${option.next}`);
        }
      }
    }
    return problems;
  }
}

export function defaultDialogueTree() {
  return new DialogueTree([
    {
      id: 'start',
      options: [
        { id: 'ask-work', label: 'Ask about their work', next: 'work' },
        { id: 'ask-rumor', label: 'Ask for village news', next: 'rumor' },
        {
          id: 'ask-quest', label: 'Ask if they need help', next: 'quest',
          condition: { minReputation: -20 },
        },
        {
          id: 'ask-secret', label: 'Ask about the humming well', next: 'secret',
          condition: {
            all: [{ minReputation: 25 }, { hourBetween: [18, 5] }],
          },
        },
        {
          id: 'apologize', label: 'Apologize for past trouble', next: 'apology',
          condition: { maxReputation: -12 },
        },
        { id: 'trade', label: 'Trade', next: 'trade', effect: { openTrade: true } },
        { id: 'leave', label: 'Farewell', next: 'end' },
      ],
    },
    { id: 'work', options: [{ id: 'back', label: 'Back', next: 'start' }] },
    { id: 'rumor', options: [{ id: 'back', label: 'Back', next: 'start' }] },
    {
      id: 'quest',
      options: [
        { id: 'accept-quest', label: 'Accept the task', next: 'end', effect: { acceptQuest: true } },
        { id: 'decline-quest', label: 'Not today', next: 'start' },
      ],
    },
    { id: 'secret', options: [{ id: 'back', label: 'Back', next: 'start' }] },
    {
      id: 'apology',
      options: [
        { id: 'mean-it', label: 'Mean it', next: 'start', effect: { reputation: 6 } },
      ],
    },
    { id: 'trade', options: [{ id: 'back', label: 'Back', next: 'start' }] },
    { id: 'end', options: [] },
  ]);
}

export class ConversationMemory {
  constructor() {
    this.byNpc = new Map();
  }

  record(npcId, tick, topic) {
    let entry = this.byNpc.get(npcId);
    if (!entry) {
      entry = { count: 0, firstTick: tick, lastTick: tick, topics: new Map() };
      this.byNpc.set(npcId, entry);
    }
    entry.count += 1;
    entry.lastTick = tick;
    entry.topics.set(topic, (entry.topics.get(topic) ?? 0) + 1);
    return entry;
  }

  entryFor(npcId) {
    return this.byNpc.get(npcId) ?? null;
  }

  knowsPlayer(npcId) {
    return (this.byNpc.get(npcId)?.count ?? 0) > 0;
  }

  favoriteTopic(npcId) {
    const entry = this.byNpc.get(npcId);
    if (!entry) return null;
    let best = null;
    for (const [topic, count] of entry.topics) {
      if (!best || count > best.count) best = { topic, count };
    }
    return best;
  }

  ticksSinceTalk(npcId, tick) {
    const entry = this.byNpc.get(npcId);
    return entry ? tick - entry.lastTick : Infinity;
  }
}

export class DialogueSession {
  constructor(spec) {
    this.npc = spec.npc;
    this.player = spec.player;
    this.grammar = spec.grammar ?? villageGrammar();
    this.tree = spec.tree ?? defaultDialogueTree();
    this.reputation = spec.reputation;
    this.memory = spec.memory ?? new ConversationMemory();
    this.rng = spec.rng;
    this.tick = spec.tick ?? 0;
    this.hour = spec.hour ?? 12;
    this.weather = spec.weather ?? 'clear';
    this.flags = spec.flags ?? {};
    this.questStates = spec.questStates ?? {};
    this.nodeId = 'start';
    this.history = [];
    this.effects = [];
    this.opened = false;
  }

  context() {
    return {
      reputation: this.reputation?.opinionOf(this.npc.id) ?? 0,
      familiarity: this.reputation?.familiarityOf(this.npc.id) ?? 0,
      hour: this.hour,
      profession: this.npc.profession,
      npcLevel: this.npc.level,
      mood: this.npc.moodLabel(),
      weather: this.weather,
      flags: this.flags,
      questStates: this.questStates,
    };
  }

  variables(extra = {}) {
    return {
      playerName: this.player.name ?? 'traveller',
      npcName: this.npc.name,
      profession: this.npc.profession,
      level: this.npc.level,
      'time-greeting': timeGreeting(this.hour),
      ...extra,
    };
  }

  greeting() {
    const score = this.reputation?.opinionOf(this.npc.id) ?? 0;
    const known = this.memory.knowsPlayer(this.npc.id);
    let rule = 'greeting-neutral';
    if (score >= 18) rule = 'greeting-warm';
    else if (score <= -14) rule = 'greeting-wary';
    let line = this.grammar.generate(rule, this.rng, this.variables());
    if (!known && score > -14) {
      line = `${line} i do not think we have met; i am ${this.npc.name}, ${this.npc.profession}.`;
    } else if (known && this.memory.ticksSinceTalk(this.npc.id, this.tick) > 2880) {
      line = `${line} it has been a while.`;
    }
    if (this.npc.needs.hunger > 78) {
      line = `${line} ${this.grammar.generate('need-talk', this.rng, this.variables())}`;
    }
    this.opened = true;
    this.history.push({ speaker: this.npc.id, line });
    this.memory.record(this.npc.id, this.tick, 'greeting');
    this.npc.rememberTopic('greeting', this.tick);
    return line;
  }

  lineForNode(nodeId, extra = {}) {
    const vars = this.variables(extra);
    switch (nodeId) {
      case 'work':
        return this.grammar.generate('work-talk', this.rng, vars);
      case 'rumor':
        return `${this.grammar.generate('rumor-open', this.rng, vars)} `
          + `${this.grammar.generate('rumor-body', this.rng, vars)}.`;
      case 'quest':
        return this.grammar.generate('quest-offer', this.rng, vars);
      case 'secret':
        return 'the well hums because the bell rope runs through old stone. '
          + 'that is the whole secret, and somehow not.';
      case 'apology':
        return 'hm. words are cheap, but yours sound... counted. we will see.';
      case 'trade':
        return `a ${this.npc.profession} keeps fair prices. mostly. look.`;
      case 'end':
        return this.grammar.generate('farewell', this.rng, vars);
      default:
        return this.grammar.generate('greeting-neutral', this.rng, vars);
    }
  }

  options() {
    return this.tree.availableOptions(this.nodeId, this.context())
      .map((option) => ({ id: option.id, label: option.label }));
  }

  choose(optionId, extra = {}) {
    const available = this.tree.availableOptions(this.nodeId, this.context());
    const option = available.find((o) => o.id === optionId);
    if (!option) {
      return { ok: false, reason: 'option-unavailable', options: this.options() };
    }
    this.history.push({ speaker: 'player', line: option.label });
    if (option.effect) {
      this.effects.push(option.effect);
      if (option.effect.reputation && this.reputation) {
        this.reputation.adjust(this.npc.id, option.effect.reputation, this.tick, 'dialogue');
      }
    }
    this.nodeId = option.next ?? 'end';
    const line = this.lineForNode(this.nodeId, extra);
    this.history.push({ speaker: this.npc.id, line });
    this.memory.record(this.npc.id, this.tick, this.nodeId);
    this.npc.rememberTopic(this.nodeId, this.tick);
    if (this.reputation) {
      this.reputation.adjust(this.npc.id, 0.4, this.tick, 'conversation');
    }
    return {
      ok: true,
      line,
      nodeId: this.nodeId,
      options: this.options(),
      effects: this.effects,
      ended: this.nodeId === 'end',
      tier: reputationTier(this.reputation?.opinionOf(this.npc.id) ?? 0),
    };
  }

  smallTalk() {
    const topic = this.rng.pick(['rumor', 'work', 'weather']);
    if (topic === 'weather') {
      const lines = {
        clear: 'clear sky. the fields approve.',
        rain: 'rain again. the paths will be soup by bell-time.',
        wind: 'wind from the river today. hats beware.',
        snow: 'snow hushes the whole village, even the bell.',
      };
      return lines[this.weather] ?? lines.clear;
    }
    return this.lineForNode(topic);
  }
}

export function moodAdjustedPriceFactor(npc) {
  return clamp(1.12 - npc.needs.morale / 400, 0.85, 1.15);
}
