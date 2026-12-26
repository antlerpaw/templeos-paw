export const QUESTS = Object.freeze({
  boar_problem: {
    id: "boar_problem",
    name: "Boar Problem",
    minLevel: 1,
    objectives: [{ type: "kill", target: "meadow_boar", count: 5 }],
    rewards: { xp: 220, copper: 450, items: [{ itemId: "health_potion", count: 2 }] },
    prerequisite: null,
  },
  goblin_ears: {
    id: "goblin_ears",
    name: "Goblin Ears",
    minLevel: 3,
    objectives: [{ type: "collect", target: "goblin_ear", count: 8 }],
    rewards: { xp: 520, copper: 900, items: [{ itemId: "iron_sword", count: 1 }] },
    prerequisite: "boar_problem",
  },
  herb_gathering: {
    id: "herb_gathering",
    name: "Herb Gathering",
    minLevel: 1,
    objectives: [{ type: "collect", target: "herb", count: 10 }],
    rewards: { xp: 180, copper: 300, items: [] },
    prerequisite: null,
  },
  wolf_cull: {
    id: "wolf_cull",
    name: "Wolf Cull",
    minLevel: 4,
    objectives: [
      { type: "kill", target: "field_wolf", count: 6 },
      { type: "collect", target: "wolf_pelt", count: 4 },
    ],
    rewards: { xp: 700, copper: 1200, items: [{ itemId: "leather_armor", count: 1 }] },
    prerequisite: null,
  },
  troll_slayer: {
    id: "troll_slayer",
    name: "Troll Slayer",
    minLevel: 12,
    objectives: [{ type: "kill", target: "cave_troll", count: 2 }],
    rewards: { xp: 2400, copper: 5000, items: [{ itemId: "mithril_ore", count: 3 }] },
    prerequisite: "goblin_ears",
  },
  explore_coast: {
    id: "explore_coast",
    name: "Explore the Coast",
    minLevel: 2,
    objectives: [{ type: "explore", target: "coast", count: 3 }],
    rewards: { xp: 300, copper: 500, items: [] },
    prerequisite: null,
  },
  daily_hunt: {
    id: "daily_hunt",
    name: "Daily Hunt",
    minLevel: 5,
    objectives: [{ type: "kill", target: "any", count: 15 }],
    rewards: { xp: 900, copper: 2000, items: [] },
    prerequisite: null,
    repeatable: true,
    repeatCooldownTicks: 24 * 60 * 60 * 20,
  },
});
export function getQuest(questId) {
  const quest = QUESTS[questId];
  if (!quest) {
    throw new RangeError(`unknown quest ${questId}`);
  }
  return quest;
}
export class QuestLog {
  constructor(playerId) {
    this.playerId = playerId;
    this.active = new Map();
    this.completed = new Map();
  }
  canAccept(questId, playerLevel, tick) {
    const quest = getQuest(questId);
    if (this.active.has(questId)) {
      return { ok: false, reason: "already_active" };
    }
    if (playerLevel < quest.minLevel) {
      return { ok: false, reason: "level_too_low", needed: quest.minLevel };
    }
    if (quest.prerequisite && !this.completed.has(quest.prerequisite)) {
      return { ok: false, reason: "prerequisite_missing", prerequisite: quest.prerequisite };
    }
    if (this.completed.has(questId)) {
      if (!quest.repeatable) {
        return { ok: false, reason: "already_completed" };
      }
      const lastCompleted = this.completed.get(questId);
      if (tick - lastCompleted < (quest.repeatCooldownTicks || 0)) {
        return { ok: false, reason: "repeat_cooldown", readyAt: lastCompleted + quest.repeatCooldownTicks };
      }
    }
    return { ok: true, quest };
  }
  accept(questId, playerLevel, tick) {
    const check = this.canAccept(questId, playerLevel, tick);
    if (!check.ok) {
      return check;
    }
    const quest = check.quest;
    this.active.set(questId, {
      questId,
      acceptedTick: tick,
      progress: quest.objectives.map(() => 0),
    });
    return { ok: true, questId };
  }
  recordEvent(type, target, amount = 1) {
    const updates = [];
    for (const entry of this.active.values()) {
      const quest = getQuest(entry.questId);
      quest.objectives.forEach((objective, index) => {
        if (objective.type !== type) {
          return;
        }
        if (objective.target !== target && objective.target !== "any") {
          return;
        }
        const before = entry.progress[index];
        entry.progress[index] = Math.min(objective.count, before + amount);
        if (entry.progress[index] !== before) {
          updates.push({
            questId: entry.questId,
            objectiveIndex: index,
            progress: entry.progress[index],
            needed: objective.count,
            objectiveComplete: entry.progress[index] >= objective.count,
          });
        }
      });
    }
    return updates;
  }
  isComplete(questId) {
    const entry = this.active.get(questId);
    if (!entry) {
      return false;
    }
    const quest = getQuest(questId);
    return quest.objectives.every((objective, index) => entry.progress[index] >= objective.count);
  }
  progressOf(questId) {
    const entry = this.active.get(questId);
    if (!entry) {
      return null;
    }
    const quest = getQuest(questId);
    return quest.objectives.map((objective, index) => ({
      type: objective.type,
      target: objective.target,
      progress: entry.progress[index],
      needed: objective.count,
    }));
  }
  abandon(questId) {
    return this.active.delete(questId);
  }
  turnIn(questId, tick, inventory, wallet) {
    if (!this.active.has(questId)) {
      return { ok: false, reason: "not_active" };
    }
    if (!this.isComplete(questId)) {
      return { ok: false, reason: "not_complete", progress: this.progressOf(questId) };
    }
    const quest = getQuest(questId);
    for (const objective of quest.objectives) {
      if (objective.type === "collect" && inventory) {
        const removed = inventory.remove(objective.target, objective.count);
        if (!removed.ok) {
          return { ok: false, reason: "missing_collect_items", target: objective.target };
        }
      }
    }
    if (inventory) {
      for (const rewardItem of quest.rewards.items) {
        const added = inventory.add(rewardItem.itemId, rewardItem.count);
        if (!added.ok) {
          return { ok: false, reason: "inventory_full_for_reward" };
        }
      }
    }
    if (wallet) {
      wallet.add(quest.rewards.copper);
    }
    this.active.delete(questId);
    this.completed.set(questId, tick);
    return { ok: true, rewards: quest.rewards };
  }
  availableQuests(playerLevel, tick) {
    return Object.keys(QUESTS).filter((questId) => this.canAccept(questId, playerLevel, tick).ok);
  }
  serialize() {
    return {
      playerId: this.playerId,
      active: [...this.active.values()].map((entry) => ({ ...entry, progress: [...entry.progress] })),
      completed: [...this.completed.entries()],
    };
  }
  static deserialize(data) {
    const log = new QuestLog(data.playerId);
    for (const entry of data.active || []) {
      log.active.set(entry.questId, { ...entry, progress: [...entry.progress] });
    }
    for (const [questId, tick] of data.completed || []) {
      log.completed.set(questId, tick);
    }
    return log;
  }
}
export class Party {
  constructor(id, leaderId) {
    this.id = id;
    this.leaderId = leaderId;
    this.members = [leaderId];
    this.maxSize = 5;
    this.lootMode = "round_robin";
    this.lootCursor = 0;
    this.invites = new Map();
  }
  invite(playerId, tick, expiresInTicks = 1200) {
    if (this.members.includes(playerId)) {
      return { ok: false, reason: "already_member" };
    }
    if (this.members.length >= this.maxSize) {
      return { ok: false, reason: "party_full" };
    }
    this.invites.set(playerId, tick + expiresInTicks);
    return { ok: true, expiresTick: tick + expiresInTicks };
  }
  acceptInvite(playerId, tick) {
    const expires = this.invites.get(playerId);
    if (expires === undefined) {
      return { ok: false, reason: "no_invite" };
    }
    if (tick > expires) {
      this.invites.delete(playerId);
      return { ok: false, reason: "invite_expired" };
    }
    if (this.members.length >= this.maxSize) {
      return { ok: false, reason: "party_full" };
    }
    this.invites.delete(playerId);
    this.members.push(playerId);
    return { ok: true, members: [...this.members] };
  }
  declineInvite(playerId) {
    return this.invites.delete(playerId);
  }
  leave(playerId) {
    const index = this.members.indexOf(playerId);
    if (index === -1) {
      return { ok: false, reason: "not_member" };
    }
    this.members.splice(index, 1);
    if (this.members.length === 0) {
      this.leaderId = null;
      return { ok: true, disbanded: true };
    }
    if (this.leaderId === playerId) {
      this.leaderId = this.members[0];
    }
    return { ok: true, disbanded: false, leaderId: this.leaderId };
  }
  kick(requesterId, playerId) {
    if (requesterId !== this.leaderId) {
      return { ok: false, reason: "not_leader" };
    }
    if (playerId === this.leaderId) {
      return { ok: false, reason: "cannot_kick_leader" };
    }
    return this.leave(playerId);
  }
  promote(requesterId, playerId) {
    if (requesterId !== this.leaderId) {
      return { ok: false, reason: "not_leader" };
    }
    if (!this.members.includes(playerId)) {
      return { ok: false, reason: "not_member" };
    }
    this.leaderId = playerId;
    return { ok: true, leaderId: playerId };
  }
  setLootMode(requesterId, mode) {
    if (requesterId !== this.leaderId) {
      return { ok: false, reason: "not_leader" };
    }
    if (!["round_robin", "free_for_all", "master_loot", "need_greed"].includes(mode)) {
      return { ok: false, reason: "invalid_mode" };
    }
    this.lootMode = mode;
    return { ok: true, mode };
  }
  nextLootRecipient() {
    if (this.members.length === 0) {
      return null;
    }
    if (this.lootMode === "master_loot") {
      return this.leaderId;
    }
    const recipient = this.members[this.lootCursor % this.members.length];
    this.lootCursor++;
    return recipient;
  }
  splitExperience(totalXp, memberLevels) {
    const shares = new Map();
    const present = this.members.filter((id) => memberLevels.has(id));
    if (present.length === 0) {
      return shares;
    }
    const groupBonus = 1 + (present.length - 1) * 0.08;
    const totalLevels = present.reduce((sum, id) => sum + memberLevels.get(id), 0);
    for (const id of present) {
      const share = Math.floor(totalXp * groupBonus * (memberLevels.get(id) / totalLevels));
      shares.set(id, Math.max(1, share));
    }
    return shares;
  }
  splitGold(totalCopper) {
    const shares = new Map();
    if (this.members.length === 0) {
      return shares;
    }
    const base = Math.floor(totalCopper / this.members.length);
    let remainder = totalCopper - base * this.members.length;
    for (const id of this.members) {
      const extra = remainder > 0 ? 1 : 0;
      remainder -= extra;
      shares.set(id, base + extra);
    }
    return shares;
  }
}
export class PartyManager {
  constructor() {
    this.parties = new Map();
    this.playerParty = new Map();
    this.nextPartyId = 1;
  }
  createParty(leaderId) {
    if (this.playerParty.has(leaderId)) {
      return { ok: false, reason: "already_in_party" };
    }
    const id = this.nextPartyId++;
    const party = new Party(id, leaderId);
    this.parties.set(id, party);
    this.playerParty.set(leaderId, id);
    return { ok: true, party };
  }
  partyOf(playerId) {
    const id = this.playerParty.get(playerId);
    return id === undefined ? null : this.parties.get(id);
  }
  invite(leaderId, playerId, tick) {
    const party = this.partyOf(leaderId);
    if (!party) {
      return { ok: false, reason: "no_party" };
    }
    if (party.leaderId !== leaderId) {
      return { ok: false, reason: "not_leader" };
    }
    if (this.playerParty.has(playerId)) {
      return { ok: false, reason: "already_in_party" };
    }
    return party.invite(playerId, tick);
  }
  acceptInvite(playerId, partyId, tick) {
    const party = this.parties.get(partyId);
    if (!party) {
      return { ok: false, reason: "party_missing" };
    }
    if (this.playerParty.has(playerId)) {
      return { ok: false, reason: "already_in_party" };
    }
    const result = party.acceptInvite(playerId, tick);
    if (result.ok) {
      this.playerParty.set(playerId, partyId);
    }
    return result;
  }
  leave(playerId) {
    const party = this.partyOf(playerId);
    if (!party) {
      return { ok: false, reason: "no_party" };
    }
    const result = party.leave(playerId);
    this.playerParty.delete(playerId);
    if (result.disbanded) {
      this.parties.delete(party.id);
    }
    return result;
  }
}
export const GUILD_RANKS = Object.freeze(["recruit", "member", "veteran", "officer", "guild_master"]);
export class Guild {
  constructor(id, name, founderId) {
    this.id = id;
    this.name = name;
    this.members = new Map([[founderId, { rank: "guild_master", joinedTick: 0, contribution: 0 }]]);
    this.bankCopper = 0;
    this.bankItems = new Map();
    this.motd = "";
    this.level = 1;
    this.experience = 0;
    this.invites = new Set();
    this.taxRate = 0.02;
  }
  rankIndex(rank) {
    return GUILD_RANKS.indexOf(rank);
  }
  hasPermission(playerId, minimumRank) {
    const member = this.members.get(playerId);
    if (!member) {
      return false;
    }
    return this.rankIndex(member.rank) >= this.rankIndex(minimumRank);
  }
  invite(requesterId, playerId) {
    if (!this.hasPermission(requesterId, "officer")) {
      return { ok: false, reason: "no_permission" };
    }
    if (this.members.has(playerId)) {
      return { ok: false, reason: "already_member" };
    }
    this.invites.add(playerId);
    return { ok: true };
  }
  acceptInvite(playerId, tick) {
    if (!this.invites.has(playerId)) {
      return { ok: false, reason: "no_invite" };
    }
    this.invites.delete(playerId);
    this.members.set(playerId, { rank: "recruit", joinedTick: tick, contribution: 0 });
    return { ok: true, rank: "recruit" };
  }
  promote(requesterId, playerId) {
    if (!this.hasPermission(requesterId, "officer")) {
      return { ok: false, reason: "no_permission" };
    }
    const member = this.members.get(playerId);
    if (!member) {
      return { ok: false, reason: "not_member" };
    }
    const currentIndex = this.rankIndex(member.rank);
    const requester = this.members.get(requesterId);
    if (currentIndex + 1 >= this.rankIndex(requester.rank) && requester.rank !== "guild_master") {
      return { ok: false, reason: "cannot_promote_to_own_rank" };
    }
    if (currentIndex >= GUILD_RANKS.length - 2) {
      return { ok: false, reason: "max_rank" };
    }
    member.rank = GUILD_RANKS[currentIndex + 1];
    return { ok: true, rank: member.rank };
  }
  demote(requesterId, playerId) {
    if (!this.hasPermission(requesterId, "officer")) {
      return { ok: false, reason: "no_permission" };
    }
    const member = this.members.get(playerId);
    if (!member || member.rank === "guild_master") {
      return { ok: false, reason: "cannot_demote" };
    }
    const currentIndex = this.rankIndex(member.rank);
    if (currentIndex === 0) {
      return { ok: false, reason: "min_rank" };
    }
    member.rank = GUILD_RANKS[currentIndex - 1];
    return { ok: true, rank: member.rank };
  }
  kick(requesterId, playerId) {
    if (!this.hasPermission(requesterId, "officer")) {
      return { ok: false, reason: "no_permission" };
    }
    const member = this.members.get(playerId);
    if (!member) {
      return { ok: false, reason: "not_member" };
    }
    if (member.rank === "guild_master") {
      return { ok: false, reason: "cannot_kick_guild_master" };
    }
    this.members.delete(playerId);
    return { ok: true };
  }
  leave(playerId) {
    const member = this.members.get(playerId);
    if (!member) {
      return { ok: false, reason: "not_member" };
    }
    if (member.rank === "guild_master" && this.members.size > 1) {
      return { ok: false, reason: "transfer_leadership_first" };
    }
    this.members.delete(playerId);
    return { ok: true, disbanded: this.members.size === 0 };
  }
  transferLeadership(currentLeaderId, newLeaderId) {
    const leader = this.members.get(currentLeaderId);
    const successor = this.members.get(newLeaderId);
    if (!leader || leader.rank !== "guild_master") {
      return { ok: false, reason: "not_guild_master" };
    }
    if (!successor) {
      return { ok: false, reason: "successor_not_member" };
    }
    leader.rank = "officer";
    successor.rank = "guild_master";
    return { ok: true };
  }
  depositGold(playerId, wallet, copper) {
    if (!this.members.has(playerId)) {
      return { ok: false, reason: "not_member" };
    }
    const spent = wallet.spend(copper);
    if (!spent.ok) {
      return spent;
    }
    this.bankCopper += copper;
    this.members.get(playerId).contribution += copper;
    return { ok: true, bankCopper: this.bankCopper };
  }
  withdrawGold(playerId, wallet, copper) {
    if (!this.hasPermission(playerId, "veteran")) {
      return { ok: false, reason: "no_permission" };
    }
    if (this.bankCopper < copper) {
      return { ok: false, reason: "insufficient_bank_funds" };
    }
    this.bankCopper -= copper;
    wallet.add(copper);
    return { ok: true, bankCopper: this.bankCopper };
  }
  depositItem(playerId, inventory, itemId, count) {
    if (!this.members.has(playerId)) {
      return { ok: false, reason: "not_member" };
    }
    const removed = inventory.remove(itemId, count);
    if (!removed.ok) {
      return removed;
    }
    this.bankItems.set(itemId, (this.bankItems.get(itemId) || 0) + count);
    return { ok: true, bankCount: this.bankItems.get(itemId) };
  }
  withdrawItem(playerId, inventory, itemId, count) {
    if (!this.hasPermission(playerId, "member")) {
      return { ok: false, reason: "no_permission" };
    }
    const available = this.bankItems.get(itemId) || 0;
    if (available < count) {
      return { ok: false, reason: "not_enough_in_bank", available };
    }
    const added = inventory.add(itemId, count);
    if (!added.ok) {
      return added;
    }
    this.bankItems.set(itemId, available - count);
    return { ok: true };
  }
  addExperience(amount) {
    this.experience += amount;
    let leveledUp = false;
    while (this.experience >= this.level * 10000 && this.level < 25) {
      this.experience -= this.level * 10000;
      this.level++;
      leveledUp = true;
    }
    return { level: this.level, experience: this.experience, leveledUp };
  }
  collectTax(playerId, lootCopper) {
    if (!this.members.has(playerId)) {
      return { tax: 0, net: lootCopper };
    }
    const tax = Math.floor(lootCopper * this.taxRate);
    this.bankCopper += tax;
    this.members.get(playerId).contribution += tax;
    return { tax, net: lootCopper - tax };
  }
  setMotd(requesterId, motd) {
    if (!this.hasPermission(requesterId, "officer")) {
      return { ok: false, reason: "no_permission" };
    }
    this.motd = String(motd).slice(0, 200);
    return { ok: true, motd: this.motd };
  }
  roster() {
    return [...this.members.entries()].map(([playerId, info]) => ({ playerId, ...info }));
  }
}
export class ChatSystem {
  constructor(options = {}) {
    this.channels = new Map();
    this.historyLimit = options.historyLimit ?? 100;
    this.maxMessageLength = options.maxMessageLength ?? 240;
    this.rateLimitPerMinute = options.rateLimitPerMinute ?? 30;
    this.mutedUntil = new Map();
    this.blocked = new Map();
    this.messageTimes = new Map();
    this.nextMessageId = 1;
    for (const name of ["world", "trade", "help", "guild", "party", "local", "whisper"]) {
      this.channels.set(name, []);
    }
  }
  createChannel(name) {
    if (this.channels.has(name)) {
      return false;
    }
    this.channels.set(name, []);
    return true;
  }
  mute(playerId, untilTick) {
    this.mutedUntil.set(playerId, untilTick);
  }
  isMuted(playerId, tick) {
    return (this.mutedUntil.get(playerId) || 0) > tick;
  }
  block(playerId, blockedId) {
    if (!this.blocked.has(playerId)) {
      this.blocked.set(playerId, new Set());
    }
    this.blocked.get(playerId).add(blockedId);
  }
  unblock(playerId, blockedId) {
    this.blocked.get(playerId)?.delete(blockedId);
  }
  isBlocked(playerId, senderId) {
    return this.blocked.get(playerId)?.has(senderId) ?? false;
  }
  filterProfanity(text) {
    const bannedWords = ["badword", "spamlink", "goldfarm"];
    let filtered = text;
    let hits = 0;
    for (const word of bannedWords) {
      const pattern = new RegExp(word, "gi");
      filtered = filtered.replace(pattern, () => {
        hits++;
        return "*".repeat(word.length);
      });
    }
    return { text: filtered, hits };
  }
  checkRateLimit(playerId, tick, ticksPerSecond = 20) {
    const windowTicks = ticksPerSecond * 60;
    const times = (this.messageTimes.get(playerId) || []).filter((t) => tick - t < windowTicks);
    this.messageTimes.set(playerId, times);
    return times.length < this.rateLimitPerMinute;
  }
  send(channel, senderId, senderName, text, tick, options = {}) {
    if (!this.channels.has(channel)) {
      return { ok: false, reason: "unknown_channel" };
    }
    if (this.isMuted(senderId, tick)) {
      return { ok: false, reason: "muted", untilTick: this.mutedUntil.get(senderId) };
    }
    const trimmed = String(text).trim();
    if (trimmed.length === 0) {
      return { ok: false, reason: "empty_message" };
    }
    if (trimmed.length > this.maxMessageLength) {
      return { ok: false, reason: "message_too_long", max: this.maxMessageLength };
    }
    if (!this.checkRateLimit(senderId, tick, options.ticksPerSecond ?? 20)) {
      return { ok: false, reason: "rate_limited" };
    }
    const filtered = this.filterProfanity(trimmed);
    const message = {
      id: this.nextMessageId++,
      channel,
      senderId,
      senderName,
      text: filtered.text,
      tick,
      targetId: options.targetId ?? null,
      guildId: options.guildId ?? null,
      partyId: options.partyId ?? null,
      position: options.position ?? null,
    };
    const history = this.channels.get(channel);
    history.push(message);
    if (history.length > this.historyLimit) {
      history.splice(0, history.length - this.historyLimit);
    }
    const times = this.messageTimes.get(senderId) || [];
    times.push(tick);
    this.messageTimes.set(senderId, times);
    return { ok: true, message };
  }
  historyFor(channel, viewerId, options = {}) {
    const history = this.channels.get(channel) || [];
    return history.filter((message) => {
      if (this.isBlocked(viewerId, message.senderId)) {
        return false;
      }
      if (channel === "whisper" && message.senderId !== viewerId && message.targetId !== viewerId) {
        return false;
      }
      if (channel === "guild" && options.guildId !== undefined && message.guildId !== options.guildId) {
        return false;
      }
      if (channel === "party" && options.partyId !== undefined && message.partyId !== options.partyId) {
        return false;
      }
      if (channel === "local" && options.position && message.position) {
        const dist = Math.hypot(message.position.x - options.position.x, message.position.y - options.position.y);
        if (dist > (options.localRadius ?? 30)) {
          return false;
        }
      }
      return true;
    });
  }
  parseCommand(text) {
    if (!text.startsWith("/")) {
      return null;
    }
    const parts = text.slice(1).split(/\s+/);
    const command = parts[0].toLowerCase();
    const args = parts.slice(1);
    const channelMap = { w: "whisper", g: "guild", p: "party", s: "local", trade: "trade", help: "help" };
    if (channelMap[command]) {
      return { type: "chat", channel: channelMap[command], args, text: args.join(" ") };
    }
    if (command === "invite") {
      return { type: "party_invite", targetName: args[0] || null };
    }
    if (command === "roll") {
      const max = Number(args[0]) || 100;
      return { type: "roll", max: Math.max(1, Math.floor(max)) };
    }
    if (command === "emote") {
      return { type: "emote", emote: args[0] || "wave" };
    }
    return { type: "unknown", command, args };
  }
}
export class FriendList {
  constructor() {
    this.friends = new Map();
    this.pending = new Map();
  }
  sendRequest(fromId, toId) {
    if (fromId === toId) {
      return { ok: false, reason: "cannot_friend_self" };
    }
    if (this.areFriends(fromId, toId)) {
      return { ok: false, reason: "already_friends" };
    }
    if (!this.pending.has(toId)) {
      this.pending.set(toId, new Set());
    }
    this.pending.get(toId).add(fromId);
    return { ok: true };
  }
  acceptRequest(playerId, fromId) {
    if (!this.pending.get(playerId)?.has(fromId)) {
      return { ok: false, reason: "no_pending_request" };
    }
    this.pending.get(playerId).delete(fromId);
    if (!this.friends.has(playerId)) {
      this.friends.set(playerId, new Set());
    }
    if (!this.friends.has(fromId)) {
      this.friends.set(fromId, new Set());
    }
    this.friends.get(playerId).add(fromId);
    this.friends.get(fromId).add(playerId);
    return { ok: true };
  }
  removeFriend(playerId, friendId) {
    this.friends.get(playerId)?.delete(friendId);
    this.friends.get(friendId)?.delete(playerId);
    return { ok: true };
  }
  areFriends(a, b) {
    return this.friends.get(a)?.has(b) ?? false;
  }
  friendsOf(playerId) {
    return [...(this.friends.get(playerId) || [])];
  }
  onlineFriends(playerId, onlineIds) {
    return this.friendsOf(playerId).filter((id) => onlineIds.has(id));
  }
}
