/**
 * Run by `vxmod build` in a process of its own: imports one built file and sends back its default
 * export and the hooks it registered. The process ends there, whatever the file left running.
 */
import { pathToFileURL } from 'node:url'
import { registered } from './record.mjs'

/** A hooks object as a message can carry it: the keys that have a value, two levels down, each `true`. */
function outline(hooks, levels = 2) {
  return Object.fromEntries(
    Object.entries(hooks ?? {})
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, levels > 1 && value && typeof value === 'object' ? outline(value, levels - 1) : true])
  )
}

let answer
try {
  const module = await import(pathToFileURL(process.argv[2]).href)
  answer = {
    ok: true,
    value: module.default === undefined ? null : JSON.stringify(module.default) ?? null,
    registered: registered.map(({ modId, hooks }) => ({ modId: String(modId), hooks: outline(hooks) }))
  }
} catch (error) {
  answer = { ok: false, name: String(error?.name ?? ''), message: String(error?.message ?? error) }
}
process.send(answer, () => process.exit(0))
