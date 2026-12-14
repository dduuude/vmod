import { checkCompat, CORE_SURFACE, type CoreSurface } from './compat'
import { hookNameKind } from './manifest'
import { libraryExportProblem } from './library'
import { orderMods } from './order'
import { compareVersions, parseVersion, satisfies } from './range'
import type { ModSource, SourceRelease } from './source'

interface InstallProvenance {
  readonly source?: string
  readonly approvedList?: boolean
}

/** The approved list has a stable identity. Custom listings use their canonical address. */
export function sameInstallSource(left: InstallProvenance, right: InstallProvenance): boolean {
  if (left.approvedList === true) return right.approvedList === true
  return right.approvedList !== true && left.source === right.source
}

/** A current installed or built-in version. */
export interface InstalledMod extends InstallProvenance {
  readonly version: string
  readonly name?: string
  readonly requires?: Readonly<Record<string, string>>
  readonly optional?: Readonly<Record<string, string>>
  readonly library?: boolean
  readonly hooks?: readonly string[]
  readonly exports?: readonly string[]
}
export interface InstallSource {
  readonly url: string
  readonly source: ModSource
  readonly approvedList?: boolean
}
export interface InstallRequest {
  readonly version: string
  readonly source: string
}
export interface InstallInput {
  readonly installed: Readonly<Record<string, InstalledMod>>
  readonly builtIn: Readonly<Record<string, InstalledMod>>
  readonly request: Readonly<Record<string, InstallRequest>>
  /** Custom sources appear in settings order. The approved list takes precedence. */
  readonly sources: readonly InstallSource[]
  readonly core?: CoreSurface
}
export interface InstallChange {
  readonly id: string
  readonly source: string
  readonly release: SourceRelease
  readonly from?: string
}
export type InstallResolution =
  | {
      readonly ok: true
      readonly install: readonly InstallChange[]
      readonly keep: readonly string[]
      readonly order: readonly string[]
      readonly optionalPresent: Readonly<Record<string, readonly string[]>>
    }
  | { readonly ok: false; readonly error: string }

/** Reads an own entry of an ID-keyed snapshot. */
const own = <T>(record: Readonly<Record<string, T>>, id: string): T | undefined =>
  Object.hasOwn(record, id) ? record[id] : undefined

/** Builds a refused install or removal result. */
const refused = (error: string): { ok: false; error: string } => ({ ok: false, error })
/** Checks the core hook and API names a release uses. */
const loads = (release: SourceRelease, core: CoreSurface): boolean =>
  hooksLoad(release.manifest.hooks, core)
/** Checks core hook and API names, leaving library exports to the export check. */
const hooksLoad = (hooks: readonly string[], core: CoreSurface): boolean =>
  checkCompat(
    hooks.filter((hook) => hookNameKind(hook).kind !== 'export'),
    undefined,
    core
  ).status === 'loads'

/**
 * Plans against the prospective installed graph. Each new version is chosen once: later
 * transitive constraints may refuse it, but never backtrack to a lower earlier pick.
 */
export function resolveInstall(input: InstallInput): InstallResolution {
  const core = input.core ?? CORE_SURFACE
  const selected = new Map<string, InstalledMod>()
  const choices = new Map<string, InstallChange>()
  // Picked releases were already checked against this core.
  const picked = new WeakSet<InstalledMod>()
  const sources = new Map(input.sources.map((source) => [source.url, source]))
  if (sources.size !== input.sources.length)
    return refused('A source address is supplied more than once')
  const requests = Object.keys(input.request).sort()
  const sourceOrder = [
    ...input.sources.filter(({ approvedList }) => approvedList).map(({ url }) => url),
    ...input.sources.filter(({ approvedList }) => !approvedList).map(({ url }) => url)
  ]
  /** Resolves approved provenance to the current list and custom provenance to its own address. */
  function listedAddress(mod: InstalledMod): string | undefined {
    if (mod.approvedList === true) return input.sources.find((source) => source.approvedList === true)?.url
    if (mod.source && sources.get(mod.source)?.approvedList !== true) return mod.source
    return undefined
  }

  const roots = [
    ...new Set([
      ...requests,
      ...Object.keys(input.installed),
      ...Object.keys(input.builtIn)
    ])
  ]
  for (const id of roots) {
    const current = own(input.builtIn, id) ?? own(input.installed, id)
    if (current) selected.set(id, current)
  }
  /** Whether a selected version loads on this core; a built-in or newly picked one always does. */
  const onCore = (id: string, mod: InstalledMod): boolean =>
    picked.has(mod) || own(input.builtIn, id) === mod || hooksLoad(mod.hooks ?? [], core)
  // What was already broken before this plan: a plan may leave it so, but not add to it.
  const before = new Map(selected)
  const brokenBefore = (id: string, range: string): boolean => {
    const target = before.get(id)
    return !target || !satisfies(target.version, range) || !loadsHere(id, target)
  }
  // Like the loader, export checks run on the load order: an optional library left out of it is absent.
  const loadedBefore = orderMods(
    [...before].map(([id, mod]) => ({ ...mod, id, name: mod.name ?? id, loadable: onCore(id, mod) }))
  )
  const exportBrokenBefore = new Set<string>()
  for (const [by, mod] of before) {
    const libraries = new Set([...Object.keys(mod.requires ?? {}), ...Object.keys(mod.optional ?? {})])
    for (const libraryId of libraries) {
      const optional = own(mod.optional ?? {}, libraryId) !== undefined
      if (optional && !own(loadedBefore.optionalPresent, by)?.includes(libraryId)) continue
      const problem = libraryExportProblem(mod.hooks ?? [], (id) => {
        const library = id === libraryId ? before.get(id) : undefined
        return library ? { ...library, name: library.name ?? id } : undefined
      })
      if (problem) exportBrokenBefore.add(`${by}\u0000${libraryId}`)
    }
  }
  /** Whether an unpicked version already missed an export from a library the plan leaves alone. */
  const exportsBroken = (id: string, mod: InstalledMod): boolean =>
    !picked.has(mod) &&
    [...Object.keys(mod.requires ?? {}), ...Object.keys(mod.optional ?? {})].some(
      (libraryId) =>
        exportBrokenBefore.has(`${id}\u0000${libraryId}`) && selected.get(libraryId) === before.get(libraryId)
    )
  /** Whether a selected version would load: on this core, with every library export it uses. */
  const loadsHere = (id: string, mod: InstalledMod): boolean => onCore(id, mod) && !exportsBroken(id, mod)
  const blockedBefore = orderMods(
    [...before].map(([id, mod]) => ({ ...mod, id, name: mod.name ?? id, loadable: loadsHere(id, mod) }))
  ).blocked
  /** Lists compatible releases still offered by one source. */
  function available(id: string, source: string): readonly SourceRelease[] | null {
    const mod = sources.get(source)?.source.mods.find((mod) => mod.id === id)
    if (!mod) return null
    return mod.releases.filter(
      (release) =>
        !mod.withdrawn?.some((w) => w.version === release.version) && loads(release, core)
    )
  }
  /** Records a chosen release and its previous installed version. */
  function pick(id: string, source: string, release: SourceRelease): void {
    const previous = own(input.installed, id)
    const mod = { ...release.manifest, source, approvedList: sources.get(source)?.approvedList }
    picked.add(mod)
    selected.set(id, mod)
    choices.set(id, { id, source, release, ...(previous ? { from: previous.version } : {}) })
  }
  /** Whether this plan leaves a mod at the version it had before. */
  const unchanged = (id: string): boolean => !choices.has(id) && !own(input.request, id)
  for (const id of requests) {
    const request = input.request[id]
    const previous = own(input.installed, id)
    if (own(input.builtIn, id)) return refused(`${id} is already part of this build`)
    const hasOrigin = previous?.approvedList === true || previous?.source !== undefined
    if (
      previous && request.source !== listedAddress(previous) &&
      (hasOrigin || previous.version !== request.version)
    ) {
      return refused(`${id} is installed from ${previous.approvedList === true ? 'the approved list' : previous.source ?? 'an unknown source'} and cannot be replaced from ${request.source}`)
    }
    const release = available(id, request.source)?.find(
      (release) => release.version === request.version
    )
    if (!release) {
      return refused(
        `${id}@${request.version} isn't available in this source with compatible hooks`
      )
    }
    if (previous?.version === request.version) continue
    pick(id, request.source, release)
  }

  /** Removes newly selected descendants no longer reached after an update. */
  function pruneUnreachable(): void {
    const reachable = new Set<string>()
    const queue = [...roots]
    for (let at = 0; at < queue.length; at++) {
      const id = queue[at]
      if (reachable.has(id)) continue
      reachable.add(id)
      queue.push(...Object.keys(selected.get(id)?.requires ?? {}))
    }
    for (const id of selected.keys()) {
      if (!reachable.has(id)) selected.delete(id)
    }
  }

  type Demand = { by: string; range: string; source?: string }

  /** Collects required ranges and source provenance in discovery order. */
  function collectDemands(): Map<string, Demand[]> {
    const demands = new Map<string, Demand[]>()
    const discovery = [...new Set([...roots, ...selected.keys()])]
    // Mods the plan's changes need, directly or through other mods: what they need must load.
    const needed = new Set<string>()
    const queue = discovery.filter((id) => !unchanged(id))
    for (let at = 0; at < queue.length; at++) {
      for (const id of Object.keys(selected.get(queue[at])?.requires ?? {})) {
        if (needed.has(id)) continue
        needed.add(id)
        queue.push(id)
      }
    }
    for (const by of discovery) {
      const mod = selected.get(by)
      if (!mod) continue
      const source = listedAddress(mod)
      for (const [id, range] of Object.entries(mod.requires ?? {})) {
        // An unmet requirement the plan touches on neither side, and no change needs, stays as it was.
        if (unchanged(by) && unchanged(id) && !needed.has(by) && brokenBefore(id, range)) continue
        const list = demands.get(id) ?? []
        list.push({ by, range, ...(source ? { source } : {}) })
        demands.set(id, list)
      }
    }
    return demands
  }

  /** Active dependents get first choice, in source order, over untouched installed mods. */
  function requirementSources(ranges: readonly Demand[]): string[] {
    const active = ranges.filter(({ by }) => !unchanged(by))
    const candidates = active.some(({ source }) => source !== undefined) ? active : ranges
    const recorded = new Set(candidates.flatMap(({ source }) => source === undefined ? [] : [source]))
    const configured = sourceOrder.filter((source) => recorded.has(source))
    return configured.length ? configured : recorded.size === 1 ? [...recorded] : []
  }

  function sourceNames(ranges: readonly Demand[], installedSource?: string): string {
    const names = new Set(ranges.flatMap(({ source }) => source === undefined ? [] : [source]))
    if (installedSource !== undefined) names.add(installedSource)
    return [...names].sort().join(', ')
  }

  /** Checks a candidate library against every known dependent's declared export uses. */
  function exportProblem(id: string, library: InstalledMod, replacing: ReadonlySet<string>) {
    for (const [by, dependent] of selected) {
      if (by === id || replacing.has(by)) continue
      // An export an unchanged mod already missed from this same library stays as it was.
      const missedBefore = exportBrokenBefore.has(`${by}\u0000${id}`)
      if (missedBefore && unchanged(by) && library === before.get(id)) continue
      const optionalRange = own(dependent.optional ?? {}, id)
      if (optionalRange !== undefined && !satisfies(library.version, optionalRange)) continue
      const problem = libraryExportProblem(dependent.hooks ?? [], (libraryId) =>
        libraryId === id ? { ...library, name: library.name ?? id } : undefined
      )
      if (problem) return { ...problem, by }
    }
    return null
  }

  function fittingRelease(id: string, source: string, ranges: readonly Demand[], replacing: ReadonlySet<string>) {
    return available(id, source)
      ?.filter((release) =>
        ranges.every((demand) => satisfies(release.version, demand.range)) &&
        !exportProblem(id, release.manifest, replacing)
      )
      .sort((a, b) => compareVersions(parseVersion(b.version)!, parseVersion(a.version)!))[0]
  }

  /** Finds unchanged versions whose outgoing requirements will be replaced. */
  function findReplacements(demands: ReadonlyMap<string, readonly Demand[]>): Set<string> {
    const replacing = new Set<string>()
    for (const [id, ranges] of demands) {
      const current = selected.get(id)
      if (!current || choices.has(id) || own(input.request, id) || own(input.builtIn, id)) continue
      if (!loadsHere(id, current) || ranges.some((demand) => !satisfies(current.version, demand.range))) {
        replacing.add(id)
      }
    }
    for (const id of demands.keys()) {
      const current = selected.get(id)
      if (!current || choices.has(id) || own(input.request, id) || own(input.builtIn, id)) continue
      if (exportProblem(id, current, replacing)) replacing.add(id)
    }
    return replacing
  }

  for (;;) {
    pruneUnreachable()
    const demands = collectDemands()
    const replacing = findReplacements(demands)
    let changed = false
    // Resolve demands from higher-priority origins first so their transitive demands are
    // discovered before lower-priority sources claim a shared library.
    const activeDemands = [...demands].map(([id, allRanges]) => {
      const ranges = allRanges.filter((demand) => !replacing.has(demand.by))
      const previous = own(input.installed, id)
      const address = previous && listedAddress(previous)
      const candidates = previous ? (address ? [address] : []) : requirementSources(ranges)
      return { id, ranges, candidates, previous }
    })
    const rank = (source: string | undefined): number => {
      const index = source === undefined ? -1 : sourceOrder.indexOf(source)
      return index < 0 ? sourceOrder.length : index
    }
    activeDemands.sort((a, b) => rank(a.candidates[0]) - rank(b.candidates[0]))
    for (const { id, ranges, candidates, previous } of activeDemands) {
      if (!ranges.length) continue
      const current = selected.get(id)
      const choice = choices.get(id)
      if (choice && !previous && !own(input.request, id)) {
        const earlier = candidates.slice(0, candidates.indexOf(choice.source))
        if (!candidates.includes(choice.source) ||
            earlier.some((source) => fittingRelease(id, source, ranges, replacing))) {
          return refused(`${id} has conflicting requirement sources (${sourceNames(ranges, choice.source)})`)
        }
      }
      const missingExport = current ? exportProblem(id, current, replacing) : null
      if (
        current &&
        loadsHere(id, current) &&
        ranges.every((demand) => satisfies(current.version, demand.range)) &&
        !missingExport
      ) {
        continue
      }
      const requirements = ranges
        .map((demand) => `${demand.by} requires ${id} ${demand.range}`)
        .join('; ')
      const stale =
        current && !loadsHere(id, current) ? `; installed ${id}@${current.version} doesn't load as it is` : ''
      const need = missingExport
        ? `${requirements}; ${missingExport.by}: ${missingExport.message}`
        : requirements + stale
      const builtIn = own(input.builtIn, id)
      if (builtIn) return refused(`${need}; built-in ${id}@${builtIn.version} cannot be replaced`)
      const origins = sourceNames(ranges, previous?.source ?? choice?.source)
      const detail = origins ? ` (${origins})` : ''
      if (current && (choice || own(input.request, id))) {
        return refused(
          `${need}; greedy selection ${id}@${current.version} does not meet every range${detail}`
        )
      }
      if (previous && !previous.source && previous.approvedList !== true) {
        return refused(`${need}; no source is recorded for installed ${id}${detail}`)
      }
      if (!candidates.length) {
        return refused(origins
          ? `${need}; no configured source resolves this requirement${detail}`
          : `${need}; no source is recorded for this requirement`)
      }
      let chosen: { source: string; release: SourceRelease } | undefined
      for (const source of candidates) {
        const release = fittingRelease(id, source, ranges, replacing)
        if (release) {
          chosen = { source, release }
          break
        }
      }
      if (!chosen) return refused(`${need}; no compatible version meets every range${detail}`)
      pick(id, chosen.source, chosen.release)
      changed = true
      break
    }
    if (!changed) break
  }
  const ordered = orderMods(
    [...selected].map(([id, mod]) => ({ ...mod, id, name: mod.name ?? id, loadable: loadsHere(id, mod) }))
  )
  for (const [id, mod] of selected) {
    const problem = libraryExportProblem(mod.hooks ?? [], (libraryId) => {
      const library = selected.get(libraryId)
      if (!library) return undefined
      const missedBefore = exportBrokenBefore.has(`${id}\u0000${libraryId}`)
      if (missedBefore && unchanged(id) && unchanged(libraryId)) return undefined
      // An optional library that won't load leaves the mod running without it.
      if (own(mod.optional ?? {}, libraryId) !== undefined && !own(ordered.optionalPresent, id)?.includes(libraryId)) {
        return undefined
      }
      return { ...library, name: library.name ?? libraryId }
    })
    if (problem) return refused(`${id}: ${problem.message}`)
  }
  const blocked = Object.entries(ordered.blocked).find(
    ([id, reason]) => !unchanged(id) || blockedBefore[id] !== reason
  )
  if (blocked) return refused(`${blocked[0]}: ${blocked[1]}`)
  return {
    ok: true,
    install: ordered.order.flatMap((id) => (choices.has(id) ? [choices.get(id)!] : [])),
    keep: ordered.order.filter((id) => !choices.has(id)),
    order: ordered.order,
    optionalPresent: ordered.optionalPresent
  }
}

export type RemovalResolution =
  | {
      readonly ok: true
      readonly remove: readonly string[]
      /** Orphaned libraries offered as default-selected removals. */
      readonly orphaned: readonly string[]
    }
  | { readonly ok: false; readonly error: string }

/** Refuses required removals; orphaned libraries are offers, never silently removed. */
export function resolveRemoval(
  id: string,
  installed: Readonly<Record<string, InstalledMod>>,
  builtIn: Readonly<Record<string, InstalledMod>> = {}
): RemovalResolution {
  if (own(builtIn, id)) return refused(`${id} is part of this build and cannot be removed`)
  if (!own(installed, id)) return refused(`${id} is not installed`)
  const all = { ...installed, ...builtIn }
  const dependent = Object.entries(all).find(
    ([other, mod]) => other !== id && Object.hasOwn(mod.requires ?? {}, id)
  )
  if (dependent) return refused(`${id} is required by ${dependent[1].name ?? dependent[0]}`)
  const proposed = new Set([id])
  const orphaned: string[] = []
  const queue = Object.keys(own(installed, id)!.requires ?? {})
  for (let at = 0; at < queue.length; at++) {
    const candidate = queue[at]
    const library = own(installed, candidate)
    if (proposed.has(candidate) || own(builtIn, candidate) || !library?.library) continue
    if (
      Object.entries(all).some(
        ([other, mod]) => !proposed.has(other) && Object.hasOwn(mod.requires ?? {}, candidate)
      )
    ) {
      continue
    }
    proposed.add(candidate)
    orphaned.push(candidate)
    queue.push(...Object.keys(library.requires ?? {}))
  }
  return { ok: true, remove: [id], orphaned }
}
