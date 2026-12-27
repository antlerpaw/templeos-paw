export * from "./core.mjs";
export * from "./pipes.mjs";
export * from "./network.mjs";
export * from "./pumps.mjs";
export * from "./openchannel.mjs";
export * from "./transient.mjs";
export * from "./tanks.mjs";
export * from "./catalog.mjs";
export * from "./export.mjs";
export * from "./validation.mjs";
import * as core from "./core.mjs";
import * as pipes from "./pipes.mjs";
import * as network from "./network.mjs";
import * as pumps from "./pumps.mjs";
import * as openChannel from "./openchannel.mjs";
import * as transient from "./transient.mjs";
import * as tanks from "./tanks.mjs";
import * as catalog from "./catalog.mjs";
import * as exporters from "./export.mjs";
import * as validation from "./validation.mjs";
export const cad11 = Object.freeze({
  core,
  pipes,
  network,
  pumps,
  openChannel,
  transient,
  tanks,
  catalog,
  export: exporters,
  validation,
});
export const VERSION = "run20-cad11-1.0.0";
export default cad11;
