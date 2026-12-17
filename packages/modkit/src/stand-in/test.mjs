import { registered } from './record.mjs'

export function registeredHooks(modId) {
  return registered.filter((entry) => entry.modId === modId).map((entry) => entry.hooks)
}

export function resetRegisteredHooks() {
  registered.length = 0
}
