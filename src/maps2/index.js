// maps2 — offline vector-tile toolkit for TempleOS-paw run9.
// MVT encode/decode, style layers, label placement, offline pack
// manifests/deltas, routing with contraction hierarchies, geocoding.

export * as geo from './geo.js';
export * as mvt from './mvt.js';
export * as style from './style.js';
export * as labels from './labels.js';
export * as pack from './pack.js';
export * as routing from './routing.js';
export * as geocode from './geocode.js';

export {
  lonLatToTile, tileToBBox, tilesForBBox, haversineMeters,
} from './geo.js';
export {
  encodeTile, decodeTile, GeomType, geoJsonToMvtFeature, mvtFeatureToGeoJson,
} from './mvt.js';
export {
  createStyle, validateStyle, evaluateExpression, evaluateFilter,
  resolveLayer, layersAtZoom,
} from './style.js';
export { placeLabels, labelAlongLine, CollisionIndex } from './labels.js';
export {
  createManifest, diffManifests, applyDelta, planDownload, hashBytes,
} from './pack.js';
export {
  buildGraph, shortestPath, contractGraph, chQuery, routeInstructions,
} from './routing.js';
export { Geocoder, Trie, normalizeText } from './geocode.js';
