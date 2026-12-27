import { Rng, clamp, mean, deepClone } from "./rng.mjs";
import { weatherById, clubById, shopById } from "./content.mjs";
import { generateTimetable, dayPlan, pickWeather, calendarLabel, homeworkDue, daysUntilFestival, daysUntilExam } from "./schedule.mjs";
import { createMastery, applyLesson, applyStudy, quizScore, recordQuiz, forgetting, averageMastery, weakestSubjects } from "./subjects.mjs";
import { createGradeBook, addGrade, reportCard, gpa } from "./grades.mjs";
import { generateClass, interact, dailyNpcTick, npcById, closeFriends, bestFriend, classMood } from "./npcs.mjs";
import { createClubState, joinClub, attendClub, joinedClubs, totalAttendance, advanceProjects } from "./clubs.mjs";
import { createFestival, helpFestival, runFestivalDay, festivalPhase } from "./festival.mjs";
import { createWallet, earn, spend, createShop, refreshShop, buyItem, useItem, weeklyAllowance } from "./economy.mjs";
import { createQuestState, offerQuests, progressByKind, dailyQuestRefresh, checkStampRules, bumpCounter, stampBook, awardStamp } from "./quests.mjs";
import { generateMinigame, checkAnswer, botPlayMinigame, difficultyForMastery } from "./minigames.mjs";
import { createReplay, appendEvent, verifyReplay, serializeSave, parseSave } from "./replay.mjs";
import { createBot, chooseAction, planDay, evaluateBotRun, botShoppingList } from "./bot.mjs";
import { renderAll, drawSchoolScene } from "./render.mjs";
export class SchoolSim {
  constructor(opts = {}) {
    this.seed = opts.seed ?? 42;
    this.rng = new Rng("school:" + this.seed);
    this.day = 0;
    this.player = {
      name: opts.playerName ?? "Momo",
      energy: 82,
      mood: 68,
      focus: 0.72,
      traits: opts.traits ?? ["dreamy", "kind"],
      homework: [],
      homeworkStreak: 0,
    };
    this.timetable = generateTimetable(this.seed);
    this.mastery = createMastery(this.seed);
    this.gradeBook = createGradeBook();
    this.npcs = generateClass(this.seed, opts.classSize ?? 18);
    this.clubs = createClubState(this.seed, this.npcs);
    this.festival = createFestival(this.seed);
    this.wallet = createWallet(opts.startCoins ?? 520);
    this.shop = createShop(this.seed);
    this.quests = createQuestState();
    this.replay = createReplay(this.seed);
    this.weather = weatherById("cloudy");
    this.log = [];
    this.counters = { sataEaten: 0, deer: 0, cloud: 0, minigameWins: 0, daysPlayed: 0 };
    offerQuests(this.quests, this.seed, 0, 3);
    this.today = dayPlan(this.timetable, 0, this.seed, this.weather.id);
    appendEvent(this.replay, "init", { seed: this.seed, player: this.player.name }, 0);
    this.say("a new term at Cloudbell School begins. the clouds are slow today.");
  }
  say(text) {
    this.log.push({ day: this.day, text });
    if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
    return text;
  }
  get calendarLabel() {
    return calendarLabel(this.day);
  }
  state() {
    return {
      seed: this.seed,
      day: this.day,
      calendarLabel: this.calendarLabel,
      player: deepClone(this.player),
      weather: { ...this.weather },
      today: deepClone(this.today),
      timetable: deepClone(this.timetable),
      mastery: deepClone(this.mastery),
      gradeBook: deepClone(this.gradeBook),
      npcs: deepClone(this.npcs),
      clubs: deepClone(this.clubs),
      festival: deepClone(this.festival),
      wallet: deepClone(this.wallet),
      shop: deepClone(this.shop),
      quests: deepClone(this.quests),
      counters: { ...this.counters },
      log: deepClone(this.log),
    };
  }
  snapshotForRender() {
    const s = this.state();
    s.counters = { ...this.counters, deer: this.counters.deer };
    return s;
  }
  record(action, result = {}) {
    appendEvent(this.replay, "action", { action, result: summarizeResult(result) }, this.day);
    return result;
  }
  adjustPlayer(energy = 0, mood = 0, focus = 0) {
    this.player.energy = clamp(this.player.energy + energy, 0, 100);
    this.player.mood = clamp(this.player.mood + mood, 0, 100);
    this.player.focus = clamp(this.player.focus + focus, 0, 1);
  }
  attendLessons() {
    const results = [];
    for (const lesson of this.today.lessons) {
      const focus = clamp(this.player.focus + this.rng.gaussian(0, 0.08) - (this.player.energy < 35 ? 0.18 : 0), 0.05, 1);
      const learned = applyLesson(this.mastery, lesson.subjectId, { focus, energy: this.player.energy, mood: this.player.mood, day: this.day });
      this.adjustPlayer(-6.5, this.rng.gaussian(0.4, 1.6), -0.012);
      let quiz = null;
      if (lesson.isExam || this.rng.bool(0.34)) {
        quiz = quizScore(lesson.subjectId, this.mastery, this.rng, { focus });
        recordQuiz(this.mastery, lesson.subjectId, quiz.score);
        addGrade(this.gradeBook, { subjectId: lesson.subjectId, score: quiz.score, kind: lesson.isExam ? "exam" : "quiz", day: this.day, note: lesson.topic });
      }
      const hw = homeworkDue(this.day, lesson.subjectId, this.seed);
      if (hw && !this.player.homework.some((h) => h.subjectId === hw.subjectId && h.dueDay === hw.dueDay)) this.player.homework.push(hw);
      results.push({ subjectId: lesson.subjectId, topic: lesson.topic, gain: round(learned.gain), level: round(learned.level), quiz: quiz?.score ?? null, homework: hw?.title ?? null });
    }
    this.say("lessons done: " + results.map((r) => r.subjectId).join(", ") + ".");
    return results;
  }
  doHomework() {
    const due = this.player.homework.filter((h) => h.dueDay <= this.day + 1);
    const results = [];
    for (const hw of due) {
      const quality = clamp(52 + this.mastery[hw.subjectId].level * 0.42 + this.player.focus * 18 - hw.effort * 5 + this.rng.gaussian(0, 7), 5, 100);
      addGrade(this.gradeBook, { subjectId: hw.subjectId, score: Math.round(quality), kind: "homework", day: this.day });
      this.mastery[hw.subjectId].homeworkDone++;
      applyStudy(this.mastery, hw.subjectId, 20, { focus: this.player.focus, energy: this.player.energy, day: this.day });
      this.adjustPlayer(-4 * hw.effort, -1, -0.01);
      results.push({ subjectId: hw.subjectId, score: Math.round(quality) });
    }
    this.player.homework = this.player.homework.filter((h) => !due.includes(h));
    if (results.length > 0) this.player.homeworkStreak++;
    return results;
  }
  missOverdueHomework() {
    const overdue = this.player.homework.filter((h) => h.dueDay < this.day);
    for (const hw of overdue) {
      addGrade(this.gradeBook, { subjectId: hw.subjectId, score: 0, kind: "homework", day: this.day, note: "missed" });
      this.mastery[hw.subjectId].homeworkMissed++;
      this.player.homeworkStreak = 0;
      this.say("oh no, missed " + hw.title + ".");
    }
    this.player.homework = this.player.homework.filter((h) => h.dueDay >= this.day);
    return overdue;
  }
  act(action) {
    if (!action || typeof action.type !== "string") return { ok: false, reason: "action needs a type" };
    let result;
    switch (action.type) {
      case "study": result = this.actionStudy(action); break;
      case "chat": result = this.actionChat(action); break;
      case "gift": result = this.actionGift(action); break;
      case "club": result = this.actionClub(action); break;
      case "join-club": result = this.actionJoinClub(action); break;
      case "festival": result = this.actionFestival(action); break;
      case "quest": result = this.actionQuest(action); break;
      case "buy": result = this.actionBuy(action); break;
      case "use": result = this.actionUse(action); break;
      case "snack": result = this.actionSnack(action); break;
      case "rest": result = this.actionRest(action); break;
      case "cloud-watch": result = this.actionCloudWatch(action); break;
      case "deer": result = this.actionDeer(action); break;
      case "minigame": result = this.actionMinigame(action); break;
      case "homework": result = { ok: true, done: this.doHomework() }; break;
      case "save": result = { ok: true, coins: this.wallet.coins, note: "coins kept safe in the stamp pouch" }; break;
      default: return { ok: false, reason: "unknown action " + action.type };
    }
    this.checkStamps();
    return this.record(action, result);
  }
  actionStudy(action) {
    const subjectId = action.subjectId ?? weakestSubjects(this.mastery, 1)[0];
    if (!this.mastery[subjectId]) return { ok: false, reason: "unknown subject" };
    const minutes = clamp(action.minutes ?? 40, 10, 120);
    const r = applyStudy(this.mastery, subjectId, minutes, { focus: this.player.focus, energy: this.player.energy, mood: this.player.mood, day: this.day });
    this.adjustPlayer(-minutes / 7, -1.5, -0.02);
    progressByKind(this.quests, "study", 1, this.day);
    this.say("studied " + subjectId + " slowly, page by page.");
    return { ok: true, ...r, gain: round(r.gain), level: round(r.level) };
  }
  actionChat(action) {
    const npc = npcById(this.npcs, action.npcId) ?? this.npcs[0];
    const kind = action.kind ?? "chat";
    const r = interact(npc, kind, { day: this.day, playerTraits: this.player.traits });
    this.adjustPlayer(-2, 3, 0);
    progressByKind(this.quests, "help", kind === "help" ? 1 : 0, this.day);
    this.say(r.line);
    return { ok: true, ...r, delta: round(r.delta), affinity: round(r.affinity) };
  }
  actionGift(action) {
    const npc = npcById(this.npcs, action.npcId) ?? this.npcs[0];
    const itemId = action.itemId ?? "deer-cookie";
    const used = useItem(this.wallet, itemId);
    if (!used.ok) {
      const bought = buyItem(this.wallet, this.shop, itemId, this.day, 1);
      if (!bought.ok) return bought;
      useItem(this.wallet, itemId);
    }
    const r = interact(npc, itemId === "sata-andagi" ? "snack" : "gift", { day: this.day, playerTraits: this.player.traits });
    this.say("gave " + (shopById(itemId)?.name ?? itemId) + " to " + npc.firstName + ".");
    return { ok: true, npcId: npc.id, itemId, affinity: round(r.affinity), band: r.band, line: r.line };
  }
  actionJoinClub(action) {
    const clubId = action.clubId ?? "cloud-watch";
    const def = clubById(clubId);
    if (!def) return { ok: false, reason: "unknown club" };
    const joined = joinClub(this.clubs, clubId, this.wallet.coins);
    if (!joined.ok) return joined;
    if (joined.cost > 0) spend(this.wallet, joined.cost, "club", this.day, def.name);
    this.say("joined " + def.name + ".");
    return joined;
  }
  actionClub(action) {
    let clubId = action.clubId;
    if (!clubId) {
      const mine = joinedClubs(this.clubs);
      clubId = mine.find((id) => clubById(id).day === this.today.weekday) ?? mine[0];
    }
    if (!clubId) {
      const auto = this.actionJoinClub({ clubId: "cloud-watch" });
      if (!auto.ok) return auto;
      clubId = "cloud-watch";
    }
    const r = attendClub(this.clubs, clubId, { day: this.day, rng: this.rng.fork("club" + this.day) });
    if (r.ok) {
      applyLesson(this.mastery, r.subjectId, { focus: 0.65, energy: this.player.energy, mood: this.player.mood, day: this.day, multiplier: 0.5 });
      this.adjustPlayer(-7, 5, 0.01);
      const friendsThere = this.npcs.filter((n) => n.clubId === clubId);
      for (const npc of friendsThere.slice(0, 3)) interact(npc, "play", { day: this.day, multiplier: 0.35 });
      this.say(clubById(clubId).name + ": " + r.activity + ".");
    }
    return r;
  }
  actionFestival(action) {
    const kind = action.kind ?? "decorate";
    const r = helpFestival(this.festival, kind, { day: this.day, rng: this.rng.fork("fest" + this.day + kind) });
    if (r.ok) {
      this.adjustPlayer(-8, 4, 0);
      this.say("festival help: " + r.label + ". readiness " + Math.round(r.readiness) + ".");
    }
    return r;
  }
  actionQuest(action) {
    const quest = action.questId ? this.quests.active.find((q) => q.id === action.questId) : this.quests.active[0];
    if (!quest) return { ok: false, reason: "no active quest" };
    this.adjustPlayer(-Math.min(14, quest.energyCost / Math.max(1, quest.goal)), 2, 0);
    const results = progressByKind(this.quests, quest.kind, 1, this.day);
    let coins = 0;
    for (const r of results) {
      if (r.done && r.rewardCoins) {
        coins += r.rewardCoins;
        earn(this.wallet, r.rewardCoins, "quest", this.day, r.quest.title);
        this.say("quest complete: " + r.quest.title + " (+" + r.rewardCoins + "c)");
      }
    }
    if (quest.kind === "deer") this.counters.deer++;
    if (quest.kind === "cloud") this.counters.cloud++;
    if (quest.kind === "cook") this.counters.sataEaten++;
    return { ok: true, questId: quest.id, kind: quest.kind, coinsEarned: coins, results: results.map((r) => ({ done: Boolean(r.done), progress: r.quest?.progress })) };
  }
  actionBuy(action) {
    const r = buyItem(this.wallet, this.shop, action.itemId ?? "sata-andagi", this.day, action.qty ?? 1);
    if (r.ok) this.say("bought " + r.item.name + " for " + r.price + "c.");
    return r;
  }
  actionUse(action) {
    const r = useItem(this.wallet, action.itemId ?? "sata-andagi");
    if (r.ok) {
      this.adjustPlayer(r.energy, r.mood, r.kind === "study" ? 0.05 : 0);
      if (action.itemId === "sata-andagi") this.counters.sataEaten++;
    }
    return r;
  }
  actionSnack() {
    let used = useItem(this.wallet, "sata-andagi");
    if (!used.ok) {
      const bought = buyItem(this.wallet, this.shop, "sata-andagi", this.day, 1);
      if (!bought.ok) return bought;
      used = useItem(this.wallet, "sata-andagi");
    }
    this.counters.sataEaten++;
    this.quests.counters.sataEaten = this.counters.sataEaten;
    this.adjustPlayer(used.energy, used.mood, 0.02);
    this.say("warm sata andagi. round like a tiny cloud. mmm.");
    return { ok: true, ...used, sataEaten: this.counters.sataEaten };
  }
  actionRest() {
    this.adjustPlayer(26, 6, 0.09);
    this.say("rested under the courtyard tree. the breeze did homework for nobody.");
    return { ok: true, energy: Math.round(this.player.energy), mood: Math.round(this.player.mood) };
  }
  actionCloudWatch() {
    this.counters.cloud++;
    this.quests.counters.cloud = this.counters.cloud;
    const bonus = this.weather.id === "rainbow" ? 12 : 6;
    this.adjustPlayer(3, bonus, 0.05);
    progressByKind(this.quests, "cloud", 1, this.day);
    const shapes = ["a deer", "a sata andagi", "a tiny train", "a sleepy cat", "a stamp", "a whale"];
    const shape = shapes[this.rng.int(0, shapes.length - 1)];
    this.say("that cloud looks like " + shape + "...");
    return { ok: true, shape, cloudWatches: this.counters.cloud };
  }
  actionDeer() {
    const chance = this.today.weekday === 2 ? 0.85 : 0.45;
    const came = this.rng.bool(chance) || this.festival.deerInvited;
    if (!came) {
      this.say("the courtyard is quiet. maybe the deer is napping elsewhere.");
      return { ok: true, deerCame: false };
    }
    this.counters.deer++;
    this.quests.counters.deer = this.counters.deer;
    progressByKind(this.quests, "deer", 1, this.day);
    this.adjustPlayer(2, 11, 0.03);
    this.say("Piko the guest deer visited. everyone whispered hello.");
    return { ok: true, deerCame: true, deerVisits: this.counters.deer };
  }
  actionMinigame(action) {
    const kind = action.kind ?? "sequence";
    const subjectLevel = averageMastery(this.mastery);
    const difficulty = action.difficulty ?? difficultyForMastery(subjectLevel);
    const game = generateMinigame(kind, this.seed * 1000 + this.day * 17 + this.replay.events.length, difficulty);
    let result;
    if (action.answer !== undefined) result = checkAnswer(game, action.answer, action.secondsUsed ?? 12);
    else result = botPlayMinigame(game, clamp(subjectLevel / 110, 0.2, 0.9), this.rng.fork("mini" + this.day));
    if (result.correct) {
      this.counters.minigameWins++;
      this.quests.counters.minigameWins = this.counters.minigameWins;
      earn(this.wallet, result.coins, "minigame", this.day, kind);
      addGrade(this.gradeBook, { subjectId: kind === "word" ? "language" : "math", score: result.score, kind: "minigame", day: this.day });
    }
    this.adjustPlayer(-5, result.correct ? 5 : -2, 0.02);
    this.say("mini-game " + kind + ": " + (result.correct ? "solved! ★" : "not quite. the answer was " + result.answer));
    return { ok: true, kind, prompt: game.prompt, choices: game.choices, ...result };
  }
  checkStamps() {
    this.quests.counters.sataEaten = this.counters.sataEaten;
    this.quests.counters.cloud = this.counters.cloud;
    this.quests.counters.deer = this.counters.deer;
    this.quests.counters.minigameWins = this.counters.minigameWins;
    const awarded = checkStampRules(this.quests, {
      daysPlayed: this.counters.daysPlayed,
      closeFriends: closeFriends(this.npcs).length,
      festivalReadiness: this.festival.readiness,
      coins: this.wallet.coins,
      clubAttendance: totalAttendance(this.clubs),
      homeworkStreak: this.player.homeworkStreak,
    }, this.day);
    for (const s of awarded) this.say("new stamp! " + s.icon + " " + s.name);
    return awarded;
  }
  endDay() {
    this.missOverdueHomework();
    const npcEvents = dailyNpcTick(this.npcs, this.rng.fork("npc" + this.day), this.weather);
    for (const e of npcEvents.slice(0, 2)) this.say(e.text);
    const finishedProjects = advanceProjects(this.clubs, this.rng.fork("proj" + this.day));
    forgetting(this.mastery, this.day);
    this.counters.daysPlayed++;
    const festivalToday = daysUntilFestival(this.day) === 0;
    let festivalResult = null;
    if (festivalToday && !this.festival.held) {
      festivalResult = runFestivalDay(this.festival, { weather: this.weather, rng: this.rng.fork("festival-day") });
      earn(this.wallet, Math.round(festivalResult.totalRevenue * 0.08), "festival", this.day, "stall share");
      this.say("festival day! " + festivalResult.grade + ", " + festivalResult.visitors + " visitors" + (festivalResult.deerCame ? ", and the deer came ♡" : "") + ".");
      if (festivalResult.happiness >= 70) awardStamp(this.quests, "festival-hero", this.day);
    }
    this.checkStamps();
    const summary = this.summary();
    appendEvent(this.replay, "end-day", { day: this.day, coins: this.wallet.coins, avgMastery: round(summary.averageMastery) }, this.day);
    this.day++;
    this.weather = pickWeather(this.rng.fork("weather" + this.day), this.weather.id);
    const allowance = weeklyAllowance(this.day);
    if (allowance > 0) {
      earn(this.wallet, allowance, "allowance", this.day, "weekly pocket money");
      this.say("pocket money arrived: +" + allowance + "c");
    }
    refreshShop(this.shop, this.day, this.rng.fork("shop" + this.day));
    dailyQuestRefresh(this.quests, this.seed, this.day);
    this.today = dayPlan(this.timetable, this.day, this.seed, this.weather.id);
    this.adjustPlayer(38, 4, 0.06);
    this.player.energy = clamp(Math.max(this.player.energy, 62), 0, 100);
    return { summary, festivalResult, finishedProjects: finishedProjects.length, nextDay: this.day, weather: this.weather.id };
  }
  playDay(actions = []) {
    const lessons = this.attendLessons();
    const results = [];
    for (const action of actions) results.push(this.act(action));
    const homework = this.doHomework();
    const end = this.endDay();
    return { lessons, results, homework, end };
  }
  runBot(days = 20, policy = "balanced") {
    const bot = createBot(policy, this.seed);
    const history = [];
    for (let d = 0; d < days; d++) {
      const plan = planDay(this.snapshotForBot(), bot, 3);
      for (const item of botShoppingList(this.snapshotForBot())) {
        const bought = this.act({ type: "buy", itemId: item.itemId });
        if (bought.ok && item.itemId === "deer-cookie") this.act({ type: "gift", itemId: item.itemId, npcId: bestFriend(this.npcs)?.id });
        if (bought.ok && item.reason === "cheap energy") this.act({ type: "use", itemId: item.itemId });
      }
      const dayResult = this.playDay(plan.map((p) => p.action));
      history.push({ day: this.day - 1, plan: plan.map((p) => p.action.type), coins: this.wallet.coins, avgMastery: round(averageMastery(this.mastery)) });
      if (dayResult.end.festivalResult) history[history.length - 1].festival = dayResult.end.festivalResult.grade;
    }
    return { policy, days, history, summary: this.summary(), evaluation: evaluateBotRun(this.summary()) };
  }
  snapshotForBot() {
    return { day: this.day, player: this.player, mastery: this.mastery, npcs: this.npcs, festival: this.festival, wallet: this.wallet, quests: this.quests, shop: this.shop, weather: this.weather };
  }
  summary() {
    const card = reportCard(this.gradeBook, this.mastery);
    return {
      day: this.day,
      calendarLabel: this.calendarLabel,
      coins: this.wallet.coins,
      averageMastery: round(averageMastery(this.mastery)),
      gpa: card.gpa,
      averageGrade: card.average,
      honors: card.honors,
      closeFriends: closeFriends(this.npcs).length,
      bestFriend: bestFriend(this.npcs)?.name ?? null,
      stamps: Object.keys(this.quests.stamps).length,
      festivalReadiness: Math.round(this.festival.readiness),
      festivalPhase: festivalPhase(daysUntilFestival(this.day)),
      daysUntilFestival: daysUntilFestival(this.day),
      daysUntilExam: daysUntilExam(this.day),
      clubAttendance: totalAttendance(this.clubs),
      questsCompleted: this.quests.completed.length,
      classMood: round(classMood(this.npcs).mood),
      counters: { ...this.counters },
      replayEvents: this.replay.events.length,
      replayHead: this.replay.head,
    };
  }
  reportCard() {
    return reportCard(this.gradeBook, this.mastery);
  }
  stampBook() {
    return stampBook(this.quests);
  }
  render() {
    return renderAll(this.snapshotForRender());
  }
  drawScene(width, height) {
    return drawSchoolScene(this.snapshotForRender(), width, height);
  }
  save() {
    return serializeSave(this.state(), this.replay);
  }
  static load(text) {
    const parsed = parseSave(text);
    if (!parsed.ok) return parsed;
    const sim = new SchoolSim({ seed: parsed.state.seed, playerName: parsed.state.player.name });
    sim.restore(parsed.state, parsed.replay);
    return { ok: true, sim };
  }
  restore(state, replay) {
    this.day = state.day;
    this.player = deepClone(state.player);
    this.weather = { ...state.weather };
    this.today = deepClone(state.today);
    this.timetable = deepClone(state.timetable);
    this.mastery = deepClone(state.mastery);
    this.gradeBook = deepClone(state.gradeBook);
    this.npcs = deepClone(state.npcs);
    this.clubs = deepClone(state.clubs);
    this.festival = deepClone(state.festival);
    this.wallet = deepClone(state.wallet);
    this.shop = deepClone(state.shop);
    this.quests = deepClone(state.quests);
    this.counters = { ...state.counters };
    this.log = deepClone(state.log);
    if (replay) this.replay = deepClone(replay);
    this.rng = new Rng("school:" + this.seed + ":restored:" + this.day + ":" + this.replay.events.length);
    return this;
  }
  verifyReplay() {
    return verifyReplay(this.replay);
  }
}
function round(v) {
  return Math.round(v * 10) / 10;
}
function summarizeResult(result) {
  if (!result || typeof result !== "object") return result;
  const out = {};
  for (const [k, v] of Object.entries(result)) {
    if (v === null || ["string", "number", "boolean"].includes(typeof v)) out[k] = v;
  }
  return out;
}
export function createSchoolSim(opts) {
  return new SchoolSim(opts);
}
export function simulateTerm(seed = 42, policy = "balanced", days = 50) {
  const sim = new SchoolSim({ seed });
  const run = sim.runBot(days, policy);
  return { sim, run, summary: sim.summary(), reportCard: sim.reportCard(), replayValid: sim.verifyReplay().ok };
}
export function comparePolicies(seed = 42, days = 30) {
  return ["balanced", "studious", "social", "festival", "saver", "dreamy"].map((policy) => {
    const sim = new SchoolSim({ seed });
    const run = sim.runBot(days, policy);
    return { policy, evaluation: run.evaluation, summary: run.summary };
  }).sort((a, b) => b.evaluation.score - a.evaluation.score);
}
export { gpa, mean };
