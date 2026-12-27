export * from './core.mjs';
export * from './catalogs.mjs';
export * from './hydrology.mjs';
export * from './hydrograph.mjs';
export * from './routing.mjs';
export * from './reservoirs.mjs';
export * from './channels.mjs';
export * from './pipes.mjs';
export * from './pumps.mjs';
export * from './flood.mjs';
export * from './erosion-quality.mjs';
export * from './export.mjs';
import { catalogSummary } from './catalogs.mjs';
export const CAD15_MODULE = {
  id: 'cad15',
  name: 'water2',
  version: '2.0.0',
  systems: [
    'scs-hydrology', 'idf-design-storms', 'infiltration', 'unit-hydrographs',
    'muskingum-routing', 'reservoir-routing', 'open-channels', 'pipe-hydraulics',
    'pumps', 'flood-profile-1d', 'erosion', 'water-quality', 'export',
  ],
};
export function moduleInfo() {
  return { ...CAD15_MODULE, catalogs: catalogSummary() };
}
