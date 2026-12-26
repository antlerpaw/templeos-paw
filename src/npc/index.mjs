// TempleOS-paw NPC engine: public API surface.

export {
  Rng, hashSeed, mix32, clamp, lerp, approach, smoothstep,
  distance, manhattan, chebyshev, keyOf, parseKey, IdAllocator, EventLog,
} from './rng.mjs';

export {
  Tile, TILE_DEFS, WORKSTATION_KINDS, TileMap,
  generateVillageMap, describeTile,
} from './world.mjs';

export {
  BinaryHeap, heuristic, stepCost, findPath, pathCost, validatePath,
  simplifyCollinear, smoothPath, straightWalkable, expandWaypoints,
  PathCache, PathFollower, findPathToNearest, crowdMap,
} from './pathfinding.mjs';

export {
  CURRENCY, ITEMS, itemDef, Inventory, PROFESSION_OFFERS, Market,
  OfferBook, executeTrade, hagglePrice, appraiseInventory,
} from './trading.mjs';

export {
  DAY_TICKS, hourOfTick, minuteOfTick, dayOfTick, phaseForHour,
  PROFESSIONS, PROFESSION_IDS, generateName, NpcState, levelForXp,
  Npc, createNpcRoster,
} from './npc.mjs';

export {
  reputationTier, priceModifierFor, ReputationSystem,
  DEED_KINDS, deedMagnitude,
} from './reputation.mjs';

export {
  Grammar, villageGrammar, timeGreeting, evaluateCondition,
  DialogueTree, defaultDialogueTree, ConversationMemory,
  DialogueSession, moodAdjustedPriceFactor,
} from './dialogue.mjs';

export {
  QuestType, QuestState, Quest, QuestGenerator, QuestLog,
} from './quests.mjs';

export {
  WEATHERS, Player, VillageSimulation, simulate,
} from './village.mjs';
