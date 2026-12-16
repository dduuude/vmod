/**
 * A value standing in for whatever the game would have handed over: it can be called, built, read
 * and looped over, and answers itself or nothing. A mod's top level may use what the kit returns
 * (`const state = modState(…)`) with no game there.
 */
export const anything = new Proxy(function () {}, {
  get(target, key) {
    if (key === 'prototype') return target.prototype
    if (key === Symbol.toPrimitive) return () => ''
    if (key === Symbol.iterator) return function* () {}
    // Not a promise, so awaiting it ends.
    if (typeof key === 'symbol' || key === 'then') return undefined
    return anything
  },
  set: () => true,
  apply: () => anything,
  construct: () => anything
})
