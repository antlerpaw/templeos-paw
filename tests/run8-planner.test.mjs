import test from "node:test";
import assert from "node:assert/strict";
import {
  WorldState, checkConditions, applyEffects, Goal, pickGoal,
  Action, ActionLibrary, GOAPPlanner, PlanCache, CachedPlanner,
  HTNPlanner, createTravelDomain, questDomain,
  Curves, UtilityAI, survivalUtility, NeedsSystem,
  Sequence, Selector, Parallel, Inverter, Retry, Repeat, Condition, ActionNode,
  Status, BehaviorTree, guardBehaviorTree, Wait, Cooldown,
  Blackboard, SharedBlackboard,
  PlanExecutor, Agent, ReactiveExecutor,
  Coordinator, TaskBoard, MessageBus, assignByHungarianGreedy,
  Grid, findPath, smoothPath, lineOfSight, floodFill, PathFollower, FlowField, compressPath,
  FiniteStateMachine, createPatrolFSM, HierarchicalFSM, npcFSM,
  createScenario, solveScenario, demoPath,
} from "../src/planner/index.mjs";

test("world state conditions with operators and effects", () => {
  const ws = new WorldState({ health: 80, items: ["axe"], alive: true });
  assert.equal(ws.satisfies({ health: { op: "gte", value: 50 } }), true);
  assert.equal(ws.satisfies({ items: { op: "includes", value: "axe" } }), true);
  assert.equal(checkConditions(ws, { health: { op: "lt", value: 10 } }).ok, false);
  const next = applyEffects(ws, { health: { op: "sub", value: 30 }, items: { op: "append", value: "wood" } });
  assert.equal(next.get("health"), 50);
  assert.deepEqual(next.get("items"), ["axe", "wood"]);
  assert.equal(ws.get("health"), 80);
  assert.equal(ws.diff(next).changed.health.to, 50);
});

test("GOAP finds cheapest sequence (woodcutter)", () => {
  const { plan } = solveScenario("woodcutter");
  assert.ok(plan);
  assert.deepEqual(plan.names(), ["goToShed", "getAxe", "goToForest", "chopWood", "returnHome", "makeFire"]);
  assert.equal(plan.isValidFrom({ atHome: true }, { fireLit: true }), true);
});

test("GOAP prefers cheaper alternative and respects preconditions", () => {
  const { scenario, plan } = solveScenario("cooking");
  assert.ok(plan);
  assert.equal(plan.names().at(-1), "serveMeal");
  assert.ok(!plan.names().includes("orderTakeout"));
  assert.equal(plan.isValidFrom(scenario.initial, { served: true }), true);
});

test("GOAP regression planner finds valid sequence", () => {
  const { regressionPlan } = solveScenario("woodcutter");
  assert.ok(regressionPlan);
  assert.equal(regressionPlan.isValidFrom({ atHome: true }, { fireLit: true }), true);
  assert.equal(regressionPlan.names().at(-1), "makeFire");
});

test("GOAP returns null for unreachable goal and explains failure", () => {
  const scenario = createScenario("combat");
  const plan = scenario.planner.plan({}, { enemyDefeated: true, inRange: true, weaponDrawn: true, hasLoot: true, safe: true });
  const report = scenario.planner.explainFailure({}, { moon: true });
  assert.deepEqual(report.unreachableKeys, ["moon"]);
  assert.equal(scenario.planner.plan({}, { moon: true }), null);
  assert.ok(plan === null || plan.isValidFrom({}, { enemyDefeated: true }));
});

test("GOAP already-satisfied goal gives empty plan; partial plan option", () => {
  const planner = new GOAPPlanner([new Action("a", { effects: { x: true }, cost: 1 })]);
  assert.equal(planner.plan({ x: true }, { x: true }).length, 0);
  const partial = planner.plan({}, { x: true, y: true }, { allowPartial: true });
  assert.equal(partial.metadata.partial, true);
  assert.deepEqual(partial.names(), ["a"]);
});

test("action library validation and producers", () => {
  const lib = new ActionLibrary([
    new Action("getKey", { effects: { hasKey: true }, cost: 1 }),
    new Action("unlock", { preconditions: { hasKey: true, hasMagic: true }, effects: { open: true }, cost: 1 }),
  ]);
  assert.deepEqual(lib.producersOf("hasKey").map((a) => a.name), ["getKey"]);
  assert.ok(lib.validate().some((p) => p.key === "hasMagic"));
  assert.deepEqual(lib.applicable({}).map((a) => a.name), ["getKey"]);
});

test("plan cache hits and invalidates", () => {
  const planner = new GOAPPlanner([new Action("a", { effects: { x: true }, cost: 1 })]);
  const cached = new CachedPlanner(planner, new PlanCache(4));
  assert.deepEqual(cached.plan({}, { x: true }).names(), ["a"]);
  assert.deepEqual(cached.plan({}, { x: true }).names(), ["a"]);
  assert.equal(cached.hits, 1);
  assert.equal(cached.misses, 1);
});

test("HTN decomposition picks train method and backtracks to car/foot", () => {
  const planner = new HTNPlanner(createTravelDomain());
  const train = planner.plan({ atHome: true, hasMoney: true }, "travel");
  assert.deepEqual(train.names(), ["walkToStation", "buyTicket", "rideTrain"]);
  assert.equal(train.finalState.get("atDestination"), true);
  const car = planner.plan({ atHome: true, hasCar: true, hasFuel: true }, "travel");
  assert.deepEqual(car.names(), ["driveCar"]);
  const foot = planner.plan({ atHome: true }, "travel");
  assert.deepEqual(foot.names(), ["walkAllWay"]);
});

test("HTN quest domain heroic vs sneaky and execution", async () => {
  const planner = new HTNPlanner(questDomain());
  const heroic = planner.plan({ hasMoney: true }, "completeQuest");
  assert.ok(heroic.names().includes("fightDragon"));
  const sneaky = planner.plan({ stealthy: true }, "completeQuest");
  assert.ok(sneaky.names().includes("sneakPastDragon"));
  const result = await planner.executePlan(sneaky, { stealthy: true });
  assert.equal(result.ok, true);
  assert.equal(result.state.get("atVillage"), true);
  assert.equal(planner.plan({}, "completeQuest"), null);
});

test("utility curves shapes", () => {
  assert.equal(Curves.linear(0.5), 0.5);
  assert.equal(Curves.inverse(0.25), 0.75);
  assert.ok(Curves.quadratic(0.5) < 0.5);
  assert.ok(Curves.sqrt(0.25) === 0.5);
  assert.ok(Curves.sigmoid(0.9) > 0.9);
  assert.ok(Curves.sigmoid(0.1) < 0.1);
  assert.equal(Curves.step(0.6, 0.5), 1);
  assert.ok(Curves.bell(0.5) > Curves.bell(0));
  assert.equal(Curves.piecewise([[0, 0], [0.5, 1], [1, 0]])(0.5), 1);
});

test("utility AI chooses flee under danger, eat when hungry", () => {
  const ai = survivalUtility();
  const flee = ai.choose({ hunger: 0.1, tiredness: 0.1, danger: 1, health: 0.2, curiosity: 0.1, potions: 0 });
  assert.equal(flee.name, "flee");
  const ai2 = survivalUtility();
  const eat = ai2.choose({ hunger: 1, tiredness: 0, danger: 0, health: 1, curiosity: 0, potions: 0 });
  assert.equal(eat.name, "eat");
  const explained = ai2.explain({ hunger: 1, tiredness: 0, danger: 0, health: 1, curiosity: 0, potions: 0 });
  assert.equal(explained[0].name, "eat");
  assert.ok(explained[0].considerations.length >= 1);
});

test("needs system urgency and decay", () => {
  const needs = new NeedsSystem([
    { name: "food", value: 0.9, decayPerTick: 0.1 },
    { name: "sleep", value: 0.5, decayPerTick: 0.01 },
  ]);
  needs.tick(5);
  assert.equal(needs.get("food").value, 0.4);
  assert.equal(needs.mostUrgent().name, "food");
  needs.get("food").satisfy(0.6);
  assert.equal(needs.mostUrgent().name, "sleep");
});

test("behavior tree sequence/selector/inverter/retry/repeat", () => {
  let attempts = 0;
  const flaky = new ActionNode("flaky", () => (++attempts >= 3 ? Status.SUCCESS : Status.FAILURE));
  assert.equal(new Retry(flaky, 5).tick({}), Status.SUCCESS);
  assert.equal(attempts, 3);
  assert.equal(new Inverter(new Condition("no", () => false)).tick({}), Status.SUCCESS);
  const seq = new Sequence([new Condition("yes", () => true), new ActionNode("ok", () => true)]);
  assert.equal(seq.tick({}), Status.SUCCESS);
  const sel = new Selector([new Condition("no", () => false), new ActionNode("ok", () => true)]);
  assert.equal(sel.tick({}), Status.SUCCESS);
  let count = 0;
  const rep = new Repeat(new ActionNode("inc", () => { count += 1; return Status.SUCCESS; }), 4);
  assert.equal(rep.tick({}), Status.SUCCESS);
  assert.equal(count, 4);
});

test("behavior tree parallel, wait, cooldown, guard tree with blackboard", () => {
  const par = new Parallel(
    [new ActionNode("a", () => true), new ActionNode("b", () => true)],
    { successThreshold: 2 },
  );
  assert.equal(par.tick({}), Status.SUCCESS);
  const tree = new BehaviorTree(new Sequence([new Wait(3), new ActionNode("done", () => true)]));
  assert.deepEqual(tree.runUntilDone({}, 10), { status: Status.SUCCESS, ticks: 3 });
  const bb = new Blackboard({ enemyVisible: false, energy: 0.9 });
  const guard = guardBehaviorTree(bb);
  assert.equal(guard.tick({}), Status.SUCCESS);
  assert.equal(bb.get("mode"), "patrol");
  bb.set("enemyVisible", true);
  guard.tick({});
  assert.equal(bb.get("mode"), "chase");
  const cd = new Cooldown(new ActionNode("x", () => true), 5);
  assert.equal(cd.tick({ now: 0 }), Status.SUCCESS);
  assert.equal(cd.tick({ now: 1 }), Status.FAILURE);
  assert.equal(cd.tick({ now: 6 }), Status.SUCCESS);
});

test("blackboard subscribe, scoped, shared claims", async () => {
  const bb = new SharedBlackboard();
  const seen = [];
  const off = bb.subscribe("hp", (e) => seen.push(e.value));
  bb.set("hp", 10);
  bb.set("hp", 10);
  bb.set("hp", 7);
  off();
  bb.set("hp", 3);
  assert.deepEqual(seen, [10, 7]);
  const scoped = bb.child("agent1");
  scoped.set("mode", "patrol");
  assert.equal(bb.get("agent1.mode"), "patrol");
  assert.deepEqual(scoped.keys(), ["mode"]);
  assert.equal(bb.claim("sword", "alice", 10, 0), true);
  assert.equal(bb.claim("sword", "bob", 10, 1), false);
  assert.equal(bb.claimOwner("sword", 5), "alice");
  assert.deepEqual(bb.expireClaims(11), ["sword"]);
  bb.set("ready", true);
  assert.equal(await bb.waitFor("ready"), true);
});

test("executor executes plan and replans on failure", async () => {
  let bridgeFixed = false;
  const actions = [
    new Action("crossBridge", {
      preconditions: { atRiver: true },
      effects: { across: true },
      cost: 1,
      execute: () => (bridgeFixed ? true : false),
    }),
    new Action("fixBridge", { preconditions: { atRiver: true }, effects: { bridgeOk: true }, cost: 1, execute: () => { bridgeFixed = true; return true; } }),
    new Action("crossFixedBridge", { preconditions: { bridgeOk: true }, effects: { across: true }, cost: 2 }),
  ];
  const planner = new GOAPPlanner(actions);
  const executor = new PlanExecutor({ planner, maxReplans: 3 });
  const result = await executor.executeWithReplan({ atRiver: true }, { across: true });
  assert.equal(result.ok, true);
  assert.ok(result.replans >= 1);
  assert.equal(result.state.get("across"), true);
  assert.ok(executor.events.some((e) => e.type === "replan"));
});

test("executor replans when world changes mid-plan (observe)", async () => {
  const actions = [
    new Action("getKey", { effects: { hasKey: true }, cost: 1 }),
    new Action("unlock", { preconditions: { hasKey: true }, effects: { open: true }, cost: 1 }),
    new Action("pickLock", { effects: { open: true }, cost: 5 }),
  ];
  const planner = new GOAPPlanner(actions);
  const executor = new PlanExecutor({ planner, maxReplans: 3 });
  let sabotaged = false;
  const result = await executor.executeWithReplan({}, { open: true }, {
    observe: (state, index) => {
      if (index === 0 && !sabotaged) { sabotaged = true; return state.without(["hasKey"]).set("keyLost", true); }
      return null;
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.state.get("open"), true);
});

test("agent + reactive executor reaches goal despite disturbance", async () => {
  const scenario = createScenario("woodcutter");
  const agent = new Agent("osaka", { state: { atHome: true, hasMoney: true }, planner: scenario.planner });
  const reactive = new ReactiveExecutor(agent, { maxTicks: 30 });
  const result = await reactive.run(scenario.goal);
  assert.equal(result.ok, true);
  assert.equal(result.state.get("fireLit"), true);
  assert.ok(result.completed.length >= 1);
});

test("multi-agent coordination allocates cheapest capable agent and runs", async () => {
  const scenario = createScenario("woodcutter");
  const coordinator = new Coordinator();
  const near = new Agent("near", { state: { atHome: true }, planner: new GOAPPlanner(scenario.actions) });
  const rich = new Agent("rich", { state: { atHome: true, hasMoney: true }, planner: new GOAPPlanner(scenario.actions) });
  const incapable = new Agent("idle", { state: {}, planner: null });
  coordinator.register(near, ["chop"]);
  coordinator.register(rich, ["chop"]);
  coordinator.register(incapable, []);
  const { task, assignee } = coordinator.allocate({ name: "make fire", goal: scenario.goal, requiredCapabilities: ["chop"] });
  assert.ok(assignee === "near" || assignee === "rich");
  const result = await coordinator.runTask(task.id);
  assert.equal(result.ok, true);
  assert.equal(coordinator.board.get(task.id).status, "done");
  assert.equal(coordinator.claimResource("axe", "near", 5), true);
  assert.equal(coordinator.claimResource("axe", "rich", 5), false);
  coordinator.releaseResource("axe", "near");
  assert.equal(coordinator.claimResource("axe", "rich", 5), true);
});

test("coordination conflict detection and greedy assignment", () => {
  const coordinator = new Coordinator();
  const a = new Action("takeAxe", { effects: { axeOwner: "a" }, metadata: { resource: "axe" } });
  const b = new Action("takeAxe2", { effects: { axeOwner: "b" }, metadata: { resource: "axe" } });
  const conflicts = coordinator.detectConflicts({
    alice: { steps: [{ action: a }] },
    bob: { steps: [{ action: b }] },
  });
  assert.ok(conflicts.length >= 1);
  const { delayed } = coordinator.resolveByPriority(
    { alice: { steps: [{ action: a }] }, bob: { steps: [{ action: b }] } },
    { alice: 10, bob: 1 },
  );
  assert.ok(delayed.bob >= 1);
  const assignment = assignByHungarianGreedy([[1, 9], [9, 2]]);
  assert.deepEqual(assignment.assignment, [0, 1]);
  assert.equal(assignment.totalCost, 3);
  const board = new TaskBoard();
  const task = board.post({ name: "x" });
  board.bid(task.id, "alice", 5);
  board.bid(task.id, "bob", 2);
  assert.equal(board.award(task.id).agent, "bob");
  const bus = new MessageBus();
  const got = [];
  bus.subscribe("hi", (e) => got.push(e.message));
  bus.publish("hi", "sata andagi", "osaka");
  assert.deepEqual(got, ["sata andagi"]);
});

test("grid A* finds path around walls, diagonal, weighted cost", () => {
  const grid = Grid.fromRows([
    ".....",
    ".###.",
    ".....",
  ]);
  const result = findPath(grid, { x: 0, y: 1 }, { x: 4, y: 1 });
  assert.ok(result);
  assert.equal(result.path[0].x, 0);
  assert.equal(result.path.at(-1).x, 4);
  for (const p of result.path) assert.equal(grid.isBlocked(p.x, p.y), false);
  const diag = findPath(new Grid(5, 5), { x: 0, y: 0 }, { x: 4, y: 4 }, { diagonal: true });
  assert.equal(diag.path.length, 5);
  assert.ok(Math.abs(diag.cost - 4 * Math.SQRT2) < 1e-9);
  const blocked = Grid.fromRows([".#.", "###", ".#."]);
  assert.equal(findPath(blocked, { x: 0, y: 0 }, { x: 2, y: 2 }), null);
});

test("path smoothing, line of sight, compression, follower, flow field", () => {
  const grid = new Grid(6, 6);
  const raw = findPath(grid, { x: 0, y: 0 }, { x: 5, y: 5 }, { diagonal: false }).path;
  const smoothed = smoothPath(grid, raw);
  assert.ok(smoothed.length <= raw.length);
  assert.equal(lineOfSight(grid, { x: 0, y: 0 }, { x: 5, y: 5 }), true);
  grid.block(2, 2);
  assert.equal(lineOfSight(grid, { x: 0, y: 0 }, { x: 5, y: 5 }), false);
  const compressed = compressPath([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }]);
  assert.deepEqual(compressed, [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }]);
  const follower = new PathFollower([{ x: 0, y: 0 }, { x: 3, y: 0 }], { speed: 1 });
  follower.advance(1);
  assert.equal(follower.position.x, 1);
  follower.advance(5);
  assert.equal(follower.done, true);
  const flow = new FlowField(new Grid(5, 5), { x: 4, y: 4 });
  assert.equal(flow.distanceAt(4, 4), 0);
  assert.ok(flow.directionAt(0, 0));
  const dist = floodFill(new Grid(3, 3), { x: 0, y: 0 });
  assert.equal(dist.get("2,2"), 4);
  const demo = demoPath();
  assert.ok(demo && demo.path.length > 1);
});

test("FSM transitions, guards, global flee/dead, patrol scenario", () => {
  const context = { enemyVisible: false, enemyDistance: 10, health: 100 };
  const fsm = createPatrolFSM(context);
  assert.equal(fsm.stateName, "idle");
  fsm.send("start");
  assert.equal(fsm.stateName, "patrol");
  context.enemyVisible = true;
  fsm.update();
  assert.equal(fsm.stateName, "chase");
  context.enemyDistance = 1;
  fsm.update();
  assert.equal(fsm.stateName, "attack");
  context.health = 10;
  fsm.update();
  assert.equal(fsm.stateName, "flee");
  fsm.send("die");
  assert.equal(fsm.stateName, "dead");
  assert.ok(fsm.reachableFrom("idle").includes("patrol"));
  assert.ok(fsm.history.length >= 4);
});

test("hierarchical FSM and npc day cycle", () => {
  const context = { timeOfDay: "dawn" };
  const npc = npcFSM(context);
  context.timeOfDay = "morning";
  npc.update();
  assert.equal(npc.stateName, "work");
  context.timeOfDay = "noon";
  npc.update();
  assert.equal(npc.stateName, "eat");
  const parent = new HierarchicalFSM("npc");
  const combat = new FiniteStateMachine();
  combat.addState("aim");
  combat.addState("shoot");
  combat.addTransition("aim", "shoot", null, { event: "fire" });
  parent.machine.addState("peaceful");
  parent.addChild("combat", combat);
  parent.machine.addTransition("peaceful", "combat", null, { event: "threat" });
  parent.start("peaceful");
  parent.send("threat");
  assert.deepEqual(parent.path, ["combat", "aim"]);
  parent.send("fire");
  assert.deepEqual(parent.path, ["combat", "shoot"]);
});

test("goal picking by priority", () => {
  const goals = [
    new Goal("minor", { x: true }, { priority: 1 }),
    new Goal("major", { y: true }, { priority: 10 }),
    new Goal("done", { z: true }, { priority: 99 }),
  ];
  assert.equal(pickGoal({ z: true }, goals).name, "major");
});

test("utility AI cooldown and top-k", () => {
  const ai = new UtilityAI();
  ai.addAction({ name: "special", baseScore: 0.9, cooldown: 10 });
  ai.addAction({ name: "normal", baseScore: 0.5 });
  assert.equal(ai.choose({}, 0).name, "special");
  assert.equal(ai.choose({}, 1).name, "normal");
  assert.equal(ai.chooseTopK({}, 2, 20).length, 2);
});
