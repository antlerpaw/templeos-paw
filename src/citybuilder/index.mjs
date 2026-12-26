export { City, createCity } from "./city.mjs";
export { CityBot, buildCityWithBot, botScore } from "./bot.mjs";
export { Grid, ValueNoise, DIRS4, DIRS8, makeTile, manhattan, euclidean, chebyshev, rectOverlap, rectContains, rectPerimeter } from "./grid.mjs";
export { Rng, hashSeed, clamp, lerp, smoothstep, round2, fnv1a } from "./rng.mjs";
export {
  BUILDINGS, ZONES, TERRAINS, POLICIES, MILESTONES, DISASTERS, DIFFICULTIES,
  ROAD_COST, ROAD_UPKEEP, ZONE_COST, BULLDOZE_COST,
  buildingDef, isAutoBuilding, placeableBuildings, autoTypeForZone, levelCapacity, serviceTypes,
} from "./catalog.mjs";
export {
  MinHeap, astar, dijkstraField, pathFromField, reachableSet, connectedComponents,
  findRoadPath, nearestRoadTile, hasRoadAccess, roadAccessPoints, commuteField, traceTraffic,
} from "./pathfinding.mjs";
export {
  computeNetworks, networkSummary, utilityWarnings, requiredUtilities, generationTotals,
  isConductive, networkPassable, networkStepCost, MAX_NETWORK_DISTANCE, buildingTiles, buildingCenter,
} from "./networks.mjs";
export {
  spreadField, computePollution, computeServices, serviceCoverage, allServiceCoverage,
  computeLandValue, tileHappiness, computeHappiness, crimeRate, healthIndex, educationIndex,
} from "./fields.mjs";
export {
  workforce, employmentStats, computeDemand, taxIncome, upkeepCosts, policyEffects,
  loanTerms, creditRating, budgetForecast, gdpEstimate, incomeLevel, validateTaxes,
} from "./economy.mjs";
export { disasterChance, rollDisaster, applyDisaster, disasterMessage, repairBuilding, repairAll } from "./disasters.mjs";
export {
  currentTitle, nextMilestone, milestoneProgress, checkMilestones, GOALS, evaluateGoals, advisorTips,
} from "./milestones.mjs";
export {
  tileGlyph, scaleGlyph, roadGlyph, renderAscii, legendLine, monthName, tileColor,
  renderCommands, heatColor, applyRenderCommands, reportText, sparkline,
} from "./render.mjs";
export {
  SAVE_VERSION, serializeCity, serializeBuilding, checksumOf, saveToJson, parseSave,
  validateSave, applySaveToCity, saveSummary,
} from "./save.mjs";
export {
  buildingCensus, landUse, districtReport, districtName, roadNetworkAudit, utilityPlan,
  estimateUtilityGrowth, serviceGaps, happinessDistribution, growthForecast, zoningAudit,
  cityAudit, compareCities,
} from "./analysis.mjs";
import { City } from "./city.mjs";
import { CityBot } from "./bot.mjs";
export function demoCity(months = 48) {
  const city = new City({ name: "Sata Andagi Town", seed: "osaka-🍩", terrain: false });
  const bot = new CityBot(city);
  const report = bot.run(months);
  return { city, bot, report, ascii: city.renderAscii(), text: city.report() };
}
export default City;
