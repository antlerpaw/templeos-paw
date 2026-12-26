export * from './project.mjs';
export * from './pianoroll.mjs';
export * from './tracker.mjs';
export * from './synthpresets.mjs';
export * from './mixer.mjs';
export * from './beepsongs.mjs';
export * from './history.mjs';
export * from './render.mjs';
import { createDemoProject, renderProject, analyzeRender } from './render.mjs';
import { exportProjectWav } from './render.mjs';
export function studioDemo(opts = {}) {
  const project = createDemoProject(opts);
  const rendered = renderProject(project, { tailSeconds: 0.4 });
  const analysis = analyzeRender(rendered);
  return { project, rendered, analysis, summary: project.summary() };
}
export function studioDemoWav(opts = {}) {
  const project = createDemoProject(opts);
  return exportProjectWav(project, { tailSeconds: 0.4 });
}
