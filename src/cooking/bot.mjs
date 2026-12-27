import { recipe } from './data.mjs';
import { applyAction, createGame, gameSummary, score, DAY_LENGTH } from './engine.mjs';
import { missingIngredients, quotePurchase, menuReport } from './economy.mjs';
import { jobProgress, freeSlots } from './kitchen.mjs';
import { patienceRatio } from './customers.mjs';
import { questReport, upgradeReport } from './progression.mjs';

export const BOT_PROFILES = {
  gentle: { buyBuffer: 2, upgradeReserve: 260, greet: true, finishAt: 0.98, maxWaitToCook: 0.85 },
  greedy: { buyBuffer: 1, upgradeReserve: 90, greet: false, finishAt: 0.94, maxWaitToCook: 0.95 },
  perfectionist: { buyBuffer: 3, upgradeReserve: 180, greet: true, finishAt: 1.0, maxWaitToCook: 0.8 },
  deer_friend: { buyBuffer: 2, upgradeReserve: 200, greet: true, finishAt: 0.99, maxWaitToCook: 0.9, deerFirst: true },
};

export function botServeReady(state, actions) {
  for (const customer of [...state.customers]) {
    const dish = state.dishes.find((d) => d.recipeId === customer.orderRecipeId)
      ?? (patienceRatio(customer) < 0.15 ? state.dishes[0] : undefined);
    if (dish) {
      actions.push({ type: 'serve', customerId: customer.id, dishId: dish.id });
      applyAction(state, actions[actions.length - 1]);
    }
  }
}

export function botFinishJobs(state, profile, actions) {
  for (const job of [...state.cooking]) {
    const progress = jobProgress(job);
    const urgent = job.customerId
      ? state.customers.find((c) => c.id === job.customerId && patienceRatio(c) < 0.2)
      : false;
    if (progress.doneness >= profile.finishAt || progress.doneness > 1.25 || urgent) {
      actions.push({ type: 'finish', jobId: job.id });
      applyAction(state, actions[actions.length - 1]);
    } else if (progress.doneness > 0.45 && progress.doneness < 0.55 && job.flips === 0) {
      actions.push({ type: 'flip', jobId: job.id });
      applyAction(state, actions[actions.length - 1]);
    }
  }
}

export function botBuyMissing(state, profile, actions) {
  const needed = {};
  for (const customer of state.customers) {
    const alreadyCooking = state.cooking.some((j) => j.customerId === customer.id)
      || state.dishes.some((d) => d.recipeId === customer.orderRecipeId);
    if (alreadyCooking) continue;
    for (const [ingId, qty] of Object.entries(missingIngredients(state, customer.orderRecipeId))) {
      needed[ingId] = Math.max(needed[ingId] ?? 0, qty + profile.buyBuffer);
    }
  }
  for (const [ingId, qty] of Object.entries(needed)) {
    const quote = quotePurchase(state, ingId, qty);
    if (quote.affordable && state.coins - quote.total > 15) {
      actions.push({ type: 'buy', ingredientId: ingId, qty });
      applyAction(state, actions[actions.length - 1]);
    } else {
      const small = quotePurchase(state, ingId, Math.max(1, qty - profile.buyBuffer));
      if (small.affordable) {
        actions.push({ type: 'buy', ingredientId: ingId, qty: small.qty });
        applyAction(state, actions[actions.length - 1]);
      }
    }
  }
}

export function botStartCooking(state, profile, actions) {
  const sorted = [...state.customers].sort((a, b) => {
    if (profile.deerFirst) {
      const deerA = a.archetypeId === 'deer_guest' ? 0 : 1;
      const deerB = b.archetypeId === 'deer_guest' ? 0 : 1;
      if (deerA !== deerB) return deerA - deerB;
    }
    return patienceRatio(a) - patienceRatio(b);
  });
  for (const customer of sorted) {
    if (patienceRatio(customer) > profile.maxWaitToCook && state.customers.length > 2) continue;
    const covered = state.cooking.some((j) => j.customerId === customer.id)
      || state.dishes.some((d) => d.recipeId === customer.orderRecipeId);
    if (covered) continue;
    const def = recipe(customer.orderRecipeId);
    if (freeSlots(state, def.station) <= 0) continue;
    if (Object.keys(missingIngredients(state, def.id)).length > 0) continue;
    actions.push({ type: 'cook_for', customerId: customer.id });
    applyAction(state, actions[actions.length - 1]);
  }
}

export function botHousekeeping(state, profile, actions) {
  if (profile.greet) {
    for (const customer of state.customers) {
      if (!customer.greeted) {
        actions.push({ type: 'greet', customerId: customer.id });
        applyAction(state, actions[actions.length - 1]);
      }
    }
  }
  if (state.tick % 50 === 0) {
    const claimable = questReport(state).some((q) => q.done && !q.claimed);
    if (claimable) {
      actions.push({ type: 'claim_all' });
      applyAction(state, actions[actions.length - 1]);
    }
  }
  if (state.tick % 120 === 0 && state.coins > profile.upgradeReserve) {
    const candidates = upgradeReport(state)
      .filter((u) => u.nextCost !== null && state.coins - u.nextCost > profile.upgradeReserve / 2)
      .sort((a, b) => a.nextCost - b.nextCost);
    if (candidates.length) {
      actions.push({ type: 'upgrade', upgradeId: candidates[0].id });
      applyAction(state, actions[actions.length - 1]);
    }
  }
}

export function botStep(state, profileName = 'gentle') {
  const profile = BOT_PROFILES[profileName] ?? BOT_PROFILES.gentle;
  const actions = [];
  botServeReady(state, actions);
  botFinishJobs(state, profile, actions);
  botServeReady(state, actions);
  botBuyMissing(state, profile, actions);
  botStartCooking(state, profile, actions);
  botHousekeeping(state, profile, actions);
  applyAction(state, { type: 'tick', dt: 1 });
  actions.push({ type: 'tick', dt: 1 });
  return actions;
}

export function simulateBot(seed = 42, days = 3, profileName = 'gentle', options = {}) {
  const state = createGame(seed, options);
  const totalTicks = days * DAY_LENGTH;
  const daily = [];
  let lastDay = state.day;
  for (let i = 0; i < totalTicks && !state.gameOver; i++) {
    botStep(state, profileName);
    if (state.day !== lastDay) {
      daily.push({ day: lastDay, ...gameSummary(state), score: score(state) });
      lastDay = state.day;
    }
  }
  return {
    state,
    summary: gameSummary(state),
    score: score(state),
    daily,
    menuTop: menuReport(state).slice(0, 5),
    actionsCount: state.actions.length,
  };
}

export function compareBots(seed = 42, days = 2) {
  return Object.keys(BOT_PROFILES).map((profile) => {
    const result = simulateBot(seed, days, profile);
    return {
      profile,
      score: result.score,
      coins: result.summary.coins,
      served: result.summary.served,
      perfect: result.summary.perfect,
      stamps: result.summary.stamps,
      reputation: result.summary.reputation,
    };
  }).sort((a, b) => b.score - a.score);
}

export function botExplain(state, profileName = 'gentle') {
  const profile = BOT_PROFILES[profileName] ?? BOT_PROFILES.gentle;
  const lines = [];
  lines.push(`profil: ${profileName}, kończy dania przy doneness ${profile.finishAt}`);
  lines.push(`goście: ${state.customers.length}/${state.seats}, gotuje się: ${state.cooking.length}, gotowe: ${state.dishes.length}`);
  for (const customer of state.customers) {
    lines.push(`- ${customer.name} chce ${customer.orderName}, cierpliwość ${Math.round(patienceRatio(customer) * 100)}%`);
  }
  return lines;
}
