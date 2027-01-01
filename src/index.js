/**
 * Example function that adds two numbers
 * @param {number} a - First number
 * @param {number} b - Second number
 * @returns {number} Sum of a and b
 */
export const add = (a, b) => a + b;

/**
 * Example function that multiplies two numbers
 * @param {number} a - First number
 * @param {number} b - Second number
 * @returns {number} Product of a and b
 */
export const multiply = (a, b) => a * b;

/**
 * Example async function
 * @param {number} ms - Milliseconds to wait
 * @returns {Promise<void>}
 */
export const delay = (ms) =>
  new Promise((resolve) => globalThis.setTimeout(resolve, ms));

// Keep Node-specific network adapters out of browser-only example imports.
const loadRuntime = (name) => import(/* @vite-ignore */ name);

export async function gather(options) {
  const probe = await loadRuntime('./probe.js');
  return probe.gather(options);
}
export const probe = gather;

export async function toLino(report) {
  const { encode } = await loadRuntime('lino-objects-codec');
  return encode({ obj: report });
}

export async function* monitor(options) {
  const runtime = await loadRuntime('./monitor.js');
  yield* runtime.monitor(options);
}
