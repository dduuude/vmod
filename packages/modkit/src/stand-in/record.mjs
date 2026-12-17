/** What `registerHooks` was called with. On `globalThis`, so a bundled copy of this file shares it. */
const KEY = Symbol.for('vx.modkit.registered')
export const registered = (globalThis[KEY] ??= [])

export function registerHooks(modId, hooks) {
  registered.push({ modId, hooks })
}
