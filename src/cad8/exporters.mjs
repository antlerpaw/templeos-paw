import { clamp } from './units.mjs';
import { index, sliceXY, gridSummary } from './grid.mjs';
import { temperatureStats } from './analysis.mjs';
const COLORMAPS = {
jet: [
[0.0, 0, 0, 143],
[0.125, 0, 0, 255],
[0.375, 0, 255, 255],
[0.5, 128, 255, 128],
[0.625, 255, 255, 0],
[0.875, 255, 0, 0],
[1.0, 128, 0, 0],
],
viridis: [
[0.0, 68, 1, 84],
[0.25, 59, 82, 139],
[0.5, 33, 145, 140],
[0.75, 94, 201, 98],
[1.0, 253, 231, 37],
],
inferno: [
[0.0, 0, 0, 4],
[0.25, 87, 16, 110],
[0.5, 188, 55, 84],
[0.75, 249, 142, 9],
[1.0, 252, 255, 164],
],
turbo: [
[0.0, 48, 18, 59],
[0.25, 70, 107, 227],
[0.5, 26, 196, 128],
[0.75, 251, 183, 40],
[1.0, 122, 4, 3],
],
grayscale: [
[0.0, 0, 0, 0],
[1.0, 255, 255, 255],
],
};
export function listColormaps() {
return Object.keys(COLORMAPS);
}
export function colormapColor(name, fraction) {
const stops = COLORMAPS[name];
if (!stops) throw new RangeError(`unknown colormap ${name}`);
const t = clamp(fraction, 0, 1);
for (let i = 1; i < stops.length; i++) {
if (t <= stops[i][0]) {
const [t0, r0, g0, b0] = stops[i - 1];
const [t1, r1, g1, b1] = stops[i];
const f = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
return [
Math.round(r0 + (r1 - r0) * f),
Math.round(g0 + (g1 - g0) * f),
Math.round(b0 + (b1 - b0) * f),
];
}
}
const last = stops[stops.length - 1];
return [last[1], last[2], last[3]];
}
export function colorToHex(rgb) {
return '#' + rgb.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
}
function scaleRange(grid, options) {
const stats = temperatureStats(grid);
let min = options.min ?? stats.min;
let max = options.max ?? stats.max;
if (max === min) max = min + 1;
return { min, max, stats };
}
export function exportCSV(grid, options = {}) {
const k = options.k ?? 0;
const lines = [];
if (options.header !== false) {
lines.push('i,j,k,x_m,y_m,z_m,temperature_K,temperature_C,conductivity_W_mK,source_W_m3,material');
}
for (let kk = 0; kk < grid.nz; kk++) {
if (options.slice && kk !== k) continue;
for (let j = 0; j < grid.ny; j++) {
for (let i = 0; i < grid.nx; i++) {
const idx = index(grid, i, j, kk);
const x = (i + 0.5) * grid.dx;
const y = (j + 0.5) * grid.dy;
const z = (kk + 0.5) * grid.dz;
const t = grid.temperature[idx];
lines.push([
i,
j,
kk,
x.toExponential(6),
y.toExponential(6),
z.toExponential(6),
t.toFixed(4),
(t - 273.15).toFixed(4),
grid.conductivity[idx],
grid.source[idx].toExponential(4),
grid.materialName[idx],
].join(','));
}
}
}
return lines.join('\n') + '\n';
}
export function exportSliceCSV(grid, k = 0) {
const rows = sliceXY(grid, k);
return rows.map((row) => row.map((v) => v.toFixed(3)).join(',')).join('\n') + '\n';
}
export function exportProfileCSV(profile) {
const lines = ['position_m,temperature_K'];
for (const point of profile) {
const position = point.x ?? point.y ?? point.z;
lines.push(`${position},${point.temperature}`);
}
return lines.join('\n') + '\n';
}
export function exportJSON(grid, options = {}) {
const data = {
summary: gridSummary(grid),
stats: temperatureStats(grid),
units: {
temperature: 'K',
length: 'm',
conductivity: 'W/(m K)',
source: 'W/m3',
},
dimensions: { nx: grid.nx, ny: grid.ny, nz: grid.nz },
spacing: { dx: grid.dx, dy: grid.dy, dz: grid.dz },
};
if (options.includeField !== false) {
data.temperature = Array.from(grid.temperature);
data.conductivity = Array.from(grid.conductivity);
data.source = Array.from(grid.source);
data.material = [...grid.materialName];
}
if (options.slice !== undefined) {
data.sliceXY = sliceXY(grid, options.slice);
}
return JSON.stringify(data, null, options.indent ?? 2);
}
export function exportPPM(grid, options = {}) {
const k = options.k ?? 0;
const colormap = options.colormap ?? 'jet';
const { min, max } = scaleRange(grid, options);
const lines = ['P3', `${grid.nx} ${grid.ny}`, '255'];
for (let j = grid.ny - 1; j >= 0; j--) {
const row = [];
for (let i = 0; i < grid.nx; i++) {
const t = grid.temperature[index(grid, i, j, k)];
const [r, g, b] = colormapColor(colormap, (t - min) / (max - min));
row.push(`${r} ${g} ${b}`);
}
lines.push(row.join(' '));
}
return lines.join('\n') + '\n';
}
export function exportPPMBinary(grid, options = {}) {
const k = options.k ?? 0;
const colormap = options.colormap ?? 'jet';
const { min, max } = scaleRange(grid, options);
const header = `P6\n${grid.nx} ${grid.ny}\n255\n`;
const bytes = new Uint8Array(header.length + grid.nx * grid.ny * 3);
for (let i = 0; i < header.length; i++) {
bytes[i] = header.charCodeAt(i);
}
let offset = header.length;
for (let j = grid.ny - 1; j >= 0; j--) {
for (let i = 0; i < grid.nx; i++) {
const t = grid.temperature[index(grid, i, j, k)];
const [r, g, b] = colormapColor(colormap, (t - min) / (max - min));
bytes[offset++] = r;
bytes[offset++] = g;
bytes[offset++] = b;
}
}
return bytes;
}
export function exportSVG(grid, options = {}) {
const k = options.k ?? 0;
const colormap = options.colormap ?? 'jet';
const cellSize = options.cellSize ?? 12;
const width = grid.nx * cellSize;
const height = grid.ny * cellSize;
const legendWidth = 90;
const { min, max, stats } = scaleRange(grid, options);
const parts = [];
parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width + legendWidth}" height="${height + 40}" viewBox="0 0 ${width + legendWidth} ${height + 40}">`);
parts.push(`<title>${escapeXml(options.title ?? 'Temperature field')}</title>`);
parts.push(`<rect x="0" y="0" width="${width + legendWidth}" height="${height + 40}" fill="white"/>`);
for (let j = 0; j < grid.ny; j++) {
for (let i = 0; i < grid.nx; i++) {
const t = grid.temperature[index(grid, i, j, k)];
const color = colorToHex(colormapColor(colormap, (t - min) / (max - min)));
const svgY = (grid.ny - 1 - j) * cellSize;
parts.push(`<rect x="${i * cellSize}" y="${svgY}" width="${cellSize}" height="${cellSize}" fill="${color}"><title>${t.toFixed(2)} K</title></rect>`);
}
}
for (let s = 0; s < 20; s++) {
const fraction = s / 19;
const color = colorToHex(colormapColor(colormap, fraction));
const y = height - (s + 1) * height / 20;
parts.push(`<rect x="${width + 10}" y="${y}" width="18" height="${height / 20 + 1}" fill="${color}"/>`);
}
parts.push(`<text x="${width + 34}" y="14" font-family="monospace" font-size="11">${max.toFixed(1)} K</text>`);
parts.push(`<text x="${width + 34}" y="${height}" font-family="monospace" font-size="11">${min.toFixed(1)} K</text>`);
parts.push(`<text x="0" y="${height + 24}" font-family="monospace" font-size="12">min ${stats.min.toFixed(2)} K, max ${stats.max.toFixed(2)} K, mean ${stats.mean.toFixed(2)} K, t=${grid.time.toFixed(3)} s</text>`);
parts.push('</svg>');
return parts.join('\n') + '\n';
}
export function exportVTK(grid) {
const lines = [];
lines.push('# vtk DataFile Version 3.0');
lines.push('cad8 thermal field');
lines.push('ASCII');
lines.push('DATASET STRUCTURED_POINTS');
lines.push(`DIMENSIONS ${grid.nx} ${grid.ny} ${grid.nz}`);
lines.push(`ORIGIN ${grid.dx / 2} ${grid.dy / 2} ${grid.dz / 2}`);
lines.push(`SPACING ${grid.dx} ${grid.dy} ${grid.dz}`);
lines.push(`POINT_DATA ${grid.n}`);
lines.push('SCALARS temperature_K float');
lines.push('LOOKUP_TABLE default');
for (let idx = 0; idx < grid.n; idx++) {
lines.push(grid.temperature[idx].toFixed(5));
}
lines.push('SCALARS conductivity_W_mK float');
lines.push('LOOKUP_TABLE default');
for (let idx = 0; idx < grid.n; idx++) {
lines.push(String(grid.conductivity[idx]));
}
return lines.join('\n') + '\n';
}
export function exportSummaryText(grid) {
const summary = gridSummary(grid);
const stats = temperatureStats(grid);
const lines = [];
lines.push('cad8 thermal summary');
lines.push(`grid ${summary.nx} x ${summary.ny} x ${summary.nz} (${summary.cells} cells, ${summary.dimension}D)`);
lines.push(`domain ${summary.lx} x ${summary.ly} x ${summary.lz} m`);
lines.push(`spacing dx=${summary.dx} dy=${summary.dy} dz=${summary.dz} m`);
lines.push(`time ${summary.time} s, steps ${summary.stepCount}`);
lines.push(`temperature min ${stats.min.toFixed(3)} K (${(stats.min - 273.15).toFixed(2)} C)`);
lines.push(`temperature max ${stats.max.toFixed(3)} K (${(stats.max - 273.15).toFixed(2)} C)`);
lines.push(`temperature mean ${stats.mean.toFixed(3)} K, std ${stats.stdDev.toFixed(3)} K`);
return lines.join('\n') + '\n';
}
export function asciiHeatmap(grid, options = {}) {
const k = options.k ?? 0;
const chars = options.chars ?? ' .:-=+*#%@';
const { min, max } = scaleRange(grid, options);
const lines = [];
for (let j = grid.ny - 1; j >= 0; j--) {
let line = '';
for (let i = 0; i < grid.nx; i++) {
const t = grid.temperature[index(grid, i, j, k)];
const fraction = clamp((t - min) / (max - min), 0, 1);
line += chars[Math.floor(fraction * (chars.length - 1))];
}
lines.push(line);
}
return lines.join('\n');
}
function escapeXml(text) {
return String(text)
.replace(/&/g, '&amp;')
.replace(/</g, '&lt;')
.replace(/>/g, '&gt;')
.replace(/"/g, '&quot;');
}
