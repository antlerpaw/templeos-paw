import { awardStamps } from './progression.mjs';
import { spawnCustomer } from './customers.mjs';
import { clamp, requireCondition } from './util.mjs';

export const AFTERNOON_EVENTS = [
  {
    id: 'deer_visit',
    name: 'jelonek zagląda przez okno',
    weight: 3,
    seasons: ['spring', 'summer', 'autumn', 'winter'],
    message: 'jelonek-gość przyszedł po coś słodkiego 🦌',
  },
  {
    id: 'cloud_shape',
    name: 'chmura w kształcie sata andagi',
    weight: 2,
    seasons: ['spring', 'summer', 'autumn'],
    message: 'wszyscy patrzą w niebo, cierpliwość rośnie ☁',
  },
  {
    id: 'grandma_gift',
    name: 'babcia przynosi składniki',
    weight: 2,
    seasons: ['spring', 'summer', 'autumn', 'winter'],
    message: 'babcia z sąsiedztwa zostawiła koszyk dobroci',
  },
  {
    id: 'stamp_rally_moment',
    name: 'chwila pieczątkowa',
    weight: 1.5,
    seasons: ['spring', 'summer', 'autumn', 'winter'],
    message: 'ktoś znalazł pieczątkę w kształcie chmurki ✿',
  },
  {
    id: 'rain_shower',
    name: 'krótki deszczyk',
    weight: 1.5,
    seasons: ['spring', 'summer', 'autumn'],
    message: 'deszcz zagania gości pod markizę',
  },
  {
    id: 'sleepy_afternoon',
    name: 'senne popołudnie',
    weight: 2,
    seasons: ['spring', 'summer', 'autumn', 'winter'],
    message: 'powolne popołudnie... nikt się nie spieszy (-_-) zzz',
  },
  {
    id: 'cat_nap',
    name: 'kot śpi na stoliku',
    weight: 1.2,
    seasons: ['spring', 'summer', 'autumn', 'winter'],
    message: 'kot stały bywalec zajął najlepszy stolik (=^･ω･^=)',
  },
  {
    id: 'melon_truck',
    name: 'wóz z melonami',
    weight: 1.2,
    seasons: ['summer'],
    message: 'melony potaniały na targu!',
  },
  {
    id: 'first_snow_moment',
    name: 'pierwszy śnieg',
    weight: 1.5,
    seasons: ['winter'],
    message: 'śnieg jak cukier puder na sata andagi',
  },
  {
    id: 'poet_reading',
    name: 'poeta czyta przy herbacie',
    weight: 1,
    seasons: ['autumn', 'winter'],
    message: 'wiersz o chmurach poprawia reputację',
  },
];

export function eligibleEvents(state) {
  return AFTERNOON_EVENTS.filter((event) => event.seasons.includes(state.season));
}

export function applyAfternoonEvent(state, eventId, rng) {
  const def = AFTERNOON_EVENTS.find((event) => event.id === eventId);
  requireCondition(def, 'no_event', `nieznane wydarzenie: ${eventId}`);
  const result = { id: def.id, name: def.name, message: def.message, effects: {} };
  switch (def.id) {
    case 'deer_visit': {
      if (state.customers.length < state.seats) {
        const deer = spawnCustomer(state, rng, { archetypeId: 'deer_guest' });
        result.effects.customerId = deer.id;
        result.effects.order = deer.orderName;
      } else {
        result.effects.waitingOutside = true;
        state.reputation = clamp(state.reputation + 1, 0, 100);
      }
      break;
    }
    case 'cloud_shape': {
      for (const customer of state.customers) {
        customer.patience += 60;
        customer.maxPatience += 60;
        customer.mood = clamp(customer.mood + 0.1, 0, 1);
      }
      result.effects.customersCalmed = state.customers.length;
      break;
    }
    case 'grandma_gift': {
      const gifts = ['flour', 'egg', 'brown_sugar', 'milk', 'strawberry'];
      result.effects.gifts = {};
      for (const ingId of gifts) {
        const qty = rng.int(1, 4);
        state.inventory[ingId] = (state.inventory[ingId] ?? 0) + qty;
        result.effects.gifts[ingId] = qty;
      }
      break;
    }
    case 'stamp_rally_moment': {
      result.effects.stamps = awardStamps(state, 1, 'cloud');
      break;
    }
    case 'rain_shower': {
      state.weather = { id: 'rainy', name: 'deszczowo', patience: 0.9, traffic: 0.8 };
      for (const customer of state.customers) customer.patience += 40;
      result.effects.weather = 'rainy';
      break;
    }
    case 'sleepy_afternoon': {
      for (const customer of state.customers) {
        customer.patience += 90;
        customer.maxPatience += 90;
      }
      state.spawnCooldown += 60;
      result.effects.patienceBonus = 90;
      break;
    }
    case 'cat_nap': {
      state.reputation = clamp(state.reputation + 2, 0, 100);
      result.effects.reputation = 2;
      if (state.customers.length < state.seats) {
        const cat = spawnCustomer(state, rng, { archetypeId: 'cat_regular' });
        result.effects.customerId = cat.id;
      }
      break;
    }
    case 'melon_truck': {
      state.market.multipliers.melon = clamp((state.market.multipliers.melon ?? 1) * 0.6, 0.5, 1.9);
      result.effects.melonMultiplier = state.market.multipliers.melon;
      break;
    }
    case 'first_snow_moment': {
      state.weather = { id: 'snowy', name: 'śnieżnie', patience: 1.15, traffic: 0.85 };
      result.effects.stamps = awardStamps(state, 1, 'star');
      break;
    }
    case 'poet_reading': {
      state.reputation = clamp(state.reputation + 3, 0, 100);
      result.effects.reputation = 3;
      break;
    }
    default:
      break;
  }
  state.log.push({ tick: state.tick, day: state.day, type: 'event', message: def.message });
  if (!state.eventsSeen) state.eventsSeen = {};
  state.eventsSeen[def.id] = (state.eventsSeen[def.id] ?? 0) + 1;
  return result;
}

export function maybeTriggerEvent(state, rng, probability = 0.004) {
  if (!rng.chance(probability)) return null;
  const entries = eligibleEvents(state).map((event) => ({ value: event, weight: event.weight }));
  const picked = rng.weighted(entries);
  return applyAfternoonEvent(state, picked.id, rng);
}

export function eventCatalogue(state) {
  return eligibleEvents(state).map((event) => ({
    id: event.id,
    name: event.name,
    seen: state.eventsSeen?.[event.id] ?? 0,
    message: event.message,
  }));
}

export function deerFriendship(state) {
  const served = state.stats.servedByArchetype.deer_guest ?? 0;
  const regular = state.regulars.deer_guest ?? { visits: 0, happiness: 0 };
  const cushion = state.upgrades.deer_cushion ?? 0;
  let title = 'jelonek jeszcze się przygląda';
  if (served >= 20) title = 'jelonek mieszka w sercu kuchni 🦌';
  else if (served >= 10) title = 'jelonek jest stałym gościem';
  else if (served >= 3) title = 'jelonek wraca po sata andagi';
  else if (served >= 1) title = 'jelonek spróbował i machnął uszami';
  return { served, visits: regular.visits, happiness: regular.happiness, cushionLevel: cushion, title };
}
