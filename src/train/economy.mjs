import { average, clamp, roundTo, sum } from "./util.mjs";
export const FARE_CLASSES = {
  full: { multiplier: 1, label: "full" },
  discount: { multiplier: 0.55, label: "discount" },
  senior: { multiplier: 0.5, label: "senior" },
  pass: { multiplier: 0.35, label: "pass" },
  free: { multiplier: 0, label: "free" },
};
export function fareFor(passenger, pricing = {}) {
  const base = pricing.baseFare ?? 2.4;
  const perKm = pricing.perKm ?? 0.32;
  const perZone = pricing.perZone ?? 0.7;
  const klass = FARE_CLASSES[passenger.fareClass] || FARE_CLASSES.full;
  let fare = base + passenger.distanceKm * perKm + Math.max(0, passenger.zones - 1) * perZone;
  fare *= klass.multiplier;
  if (pricing.peak && passenger.fareClass === "full") {
    fare *= pricing.peakMultiplier ?? 1.25;
  }
  if (pricing.festival && passenger.fareClass === "tourist") {
    fare *= 1.1;
  }
  if (pricing.deerDay) {
    fare *= 0.9;
  }
  return roundTo(Math.max(0, fare), 0.05);
}
export function priceElasticity(price, referencePrice, sensitivity = 0.8) {
  if (referencePrice <= 0) {
    return 1;
  }
  const ratio = price / referencePrice;
  return clamp(Math.pow(ratio, -sensitivity), 0.25, 2.2);
}
export class Ledger {
  constructor(startingBalance = 10000) {
    this.balance = startingBalance;
    this.entries = [];
    this.counter = 0;
  }
  post(category, amount, minute = 0, note = "") {
    if (!Number.isFinite(amount)) {
      throw new Error("ledger amount must be finite");
    }
    this.counter += 1;
    const entry = { id: `led-${this.counter}`, category, amount: roundTo(amount, 0.01), minute, note, balanceAfter: 0 };
    this.balance = roundTo(this.balance + entry.amount, 0.01);
    entry.balanceAfter = this.balance;
    this.entries.push(entry);
    return entry;
  }
  revenue(category, amount, minute, note) {
    return this.post(category, Math.abs(amount), minute, note);
  }
  expense(category, amount, minute, note) {
    return this.post(category, -Math.abs(amount), minute, note);
  }
  totalByCategory(category) {
    return sum(this.entries.filter((e) => e.category === category), (e) => e.amount);
  }
  summary() {
    const byCategory = {};
    for (const entry of this.entries) {
      byCategory[entry.category] = roundTo((byCategory[entry.category] || 0) + entry.amount, 0.01);
    }
    const income = sum(this.entries.filter((e) => e.amount > 0), (e) => e.amount);
    const spending = -sum(this.entries.filter((e) => e.amount < 0), (e) => e.amount);
    return {
      balance: this.balance,
      income: roundTo(income, 0.01),
      spending: roundTo(spending, 0.01),
      profit: roundTo(income - spending, 0.01),
      entries: this.entries.length,
      byCategory,
    };
  }
  dailySummary(dayStart, dayEnd) {
    const slice = this.entries.filter((e) => e.minute >= dayStart && e.minute < dayEnd);
    return {
      income: roundTo(sum(slice.filter((e) => e.amount > 0), (e) => e.amount), 0.01),
      spending: roundTo(-sum(slice.filter((e) => e.amount < 0), (e) => e.amount), 0.01),
      entries: slice.length,
    };
  }
  serialize() {
    return { balance: this.balance, counter: this.counter, entries: this.entries.slice(-500).map((e) => ({ ...e })) };
  }
  static deserialize(data) {
    const ledger = new Ledger(data.balance ?? 0);
    ledger.counter = data.counter ?? 0;
    ledger.entries = (data.entries || []).map((e) => ({ ...e }));
    return ledger;
  }
}
export class Economy {
  constructor(options = {}) {
    this.ledger = new Ledger(options.startingBalance ?? 12000);
    this.pricing = {
      baseFare: options.baseFare ?? 2.4,
      perKm: options.perKm ?? 0.32,
      perZone: options.perZone ?? 0.7,
      andagiPrice: options.andagiPrice ?? 3.2,
      stampBookPrice: options.stampBookPrice ?? 4.5,
      peakMultiplier: 1.25,
    };
    this.loan = options.loan ?? 0;
    this.loanRateDaily = options.loanRateDaily ?? 0.004;
    this.subsidyDaily = options.subsidyDaily ?? 180;
    this.ticketsSold = 0;
    this.andagiSold = 0;
    this.stampBooksSold = 0;
  }
  isPeak(minute) {
    const hour = minute / 60;
    return (hour >= 7 && hour <= 9.5) || (hour >= 16.5 && hour <= 19);
  }
  sellTicket(passenger, minute, context = {}) {
    const fare = fareFor(passenger, { ...this.pricing, peak: this.isPeak(minute), ...context });
    const total = roundTo(fare * passenger.groupSize, 0.01);
    passenger.farePaid = total;
    this.ticketsSold += passenger.groupSize;
    if (total > 0) {
      this.ledger.revenue("tickets", total, minute, passenger.id);
    }
    return total;
  }
  sellAndagi(count, minute, freshness = 1) {
    if (count <= 0) {
      return 0;
    }
    const discount = freshness < 0.5 ? 0.7 : 1;
    const total = roundTo(count * this.pricing.andagiPrice * discount, 0.01);
    this.andagiSold += count;
    this.ledger.revenue("andagi", total, minute, `${count} pcs`);
    return total;
  }
  sellStampBook(count, minute) {
    if (count <= 0) {
      return 0;
    }
    const total = roundTo(count * this.pricing.stampBookPrice, 0.01);
    this.stampBooksSold += count;
    this.ledger.revenue("stamp-books", total, minute, "");
    return total;
  }
  payOperatingCosts(minute, context = {}) {
    const trains = context.activeTrains ?? 1;
    const km = context.kmTravelled ?? 0;
    const energy = km * (context.energyPerKm ?? 0.55);
    const staff = trains * (context.staffPerTrainHour ?? 14) * ((context.minutes ?? 60) / 60);
    const maintenance = km * 0.18;
    this.ledger.expense("energy", energy, minute, "");
    this.ledger.expense("staff", staff, minute, "");
    if (maintenance > 0) {
      this.ledger.expense("maintenance", maintenance, minute, "");
    }
    return { energy, staff, maintenance, total: energy + staff + maintenance };
  }
  bakeCosts(count, minute) {
    const cost = count * 0.85;
    this.ledger.expense("andagi-ingredients", cost, minute, `${count} pcs`);
    return cost;
  }
  festivalCosts(minute, scale = 1) {
    const cost = 240 * scale;
    this.ledger.expense("festival", cost, minute, "");
    return cost;
  }
  questReward(amount, minute, label) {
    this.ledger.revenue("quest-reward", amount, minute, label);
    return amount;
  }
  dailySettlement(minute, context = {}) {
    const interest = this.loan * this.loanRateDaily;
    if (interest > 0) {
      this.ledger.expense("loan-interest", interest, minute, "");
    }
    if (this.subsidyDaily > 0) {
      this.ledger.revenue("subsidy", this.subsidyDaily, minute, "town of mofumofu");
    }
    const stationUpkeep = (context.stations ?? 8) * 22;
    this.ledger.expense("station-upkeep", stationUpkeep, minute, "");
    return { interest, subsidy: this.subsidyDaily, stationUpkeep, balance: this.ledger.balance };
  }
  takeLoan(amount, minute) {
    if (amount <= 0) {
      throw new Error("loan must be positive");
    }
    this.loan += amount;
    this.ledger.revenue("loan", amount, minute, "");
    return this.loan;
  }
  repayLoan(amount, minute) {
    const paid = Math.min(amount, this.loan, Math.max(0, this.ledger.balance));
    if (paid > 0) {
      this.loan -= paid;
      this.ledger.expense("loan-repay", paid, minute, "");
    }
    return paid;
  }
  adjustPricing(changes) {
    for (const key of ["baseFare", "perKm", "perZone", "andagiPrice", "stampBookPrice"]) {
      if (Number.isFinite(changes[key])) {
        this.pricing[key] = clamp(changes[key], 0, 50);
      }
    }
    return { ...this.pricing };
  }
  demandOutlook() {
    const reference = 2.4;
    return {
      fareElasticity: priceElasticity(this.pricing.baseFare, reference),
      andagiElasticity: priceElasticity(this.pricing.andagiPrice, 3.2, 1.1),
      verdict: this.pricing.baseFare > 4 ? "pricey" : this.pricing.baseFare < 1.6 ? "very cheap" : "cozy",
    };
  }
  health() {
    const summary = this.ledger.summary();
    let status = "cozy";
    if (this.ledger.balance < 0) {
      status = "in the red";
    } else if (this.ledger.balance < 1500) {
      status = "tight";
    } else if (summary.profit > 2000) {
      status = "thriving";
    }
    return { ...summary, loan: this.loan, status, ticketsSold: this.ticketsSold, andagiSold: this.andagiSold };
  }
  breakEvenPassengers(dailyCosts) {
    const avgFare = average([fareFor({ fareClass: "full", distanceKm: 6, zones: 2 }, this.pricing), fareFor({ fareClass: "discount", distanceKm: 4, zones: 1 }, this.pricing)]);
    if (avgFare <= 0) {
      return Infinity;
    }
    return Math.ceil(dailyCosts / avgFare);
  }
  serialize() {
    return {
      ledger: this.ledger.serialize(),
      pricing: { ...this.pricing },
      loan: this.loan,
      ticketsSold: this.ticketsSold,
      andagiSold: this.andagiSold,
      stampBooksSold: this.stampBooksSold,
    };
  }
  static deserialize(data) {
    const economy = new Economy({ startingBalance: data.ledger.balance, loan: data.loan });
    economy.ledger = Ledger.deserialize(data.ledger);
    economy.pricing = { ...economy.pricing, ...data.pricing };
    economy.ticketsSold = data.ticketsSold ?? 0;
    economy.andagiSold = data.andagiSold ?? 0;
    economy.stampBooksSold = data.stampBooksSold ?? 0;
    return economy;
  }
}
