import { isDeepStrictEqual } from 'util'
import {
  libraryExportProblem, parseManifest, resolveInstall, resolveRemoval, sameInstallSource,
  type InstallChange, type InstalledMod, type InstallRequest
} from '@vx/modkit/host/shared'
import { appError, toAppError } from '@shared/errors'
import type {
  FetchedModSource, ModInstallPlan, ModInstallProgress, ModPlan, ModPlanRequest, ModSourceResult,
  PendingModChanges
} from '@shared/modInstall'
import type { ModSessionTable } from '@shared/modSession'
import { satisfies } from '../../../packages/modkit/src/shared/range'
import { redactUrl } from '../services/downloadService'
import { checkInstallRelease, installPlan, revokeWithdrawn } from './install'
import { isModId, isModVersion, isRecord, modPath, readInstalledFile, readModText } from './installFiles'
import { findInstalledMods, installProvenance } from './layout'
import { queueRollback, readPending, scheduleOldVersionCleanup, undoAllPending, withoutPendingChange, writePending } from './pending'

interface InstallerOptions {
  root: () => string
  builtIn: () => Readonly<Record<string, InstalledMod>>
  dev: () => Readonly<Record<string, InstalledMod>>
  allowUnreviewedMain: () => boolean
  readSources: () => Promise<ModSourceResult[]>
  /** False while another copy of the game holds the mods folder: then nothing here writes to it. */
  ownsMods?: () => boolean
}

function fail(code: string, message: string): never {
  throw appError(code, message)
}

function installRequest(value: unknown): Extract<ModPlanRequest, { kind: 'install' }> {
  if (!isRecord(value) || value.kind !== 'install' || !isRecord(value.mods)) {
    fail('MOD_PLAN_REQUEST', 'Expected a mod install request.')
  }
  const requested = value.mods
  const mods = Object.keys(requested).sort().map((id): [string, InstallRequest] => {
    const request = requested[id]
    if (!isModId(id) || !isRecord(request) || !isModVersion(request.version) || typeof request.source !== 'string') {
      fail('MOD_PLAN_REQUEST', 'A mod install request has an invalid id, version or source.')
    }
    return [id, { version: request.version, source: request.source }]
  })
  if (!mods.length) fail('MOD_PLAN_REQUEST', 'Choose at least one mod to install.')
  return { kind: 'install', mods: Object.fromEntries(mods) }
}

/** The disk versions that would be active if the app restarted now. */
function installedSnapshot(root: string, pending: PendingModChanges): Record<string, InstalledMod> {
  const { mods: records } = readInstalledFile(root)
  const versions = new Map(findInstalledMods(root).mods.flatMap(({ id, version }) =>
    isModId(id) && version ? [[id, version] as const] : []))
  for (const [id, version] of Object.entries(pending.current)) versions.set(id, version)
  for (const id of pending.remove) versions.delete(id)

  return Object.fromEntries([...versions].map(([id, version]) => {
    const text = readModText(modPath(root, id, version, 'vxmod.json'))
    const record = Object.hasOwn(records, id) ? records[id][version] : undefined
    let manifest
    if (text !== undefined) {
      try {
        const parsed = parseManifest(JSON.parse(text), { id, version })
        if (parsed.ok) manifest = parsed.manifest
      } catch {
        // A malformed manifest has no usable requirements. It can still be removed.
      }
    }
    return [id, { ...manifest, version, ...installProvenance(record) }]
  }))
}

/** The first library export `mod` uses that the library installed in `mods` lacks. */
function exportProblemIn(mods: Readonly<Record<string, InstalledMod>>, mod: InstalledMod) {
  return libraryExportProblem(mod.hooks ?? [], (library) => {
    const installed = Object.hasOwn(mods, library) ? mods[library] : undefined
    const optional = Object.hasOwn(mod.optional ?? {}, library) ? mod.optional?.[library] : undefined
    if (!installed || (optional !== undefined && !satisfies(installed.version, optional))) return undefined
    return { ...installed, name: installed.name ?? library }
  })
}

/** A path of requirements from `id` back to itself among `mods`, which the loader would refuse to order. */
function cycleThrough(id: string, mods: Readonly<Record<string, InstalledMod>>): string[] | undefined {
  const depsOf = (one: string): string[] => {
    const mod = Object.hasOwn(mods, one) ? mods[one] : undefined
    // An optional dependency outside its range is left out by the loader, so it is no edge.
    const optional = Object.entries(mod?.optional ?? {})
      .filter(([dep, range]) => Object.hasOwn(mods, dep) && satisfies(mods[dep].version, range)).map(([dep]) => dep)
    return [...Object.keys(mod?.requires ?? {}).filter((dep) => Object.hasOwn(mods, dep)), ...optional]
  }
  const visited = new Set<string>()
  const walk = (one: string, path: string[]): string[] | undefined => {
    for (const next of depsOf(one)) {
      if (next === id) return [...path, next]
      if (visited.has(next)) continue
      visited.add(next)
      const found = walk(next, [...path, next])
      if (found) return found
    }
    return undefined
  }
  return walk(id, [id])
}

/**
 * What changing `id` from `previous` to `changed` would break: the changed mod's own requirements and
 * library exports, and those of mods that use it and were met before, or a new requirement cycle. Undefined when nothing breaks.
 * With `baseline`, the changed mod's own problems count only where it did not have them there too.
 */
function changeProblem(
  id: string, previous: Readonly<Record<string, InstalledMod>>, changed: Readonly<Record<string, InstalledMod>>,
  baseline?: Readonly<Record<string, InstalledMod>>
): string | undefined {
  const met = (mods: Readonly<Record<string, InstalledMod>> | undefined, dep: string, range: string): boolean =>
    mods !== undefined && Object.hasOwn(mods, dep) && satisfies(mods[dep].version, range)
  for (const [one, mod] of Object.entries(changed)) {
    for (const [dep, range] of Object.entries(mod.requires ?? {})) {
      if (one !== id && dep !== id) continue
      const metBefore = one === id ? !baseline || met(baseline, dep, range) : met(previous, dep, range)
      if (!met(changed, dep, range) && metBefore) {
        return `${mod.name ?? one} would be missing ${dep} ${range}.`
      }
    }
    const uses = { ...mod.requires, ...mod.optional }
    if (one !== id && !Object.hasOwn(uses, id)) continue
    const problem = exportProblemIn(changed, mod)
    const hadIt = one === id
      ? baseline !== undefined && Object.hasOwn(baseline, id) && exportProblemIn(baseline, baseline[id])
      : exportProblemIn(previous, previous[one] ?? mod)
    if (problem && !hadIt) {
      return `${mod.name ?? one} ${problem.message}.`
    }
  }
  const cycle = cycleThrough(id, changed)
  if (cycle && !cycleThrough(id, baseline ?? previous)) return `${cycle.join(' → ')} would require each other.`
  return undefined
}

function requiredBy(installed: Readonly<Record<string, InstalledMod>>, removed: ReadonlySet<string>): InstalledMod | undefined {
  return Object.values(installed).find((mod) => Object.keys(mod.requires ?? {}).some((id) => removed.has(id)))
}

/** Owns the shared write queue across installs, removals, undo, revocation and boot cleanup. */
export class ModInstaller {
  private last: Promise<unknown> = Promise.resolve()
  latestSources: readonly ModSourceResult[] = []

  constructor(private readonly options: InstallerOptions) {}

  private owns(): boolean {
    return this.options.ownsMods?.() ?? true
  }

  /** Refuses a change while another copy of the game holds the mods folder. */
  private checkOwned(): void {
    if (!this.owns()) fail('MOD_SESSION_LOCKED', 'Another copy of the game is using these mods. Close it to change them.')
  }

  private queue<T>(work: () => T | Promise<T>): Promise<T> {
    const next = this.last.then(work)
    this.last = next.catch(() => {})
    return next
  }

  async idle(): Promise<void> {
    for (;;) {
      const last = this.last
      await last
      if (last === this.last) return
    }
  }

  private async fetchSources(): Promise<ModSourceResult[]> {
    const results = await this.options.readSources()
    for (const [index, result] of results.entries()) {
      if (!result.ok || !result.data.approvedList || !this.owns()) continue
      try {
        await revokeWithdrawn(this.options.root(), result.data)
      } catch (error) {
        const failure = toAppError(error, 'MOD_INSTALL_RECORD')
        results[index] = {
          ok: false, approvedList: true, url: redactUrl(result.data.url),
          error: appError(failure.code, 'Could not update withdrawn mod approvals.')
        }
      }
    }
    this.latestSources = results
    return results
  }

  sources(): Promise<ModSourceResult[]> {
    return this.queue(() => this.fetchSources())
  }

  private protectedMods(): Readonly<Record<string, InstalledMod>> {
    return { ...this.options.dev(), ...this.options.builtIn() }
  }

  private installOptions() {
    return {
      builtIn: new Set(Object.keys(this.protectedMods())),
      allowUnreviewedMain: this.options.allowUnreviewedMain()
    }
  }

  private async resolve(request: Extract<ModPlanRequest, { kind: 'install' }>): Promise<{
    plan: ModInstallPlan; sources: FetchedModSource[]
  }> {
    const sources = (await this.fetchSources()).flatMap((one) => one.ok ? [one.data] : [])
    return { plan: this.resolveAgainst(request, sources), sources }
  }

  private resolveAgainst(request: Extract<ModPlanRequest, { kind: 'install' }>, sources: FetchedModSource[]): ModInstallPlan {
    const root = this.options.root()
    const protectedMods = this.protectedMods()
    const options = this.installOptions()
    for (const [id, desired] of Object.entries(request.mods)) {
      if (options.builtIn.has(id)) fail('MOD_INSTALL_BUILT_IN', `${id} is part of this build or a developer folder.`)
      const source = sources.find((one) => one.url === desired.source)
      const mod = source?.source.mods.find((one) => one.id === id)
      const release = mod?.releases.find((one) => one.version === desired.version)
      if (source && release && !mod?.withdrawn?.some((one) => one.version === desired.version)) {
        checkInstallRelease(source, release, options)
      }
    }
    const result = resolveInstall({
      installed: installedSnapshot(root, readPending(root)), builtIn: protectedMods, request: request.mods, sources
    })
    if (!result.ok) {
      const message = sources.reduce((line, source) => line.replaceAll(source.url, redactUrl(source.url)), result.error)
      fail('MOD_INSTALL_PLAN', message)
    }

    const trusted = new Map(result.install.map((change) => [
      change.id, checkInstallRelease(sources.find((source) => source.url === change.source)!, change.release, options)
    ]))
    for (const change of result.install) {
      if (!trusted.get(change.id)) continue
      const dependency = Object.keys(change.release.manifest.requires ?? {}).find((id) => trusted.get(id) === false)
      if (dependency) fail('MOD_INSTALL_PLAN', `${change.id} requires an approved release of ${dependency}.`)
    }
    return { kind: 'install', request, changes: result.install }
  }

  /**
   * The changes a request would make against listings already read, as {@link plan} resolves them,
   * or `null` where it cannot be installed. Reads nothing from the network.
   */
  preview(mods: Readonly<Record<string, InstallRequest>>, results: readonly ModSourceResult[]): Promise<InstallChange[] | null> {
    return this.queue(() => {
      try {
        return [...this.resolveAgainst({ kind: 'install', mods }, results.flatMap((one) => one.ok ? [one.data] : [])).changes]
      } catch {
        return null
      }
    })
  }

  plan(request: unknown): Promise<ModPlan> {
    return this.queue(async () => {
      this.checkOwned()
      if (isRecord(request) && request.kind === 'remove') return this.removalPlan(request.id)
      return (await this.resolve(installRequest(request))).plan
    })
  }

  install(value: unknown, progress?: (event: ModInstallProgress) => void): Promise<PendingModChanges> {
    return this.queue(async () => {
      this.checkOwned()
      if (!isRecord(value) || value.kind !== 'install') fail('MOD_PLAN_REQUEST', 'Expected a mod install plan.')
      const { plan, sources } = await this.resolve(installRequest(value.request))
      if (!isDeepStrictEqual(value.changes, plan.changes)) {
        fail('MOD_INSTALL_CHANGED', 'The mods or their source listings have changed. Plan the install again.')
      }
      return installPlan(this.options.root(), plan.changes, sources, { ...this.installOptions(), progress })
    })
  }

  private removalPlan(id: unknown): Extract<ModPlan, { kind: 'remove' }> {
    if (!isModId(id)) fail('MOD_PLAN_REQUEST', 'Expected a mod id.')
    if (Object.hasOwn(this.options.dev(), id)) fail('MOD_REMOVE_DEV', `${id} is a developer folder.`)
    const root = this.options.root()
    const pending = readPending(root)
    const installed = installedSnapshot(root, pending)
    // A folder the loader lists without a version (`current` names one that is not there, or it
    // holds none) is in no snapshot; removing it changes nothing any other mod could still use.
    if (!Object.hasOwn(installed, id) && !Object.hasOwn(this.protectedMods(), id) && !pending.remove.includes(id)
        && findInstalledMods(root).mods.some((row) => row.id === id && row.version === null)) {
      return { kind: 'remove', id, orphaned: [] }
    }
    const result = resolveRemoval(id, installed, this.protectedMods())
    if (!result.ok) fail('MOD_REMOVE_PLAN', result.error)
    return { kind: 'remove', id, orphaned: result.orphaned }
  }

  remove(id: unknown, orphaned: unknown = []): Promise<PendingModChanges> {
    return this.queue(async () => {
      this.checkOwned()
      const plan = this.removalPlan(id)
      if (!Array.isArray(orphaned) || orphaned.some((one) => !plan.orphaned.includes(one))) {
        fail('MOD_REMOVE_PLAN', 'The selected libraries are no longer orphaned.')
      }
      const root = this.options.root()
      const pending = readPending(root)
      const removal = new Set([plan.id, ...orphaned] as string[])
      const installed = { ...installedSnapshot(root, pending), ...this.protectedMods() }
      const remaining = Object.fromEntries(Object.entries(installed).filter(([one]) => !removal.has(one)))
      const dependent = requiredBy(remaining, new Set([...removal].filter((one) => Object.hasOwn(installed, one))))
      if (dependent) fail('MOD_REMOVE_PLAN', `${dependent.name ?? 'An installed mod'} still requires a selected library.`)
      let next = pending
      for (const one of removal) {
        modPath(root, one)
        next = withoutPendingChange(next, one)
      }
      next = { ...next, remove: [...next.remove, ...removal] }
      await writePending(root, next)
      return next
    })
  }

  undo(id: unknown): Promise<PendingModChanges> {
    return this.queue(async () => {
      this.checkOwned()
      if (!isModId(id)) fail('MOD_PLAN_REQUEST', 'Expected a mod id.')
      const root = this.options.root()
      const before = readPending(root)
      let next = withoutPendingChange(before, id)
      const restored = new Set([id])
      const protectedMods = this.protectedMods()
      // Undoing a removal puts back what was there: a problem of the mod's own that it has in this
      // session's mods is left as it was, and only a new one refuses the undo.
      let baseline: Readonly<Record<string, InstalledMod>> | undefined
      // The root and its selected orphans formed one removal. Restore any queued
      // removals the root needs before validating the graph.
      if (before.remove.includes(id)) {
        baseline = { ...installedSnapshot(root, { pending: 1, current: {}, remove: [] }), ...protectedMods }
        const available = installedSnapshot(root, { ...before, remove: [] })
        const queue = [id]
        for (const one of queue) {
          for (const dependency of Object.keys(available[one]?.requires ?? {})) {
            if (!before.remove.includes(dependency) || restored.has(dependency)) continue
            restored.add(dependency)
            queue.push(dependency)
            next = withoutPendingChange(next, dependency)
          }
        }
      }
      const previous = { ...installedSnapshot(root, before), ...protectedMods }
      const changed = { ...installedSnapshot(root, next), ...protectedMods }
      for (const one of restored) {
        const problem = changeProblem(one, previous, changed, baseline)
        if (problem) fail('MOD_UNDO_REQUIRED', problem)
      }
      await writePending(root, next)
      return next
    })
  }

  pending(): Promise<PendingModChanges> {
    return this.queue(() => readPending(this.options.root()))
  }

  undoAll(): Promise<PendingModChanges> {
    return this.queue(() => {
      this.checkOwned()
      return undoAllPending(this.options.root())
    })
  }

  /** Undo all, for a journal this game cannot read. */
  discardPending(): Promise<PendingModChanges> {
    return this.queue(() => {
      this.checkOwned()
      return undoAllPending(this.options.root(), true)
    })
  }

  /** Refuses going back to `version` where it would leave a requirement or library export unmet. */
  checkRollback(id: string, version: string): void {
    this.checkOwned()
    if (!isModId(id) || !isModVersion(version)) fail('MOD_ROLLBACK_VERSION', 'The previous mod version is unavailable.')
    if (Object.hasOwn(this.protectedMods(), id)) fail('MOD_ROLLBACK_VERSION', 'This mod cannot be rolled back.')
    const root = this.options.root()
    const before = readPending(root)
    const next = withoutPendingChange(before, id)
    const after = { ...next, current: { ...next.current, [id]: version } }
    const protectedMods = this.protectedMods()
    const previous = { ...installedSnapshot(root, before), ...protectedMods }
    const changed = { ...installedSnapshot(root, after), ...protectedMods }
    if (Object.hasOwn(previous, id) && !sameInstallSource(previous[id], changed[id] ?? {})) {
      fail('MOD_ROLLBACK_VERSION', 'This version came from a different source.')
    }
    const problem = changeProblem(id, previous, changed)
    if (problem) fail('MOD_ROLLBACK_REQUIRED', problem)
  }

  rollback(id: string, version: string): Promise<PendingModChanges> {
    return this.queue(() => {
      this.checkRollback(id, version)
      return queueRollback(this.options.root(), id, version)
    })
  }

  booted(table: ModSessionTable): Promise<void> {
    return this.queue(() => this.owns() ? scheduleOldVersionCleanup(this.options.root(), table) : undefined)
  }
}
