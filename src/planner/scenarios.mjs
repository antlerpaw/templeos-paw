import { Action } from "./action.mjs";
import { GOAPPlanner } from "./goap-planner.mjs";
import { Goal } from "./world-state.mjs";
import { UtilityAI } from "./utility.mjs";
import { Sequence, Selector, Condition, ActionNode, Status, BehaviorTree } from "./behavior-tree.mjs";
import { HTNDomain } from "./htn.mjs";
import { Grid, findPath } from "./pathfinding.mjs";
import { FiniteStateMachine } from "./fsm.mjs";
export function woodcutterActions() {
  return [
    new Action("getAxe", { preconditions: { atShed: true }, effects: { hasAxe: true }, cost: 1 }),
    new Action("goToShed", { preconditions: { atHome: true }, effects: { atHome: false, atShed: true }, cost: 1 }),
    new Action("goToForest", { preconditions: { hasAxe: true }, effects: { atShed: false, atHome: false, atForest: true }, cost: 2 }),
    new Action("chopWood", { preconditions: { atForest: true, hasAxe: true }, effects: { hasWood: true }, cost: 3 }),
    new Action("returnHome", { preconditions: { hasWood: true }, effects: { atForest: false, atHome: true }, cost: 2 }),
    new Action("makeFire", { preconditions: { atHome: true, hasWood: true }, effects: { fireLit: true, hasWood: false }, cost: 1 }),
    new Action("buyWood", { preconditions: { hasMoney: true, atHome: true }, effects: { hasWood: true, hasMoney: false }, cost: 5 }),
  ];
}
export function cookingActions() {
  return [
    new Action("openFridge", { effects: { fridgeOpen: true }, cost: 1 }),
    new Action("takeIngredients", { preconditions: { fridgeOpen: true }, effects: { hasIngredients: true }, cost: 1 }),
    new Action("chopVegetables", { preconditions: { hasIngredients: true, hasKnife: true }, effects: { vegetablesChopped: true }, cost: 2 }),
    new Action("findKnife", { effects: { hasKnife: true }, cost: 1 }),
    new Action("heatPan", { preconditions: { hasPan: true }, effects: { panHot: true }, cost: 1 }),
    new Action("findPan", { effects: { hasPan: true }, cost: 1 }),
    new Action("cookMeal", { preconditions: { vegetablesChopped: true, panHot: true }, effects: { mealReady: true }, cost: 3 }),
    new Action("serveMeal", { preconditions: { mealReady: true }, effects: { served: true, mealReady: false }, cost: 1 }),
    new Action("orderTakeout", { preconditions: { hasMoney: true }, effects: { served: true, hasMoney: false }, cost: 8 }),
  ];
}
export function combatActions() {
  return [
    new Action("drawWeapon", { preconditions: { hasWeapon: true }, effects: { weaponDrawn: true }, cost: 1 }),
    new Action("findWeapon", { effects: { hasWeapon: true }, cost: 2 }),
    new Action("moveIntoRange", { preconditions: { enemyVisible: true }, effects: { inRange: true }, cost: 2 }),
    new Action("attack", { preconditions: { weaponDrawn: true, inRange: true }, effects: { enemyDefeated: true }, cost: 3 }),
    new Action("heal", { preconditions: { hasPotion: true }, effects: { healthy: true, hasPotion: false }, cost: 1 }),
    new Action("flee", { effects: { safe: true, enemyVisible: false }, cost: 2 }),
    new Action("loot", { preconditions: { enemyDefeated: true }, effects: { hasLoot: true }, cost: 1 }),
  ];
}
export function snakeActions() {
  return [
    new Action("seekFood", { preconditions: { foodVisible: true }, effects: { nearFood: true }, cost: 2 }),
    new Action("eatFood", { preconditions: { nearFood: true }, effects: { fed: true, nearFood: false, scoreUp: true }, cost: 1 }),
    new Action("avoidWall", { preconditions: { wallAhead: true }, effects: { wallAhead: false, safe: true }, cost: 1 }),
    new Action("turnLeft", { effects: { heading: "left" }, cost: 1 }),
    new Action("turnRight", { effects: { heading: "right" }, cost: 1 }),
    new Action("activateCloudClock", { preconditions: { fed: true }, effects: { cloudClockActive: true }, cost: 2 }),
    new Action("collectSataAndagi", { preconditions: { nearFood: true }, effects: { hasSataAndagi: true, happy: true }, cost: 1 }),
  ];
}
export function createScenario(name) {
  const scenarios = {
    woodcutter: {
      actions: woodcutterActions(),
      initial: { atHome: true },
      goal: new Goal("fire", { fireLit: true }),
    },
    cooking: {
      actions: cookingActions(),
      initial: {},
      goal: new Goal("serve", { served: true }),
    },
    combat: {
      actions: combatActions(),
      initial: { enemyVisible: true, hasWeapon: true },
      goal: new Goal("defeat", { enemyDefeated: true }),
    },
    snake: {
      actions: snakeActions(),
      initial: { foodVisible: true },
      goal: new Goal("cloudClock", { cloudClockActive: true }),
    },
  };
  const scenario = scenarios[name];
  if (!scenario) throw new Error(`unknown scenario ${name}`);
  return { ...scenario, planner: new GOAPPlanner(scenario.actions) };
}
export function solveScenario(name) {
  const scenario = createScenario(name);
  const plan = scenario.planner.plan(scenario.initial, scenario.goal);
  const regressionPlan = scenario.planner.planRegression(scenario.initial, scenario.goal);
  return { scenario, plan, regressionPlan };
}
export function survivalUtility() {
  const ai = new UtilityAI({ inertia: 0.05 });
  ai.addAction({
    name: "eat",
    considerations: [{ name: "hunger", input: "hunger", curve: "quadratic" }],
  });
  ai.addAction({
    name: "sleep",
    considerations: [{ name: "tiredness", input: "tiredness", curve: "smoothstep" }],
  });
  ai.addAction({
    name: "flee",
    considerations: [
      { name: "danger", input: "danger", curve: "sigmoid" },
      { name: "health", input: "health", curve: "inverse" },
    ],
  });
  ai.addAction({
    name: "explore",
    considerations: [{ name: "curiosity", input: "curiosity", curve: "linear" }],
    baseScore: 0.05,
  });
  ai.addAction({
    name: "heal",
    considerations: [
      { name: "health", input: "health", curve: "inverse" },
      { name: "potions", input: "potions", min: 0, max: 3, curve: "step", curveParams: 0.01 },
    ],
  });
  return ai;
}
export function guardBehaviorTree(blackboard) {
  const tree = new Selector([
    new Sequence([
      new Condition("enemyVisible", (ctx) => Boolean(ctx.blackboard?.get("enemyVisible"))),
      new ActionNode("chase", (ctx) => {
        ctx.blackboard?.set("mode", "chase");
        return Status.SUCCESS;
      }),
    ]),
    new Sequence([
      new Condition("tired", (ctx) => (ctx.blackboard?.get("energy") ?? 1) < 0.2),
      new ActionNode("rest", (ctx) => {
        ctx.blackboard?.set("mode", "rest");
        ctx.blackboard?.set("energy", 1);
        return Status.SUCCESS;
      }),
    ]),
    new ActionNode("patrol", (ctx) => {
      ctx.blackboard?.set("mode", "patrol");
      return Status.SUCCESS;
    }),
  ]);
  return new BehaviorTree(tree, { blackboard });
}
export function questDomain() {
  const domain = new HTNDomain("quest");
  domain.primitive("talkToElder", { effects: { questAccepted: true }, cost: 1 });
  domain.primitive("travelToCave", { preconditions: { questAccepted: true }, effects: { atCave: true }, cost: 2 });
  domain.primitive("fightDragon", { preconditions: { atCave: true, hasSword: true }, effects: { dragonDefeated: true }, cost: 5 });
  domain.primitive("sneakPastDragon", { preconditions: { atCave: true, stealthy: true }, effects: { dragonDefeated: true }, cost: 3 });
  domain.primitive("takeTreasure", { preconditions: { dragonDefeated: true }, effects: { hasTreasure: true }, cost: 1 });
  domain.primitive("returnToVillage", { preconditions: { hasTreasure: true }, effects: { atVillage: true }, cost: 2 });
  domain.primitive("buySword", { preconditions: { hasMoney: true }, effects: { hasSword: true, hasMoney: false }, cost: 2 });
  domain.compound("completeQuest");
  domain.method("completeQuest", "heroic", {
    priority: 10,
    subtasks: ["talkToElder", "buySword", "travelToCave", "fightDragon", "takeTreasure", "returnToVillage"],
  });
  domain.method("completeQuest", "sneaky", {
    priority: 5,
    subtasks: ["talkToElder", "travelToCave", "sneakPastDragon", "takeTreasure", "returnToVillage"],
  });
  return domain;
}
export function demoGrid() {
  return Grid.fromRows([
    "..........",
    ".####.....",
    ".#...###..",
    ".#.~....#.",
    ".#.####.#.",
    "...~....#.",
    ".######.#.",
    "..........",
  ]);
}
export function demoPath() {
  const grid = demoGrid();
  return findPath(grid, { x: 0, y: 0 }, { x: 9, y: 7 }, { diagonal: true, smooth: true });
}
export function npcFSM(context = {}) {
  const fsm = new FiniteStateMachine({ context });
  for (const name of ["idle", "wander", "work", "eat", "sleep", "socialize"]) fsm.addState(name);
  fsm.addTransition("idle", "work", (c) => c.timeOfDay === "morning");
  fsm.addTransition("work", "eat", (c) => c.timeOfDay === "noon");
  fsm.addTransition("eat", "work", (c) => c.timeOfDay === "afternoon");
  fsm.addTransition("work", "socialize", (c) => c.timeOfDay === "evening");
  fsm.addTransition("socialize", "sleep", (c) => c.timeOfDay === "night");
  fsm.addTransition("sleep", "idle", (c) => c.timeOfDay === "dawn");
  fsm.addTransition("idle", "wander", null, { event: "bored" });
  fsm.addTransition("wander", "idle", null, { event: "arrived" });
  fsm.start("idle");
  return fsm;
}
export function benchmarkPlanner(iterations = 50) {
  const names = ["woodcutter", "cooking", "combat", "snake"];
  const results = {};
  for (const name of names) {
    const scenario = createScenario(name);
    const started = Date.now();
    let plan = null;
    for (let i = 0; i < iterations; i++) plan = scenario.planner.plan(scenario.initial, scenario.goal);
    results[name] = {
      iterations,
      elapsedMs: Date.now() - started,
      planLength: plan?.length ?? null,
      planCost: plan?.totalCost ?? null,
      expanded: scenario.planner.lastStats?.expanded ?? null,
    };
  }
  return results;
}
