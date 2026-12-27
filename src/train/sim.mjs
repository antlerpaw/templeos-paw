import { Rng } from "./rng.mjs";
import { clamp, formatClock, sum } from "./util.mjs";
import { buildCuteNetwork, LINES, Network } from "./network.mjs";
import { Timetable } from "./timetable.mjs";
import { PassengerQueue, spawnPassengers, scoreSatisfaction, collectStamp, maybeBuySnack, resetPassengerCounter } from "./passengers.mjs";
import { Economy } from "./economy.mjs";
import { AndagiBakery, CloudSky, StampRally, DeerGuest, Decorations, cutenessScore } from "./cute.mjs";
import { QuestBoard, FestivalPlanner, questDifficulty } from "./quests.mjs";
import { NpcCrew } from "./npc.mjs";
import { TrainUnit, fleetStats } from "./train.mjs";
import { DriverBot, signalFor } from "./bot.mjs";
import { ReplayLog, stateHash } from "./replay.mjs";
import { wrapSave, unwrapSave, validateStateShape } from "./save.mjs";
import { renderAsciiMap, renderDepartureBoard, renderHud, canvasCommands } from "./render.mjs";
export class TrainSim {
  constructor(options = {}) {
    this.seed = options.seed ?? "sata-andagi-cloud";
    this.rng = new Rng(this.seed);
    this.minute = options.startMinute ?? 360;
    this.day = options.day ?? 1;
    this.dayOfYear = options.dayOfYear ?? 42;
    this.network = options.network || buildCuteNetwork();
    this.lines = options.lines || LINES;
    this.timetable = new Timetable(this.network, this.lines);
    this.timetable.generateDay({ headwayMinutes: options.headwayMinutes ?? 30 });
    this.queue = new PassengerQueue();
    this.economy = new Economy({ startingBalance: options.startingBalance ?? 12000 });
    this.bakery = new AndagiBakery();
    this.sky = new CloudSky(this.rng);
    this.deer = new DeerGuest();
    this.rally = new StampRally([...this.network.stations.keys()]);
    this.quests = new QuestBoard(this.rng.fork("quests"));
    this.quests.generate(3, this.day, 1);
    this.festivals = new FestivalPlanner();
    this.festival = this.festivals.checkDay(this.dayOfYear);
    this.crew = new NpcCrew(this.rng.fork("crew"), [...this.network.stations.keys()]);
    this.decorations = new Decorations();
    this.decorations.place("paper-clouds", "mofumofu", this.minute);
    this.decorations.place("andagi-banner", "sata", this.minute);
    this.decorations.place("deer-sign", "deer", this.minute);
    this.replay = new ReplayLog(String(this.seed));
    this.trains = [];
    this.bots = new Map();
    this.stats = {
      passengersCarried: 0,
      stampsCollected: 0,
      onTimeTrips: 0,
      lateTrips: 0,
      deerPhotos: 0,
      compliments: 0,
      cloudsSpotted: 0,
      festivalGuests: 0,
      incidents: 0,
      announcements: 0,
    };
    this.lastKm = 0;
    this.passengerSeq = 0;
    this.lastAutosaveMinute = this.minute;
    this.setupFleet(options.trainsPerLine ?? 2);
    this.bakery.bake("classic", 90, this.minute, this.crew.bakerQuality());
    this.economy.bakeCosts(90, this.minute);
    if (this.festival) {
      this.festivals.scheduleExtraServices(this.timetable);
      this.economy.festivalCosts(this.minute, this.festival.costScale);
      this.replay.append("festival", { id: this.festival.id, name: this.festival.name }, this.minute);
    }
    this.replay.append("init", { seed: String(this.seed), stations: this.network.stations.size, trains: this.trains.length }, this.minute);
  }
  setupFleet(trainsPerLine) {
    let counter = 0;
    for (const line of this.lines) {
      for (let i = 0; i < trainsPerLine; i++) {
        counter += 1;
        const reverse = i % 2 === 1;
        const stops = reverse ? [...line.stops].reverse() : [...line.stops];
        const train = new TrainUnit({
          id: `train-${counter}`,
          name: `${line.name} ${counter}`,
          cars: 3,
          stationId: stops[0],
        });
        train.assignRoute(stops, line.id);
        train.serviced = false;
        train.dwellRemaining = i * 4 + 1;
        this.trains.push(train);
        this.bots.set(train.id, new DriverBot({ mode: "punctual", skill: this.rng.range(0.75, 0.97) }));
      }
    }
  }
  cuteness(stationId = "mofumofu") {
    const station = this.network.stations.get(stationId);
    return cutenessScore({
      stationCuteness: station?.cuteness ?? 5,
      skyCuteness: this.sky.cuteness(),
      andagiFreshness: this.bakery.averageFreshness(this.minute),
      deerPresent: this.deer.present,
      festival: Boolean(this.festival),
      decorations: this.decorations.scoreAt(stationId),
      stampDesk: station?.amenities.includes("stamp-desk"),
    });
  }
  recordQuest(metric, amount = 1) {
    const completed = this.quests.record(metric, amount);
    for (const quest of completed) {
      this.replay.append("quest-completed", { id: quest.id, title: quest.title, reward: quest.reward }, this.minute);
    }
    if (completed.length) {
      const { total } = this.quests.claimRewards();
      if (total > 0) {
        this.economy.questReward(total, this.minute, completed.map((q) => q.id).join(","));
      }
    }
    return completed;
  }
  serviceStation(train) {
    const stationId = train.stationId;
    const station = this.network.stations.get(stationId);
    const context = {
      delayMinutes: train.delayMinutes,
      crowding: train.crowding(),
      cuteness: this.cuteness(stationId),
      scenic: 7,
      andagiAvailable: this.bakery.stock() > 0,
      deerSeen: this.deer.present && this.deer.stationId === stationId,
      stampCollected: true,
      announcementCute: true,
    };
    const alighted = [];
    const stillRiding = [];
    for (const passenger of this.queue.riding) {
      if (passenger.trainId === train.id && passenger.destinationId === stationId) {
        passenger.state = "done";
        passenger.alightedMinute = this.minute;
        passenger.satisfaction = scoreSatisfaction(passenger, context);
        if (collectStamp(passenger, station)) {
          this.rally.collect(passenger.id, stationId);
          this.stats.stampsCollected += 1;
          this.recordQuest("stampsCollected", 1);
        }
        if (passenger.satisfaction >= 85) {
          passenger.compliments += 1;
          this.stats.compliments += 1;
          this.recordQuest("compliments", 1);
        }
        this.stats.passengersCarried += passenger.groupSize;
        this.recordQuest("passengersCarried", passenger.groupSize);
        if (this.festival) {
          this.stats.festivalGuests += passenger.groupSize;
          this.recordQuest("festivalGuests", passenger.groupSize);
        }
        alighted.push(passenger);
        this.queue.done.push(passenger);
      } else {
        stillRiding.push(passenger);
      }
    }
    this.queue.riding = stillRiding;
    const remainingStops = train.route.slice(train.routeIndex + 1);
    const boarded = [];
    const stillWaiting = [];
    let room = train.capacity() - sum(this.queue.riding.filter((p) => p.trainId === train.id), (p) => p.groupSize);
    for (const passenger of this.queue.waiting) {
      const here = passenger.originId === stationId;
      const useful = remainingStops.includes(passenger.destinationId) || remainingStops.includes(passenger.path[1]);
      if (here && useful && room >= passenger.groupSize) {
        passenger.state = "riding";
        passenger.trainId = train.id;
        passenger.boardedMinute = this.minute;
        passenger.waitMinutes = this.minute - passenger.arrivedMinute;
        room -= passenger.groupSize;
        this.economy.sellTicket(passenger, this.minute, { festival: Boolean(this.festival), deerDay: this.deer.present });
        if (collectStamp(passenger, station)) {
          this.rally.collect(passenger.id, stationId);
          this.stats.stampsCollected += 1;
          this.recordQuest("stampsCollected", 1);
        }
        const snackWanted = maybeBuySnack(this.rng, passenger, this.economy.pricing.andagiPrice, this.bakery.averageFreshness(this.minute));
        if (snackWanted > 0 && this.bakery.stock() > 0) {
          const sold = this.bakery.sell(snackWanted, this.minute);
          if (sold.sold > 0) {
            this.economy.sellAndagi(sold.sold, this.minute, sold.freshness || 0.8);
            this.recordQuest("andagiSold", sold.sold);
          }
        }
        if (passenger.archetype === "tourist" && this.rng.chance(0.3)) {
          this.economy.sellStampBook(1, this.minute);
        }
        boarded.push(passenger);
        this.queue.riding.push(passenger);
      } else {
        stillWaiting.push(passenger);
      }
    }
    this.queue.waiting = stillWaiting;
    train.setOnboard(sum(this.queue.riding.filter((p) => p.trainId === train.id), (p) => p.groupSize));
    train.serviced = true;
    if (boarded.length || alighted.length) {
      this.replay.append("station-service", { trainId: train.id, stationId, boarded: boarded.length, alighted: alighted.length }, this.minute);
    }
    return { boarded, alighted };
  }
  stepMinute() {
    this.minute += 1;
    if (this.minute >= 1440) {
      this.rolloverDay();
    }
    const weather = this.sky.tick(this.rng, 1);
    if (this.rng.chance(0.04)) {
      this.stats.cloudsSpotted += 1;
      this.recordQuest("cloudsSpotted", 1);
    }
    const deerWasPresent = this.deer.present;
    const photosBefore = this.deer.photosTaken;
    if (this.deer.maybeArrive(this.rng, this.minute, { festival: Boolean(this.festival), weather, andagiFresh: this.bakery.averageFreshness(this.minute) > 0.6 })) {
      this.replay.append("deer-arrived", { stationId: this.deer.stationId }, this.minute);
      const line = this.crew.announcement("deer");
      this.stats.announcements += 1;
      this.replay.append("announcement", line, this.minute);
    }
    const deerEvent = this.deer.tick(this.rng, this.minute);
    if (deerEvent === "left") {
      this.replay.append("deer-left", { visits: this.deer.visits }, this.minute);
    }
    const newPhotos = this.deer.photosTaken - photosBefore;
    if (newPhotos > 0) {
      this.stats.deerPhotos += newPhotos;
      this.recordQuest("deerPhotos", newPhotos);
    }
    const spawned = spawnPassengers(this.rng, this.network, this.minute, {
      baseRate: 0.55,
      festival: Boolean(this.festival),
      rain: weather === "gentle-rain",
      cloudyCute: this.sky.cuteness() > 7,
      deerVisiting: this.deer.present,
      weekend: this.day % 7 >= 6,
      scale: this.festivals.demandMultiplier() * this.deer.demandBoost(),
    });
    for (const passenger of spawned) {
      this.passengerSeq += 1;
      passenger.id = `pax-${this.passengerSeq}`;
    }
    this.queue.add(spawned);
    if (this.minute % 45 === 0) {
      const expected = this.queue.waitingCount() + 60;
      const plan = this.bakery.recommendBake(expected, this.minute);
      if (plan.need > 10) {
        const count = Math.min(140, plan.need);
        this.bakery.bake(plan.flavorId, count, this.minute, this.crew.bakerQuality());
        this.economy.bakeCosts(count, this.minute);
      }
      this.bakery.expireOld(this.minute);
    }
    for (const train of this.trains) {
      this.stepTrain(train, weather);
    }
    const left = this.queue.tickPatience(this.minute, { cuteness: this.cuteness(), andagiAvailable: this.bakery.stock() > 0 });
    if (left.length >= 5) {
      this.replay.append("passengers-left", { count: left.length }, this.minute);
    }
    if (this.minute % 10 === 0) {
      this.crew.tick(this.minute, { deerPresent: this.deer.present, festival: Boolean(this.festival), delayMinutes: Math.max(...this.trains.map((t) => t.delayMinutes), 0) });
    }
    if (this.rng.chance(0.006)) {
      const train = this.rng.pick(this.trains);
      const delay = this.rng.int(2, 7);
      train.delayMinutes += delay;
      this.stats.incidents += 1;
      this.replay.append("incident", { trainId: train.id, delay, cause: this.rng.pick(["cloud on signal", "jelonek crossing", "lost umbrella", "sleepy switch"]) }, this.minute);
      const line = this.crew.announcement("delay");
      this.stats.announcements += 1;
      this.replay.append("announcement", line, this.minute);
    }
    if (this.minute % 60 === 0) {
      const fleet = fleetStats(this.trains);
      const kmDelta = Math.max(0, fleet.totalKm - this.lastKm);
      this.lastKm = fleet.totalKm;
      this.economy.payOperatingCosts(this.minute, { activeTrains: this.trains.length, kmTravelled: kmDelta, minutes: 60 });
      this.network.wearTracks(kmDelta);
      this.quests.refresh(this.day, questDifficulty(this.day, this.quests.completedCount));
      this.replay.append("hourly", { minute: this.minute, balance: this.economy.ledger.balance, waiting: this.queue.waitingCount(), riding: this.queue.onboardCount() }, this.minute);
    }
    return this;
  }
  stepTrain(train, weather) {
    const bot = this.bots.get(train.id);
    if (train.state === "arrived") {
      if (train.delayMinutes <= 3) {
        this.stats.onTimeTrips += 1;
        this.recordQuest("onTimeTrips", 1);
      } else {
        this.stats.lateTrips += 1;
      }
      this.serviceStation(train);
      train.reverseRoute();
      train.serviced = false;
      train.delayMinutes = Math.max(0, train.delayMinutes - 4);
      if (train.needsMaintenance()) {
        train.maintain();
        this.economy.ledger.expense("maintenance", 85, this.minute, train.id);
      }
      this.replay.append("turnaround", { trainId: train.id, stationId: train.stationId }, this.minute);
      return;
    }
    if (train.state === "dwelling" && !train.serviced) {
      this.serviceStation(train);
    }
    if (train.state === "dwelling" && train.delayMinutes > 0) {
      train.delayMinutes = Math.max(0, train.delayMinutes - 0.4);
    }
    bot.chooseMode({ delayMinutes: train.delayMinutes, festival: Boolean(this.festival), deerPresent: this.deer.present && this.deer.stationId === train.nextStationId });
    const signal = signalFor(train, this.trains);
    const control = bot.decide(train, {
      waitingHere: this.queue.waitingAt(train.stationId).length,
      signal: signal.signal,
      signalDistanceKm: signal.distanceKm,
      weather,
      deerNearTrack: this.deer.present && this.deer.stationId === train.nextStationId && this.rng.chance(0.3),
      deerOnPlatform: this.deer.present && this.deer.stationId === train.stationId,
      scenic: true,
      delayMinutes: train.delayMinutes,
    });
    const events = train.step(this.network, control, 1);
    for (const event of events) {
      if (event.type === "departed") {
        train.serviced = false;
        this.replay.append("departed", event, this.minute);
      }
      if (event.type === "arrived") {
        train.serviced = false;
        this.replay.append("arrived", event, this.minute);
        if (!event.terminus) {
          this.serviceStation(train);
        }
      }
    }
  }
  rolloverDay() {
    this.minute -= 1440;
    this.day += 1;
    this.dayOfYear = (this.dayOfYear % 365) + 1;
    this.economy.dailySettlement(this.minute, { stations: this.network.stations.size });
    this.quests.refresh(this.day, questDifficulty(this.day, this.quests.completedCount));
    this.crew.rotateShifts(this.day);
    this.decorations.decay(1);
    this.festival = this.festivals.checkDay(this.dayOfYear);
    this.timetable = new Timetable(this.network, this.lines);
    this.timetable.generateDay({ headwayMinutes: 30 });
    if (this.festival) {
      this.festivals.scheduleExtraServices(this.timetable);
      this.economy.festivalCosts(this.minute, this.festival.costScale);
    }
    this.replay.append("new-day", { day: this.day, festival: this.festival?.id ?? null }, this.minute);
  }
  run(minutes) {
    for (let i = 0; i < minutes; i++) {
      this.stepMinute();
    }
    return this.report();
  }
  feedDeer(count = 1) {
    const result = this.deer.feedAndagi(count);
    if (result.fed) {
      this.bakery.sell(count, this.minute);
      this.replay.append("deer-fed", { count, mood: result.mood }, this.minute);
    }
    return result;
  }
  placeDecoration(kind, stationId) {
    const item = this.decorations.place(kind, stationId, this.minute);
    this.economy.ledger.expense("decorations", 35, this.minute, kind);
    this.replay.append("decoration", { kind, stationId }, this.minute);
    return item;
  }
  report() {
    const queueStats = this.queue.stats();
    const economy = this.economy.health();
    const fleet = fleetStats(this.trains);
    return {
      day: this.day,
      minute: this.minute,
      clock: formatClock(this.minute),
      weather: this.sky.weather,
      sky: this.sky.describe(),
      festival: this.festival ? this.festival.name : null,
      deer: this.deer.describe(),
      deerPresent: this.deer.present,
      cuteness: this.cuteness(),
      balance: economy.balance,
      profit: economy.profit,
      economyStatus: economy.status,
      ticketsSold: this.economy.ticketsSold,
      andagiSold: this.economy.andagiSold,
      andagiStock: this.bakery.stock(),
      andagiFreshness: Math.round(this.bakery.averageFreshness(this.minute) * 100) / 100,
      waiting: queueStats.waitingPeople,
      riding: queueStats.ridingPeople,
      done: queueStats.done,
      leftAngry: queueStats.leftAngry,
      averageSatisfaction: queueStats.averageSatisfaction,
      averageWait: queueStats.averageWait,
      passengersCarried: this.stats.passengersCarried,
      stampsCollected: this.stats.stampsCollected,
      stampCompletions: this.rally.completions,
      onTimeTrips: this.stats.onTimeTrips,
      questsActive: this.quests.active().length,
      questsCompleted: this.quests.completedCount,
      fleet,
      replayEvents: this.replay.events.length,
      replayHead: this.replay.headHash,
      stats: { ...this.stats },
    };
  }
  snapshot() {
    return {
      seed: String(this.seed),
      minute: this.minute,
      day: this.day,
      dayOfYear: this.dayOfYear,
      rng: this.rng.serialize(),
      network: this.network.serialize(),
      timetable: this.timetable.serialize(),
      trains: this.trains.map((t) => t.serialize()),
      bots: [...this.bots.entries()].map(([id, bot]) => [id, bot.serialize()]),
      queue: this.queue.serialize(),
      economy: this.economy.serialize(),
      bakery: this.bakery.serialize(),
      sky: this.sky.serialize(),
      deer: this.deer.serialize(),
      rally: this.rally.serialize(),
      quests: this.quests.serialize(),
      festivals: this.festivals.serialize(),
      crew: this.crew.serialize(),
      decorations: this.decorations.serialize(),
      replay: this.replay.serialize(),
      stats: { ...this.stats },
      lastKm: this.lastKm,
      passengerSeq: this.passengerSeq,
    };
  }
  stateHash() {
    const snap = this.snapshot();
    delete snap.replay;
    return stateHash(snap);
  }
  saveGame(label = "mofumofu save") {
    return wrapSave(this.snapshot(), { label, savedAtMinute: this.minute });
  }
  static loadGame(save) {
    const state = unwrapSave(save);
    const problems = validateStateShape(state);
    if (problems.length) {
      throw new Error(`bad save state: ${problems.join(", ")}`);
    }
    const sim = Object.create(TrainSim.prototype);
    sim.seed = state.seed;
    sim.rng = Rng.deserialize(state.rng);
    sim.minute = state.minute;
    sim.day = state.day;
    sim.dayOfYear = state.dayOfYear;
    sim.network = Network.deserialize(state.network);
    sim.lines = LINES;
    sim.timetable = Timetable.deserialize(sim.network, sim.lines, state.timetable);
    sim.queue = PassengerQueue.deserialize(state.queue);
    sim.economy = Economy.deserialize(state.economy);
    sim.bakery = AndagiBakery.deserialize(state.bakery);
    sim.sky = CloudSky.deserialize(state.sky);
    sim.deer = DeerGuest.deserialize(state.deer);
    sim.rally = StampRally.deserialize(state.rally);
    sim.quests = QuestBoard.deserialize(new Rng(`${state.seed}:quests`), state.quests);
    sim.festivals = FestivalPlanner.deserialize(state.festivals);
    sim.festival = sim.festivals.activeFestival;
    sim.crew = NpcCrew.deserialize(new Rng(`${state.seed}:crew`), state.crew);
    sim.decorations = Decorations.deserialize(state.decorations);
    sim.replay = ReplayLog.deserialize(state.replay);
    sim.trains = state.trains.map((data) => TrainUnit.deserialize(data));
    sim.bots = new Map((state.bots || []).map(([id, data]) => [id, DriverBot.deserialize(data)]));
    for (const train of sim.trains) {
      if (!sim.bots.has(train.id)) {
        sim.bots.set(train.id, new DriverBot());
      }
    }
    sim.stats = { ...state.stats };
    sim.lastKm = state.lastKm ?? 0;
    sim.passengerSeq = state.passengerSeq ?? 0;
    sim.lastAutosaveMinute = state.minute;
    return sim;
  }
  asciiMap() {
    return renderAsciiMap(this.network, { trains: this.trains, clouds: this.sky.clouds, deer: this.deer });
  }
  departureBoard(stationId = "mofumofu") {
    return renderDepartureBoard(this.timetable, this.network, stationId, this.minute);
  }
  hud() {
    return renderHud(this.report());
  }
  canvasFrame() {
    return canvasCommands(this.network, { trains: this.trains, clouds: this.sky.clouds, deer: this.deer, title: `Mofumofu Railway day ${this.day} ${formatClock(this.minute)}` });
  }
}
export function createSim(options = {}) {
  resetPassengerCounter(0);
  return new TrainSim(options);
}
export { clamp };
