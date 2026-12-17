import { checkCompat, hookNameKind, type SourceMod, type SourceRelease } from '@vx/modkit/host/shared'
import { compareVersions, parseVersion } from '../../packages/modkit/src/shared/range'
import type { FetchedModSource, InstalledModInfo, ModSourceResult, PendingModChanges, PendingModDetails } from './modInstall'

export const MOD_CHECK_INTERVAL = 24 * 60 * 60 * 1000

export function modCheckDue(checkedAt: number | null, now: number): boolean {
  return checkedAt === null || now < checkedAt || now - checkedAt >= MOD_CHECK_INTERVAL
}

export function compareModVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  return left && right ? compareVersions(left, right) : 0
}

export interface ModReleaseProblem {
  message: string
  missing?: readonly string[]
}

export function releaseProblem(source: FetchedModSource, mod: SourceMod, release: SourceRelease, allowMain: boolean): ModReleaseProblem | undefined {
  const withdrawal = mod.withdrawn?.find((item) => item.version === release.version)
  if (withdrawal) return { message: withdrawal.reason }
  const compat = checkCompat(release.manifest.hooks.filter((hook) => hookNameKind(hook).kind !== 'export'))
  if (compat.status === 'needs-update') return {
    message: compat.missing.every((hook) => !hook.removedIn) ? 'Needs a newer game' : 'Unavailable in this game',
    missing: compat.missing.map((hook) => hook.name)
  }
  if (compat.status === 'refused') return { message: compat.message }
  if (release.manifest.main && !allowMain && !isReviewedSource(source)) return { message: 'This mod has unreviewed main code.' }
  return undefined
}

export function isReviewedSource(source: FetchedModSource): boolean {
  return source.approvedList && source.kind === 'list'
}

export interface ListedModRelease {
  source: FetchedModSource
  mod: SourceMod
  release: SourceRelease
  problem?: ModReleaseProblem
}

export function listedReleases(id: string, results: readonly ModSourceResult[], allowMain: boolean): ListedModRelease[] {
  // For equal versions use source order, which puts the approved list first.
  return results.flatMap((result) => {
    if (!result.ok) return []
    const source = result.data
    const mod = source.source.mods.find((item) => item.id === id)
    if (!mod) return []
    return mod.releases.map((release) => ({ source, mod, release, problem: releaseProblem(source, mod, release, allowMain) }))
  }).sort((a, b) => compareModVersions(b.release.version, a.release.version))
}

export function modUpdates(
  installed: readonly InstalledModInfo[], results: readonly ModSourceResult[],
  pending: PendingModChanges | null, allowMain: boolean
) {
  return installed.flatMap((mod) => {
    if (mod.origin !== 'installed' || mod.library || (pending && (Object.hasOwn(pending.current, mod.id) || pending.remove.includes(mod.id)))) return []
    const ownSource = results.filter((result) => result.ok && result.data.url === mod.listedSource)
    const newer = listedReleases(mod.id, ownSource, allowMain)
      .filter(({ release }) => compareModVersions(release.version, mod.version) > 0)
    const offer = newer.find((item) => !item.problem)
    const unknown: { version: string; problem: ModReleaseProblem }[] = ownSource.flatMap((result) =>
      result.ok ? result.data.source.mods.find(({ id }) => id === mod.id)?.unavailable ?? [] : []
    ).map(({ version, reason }) => ({ version, problem: { message: reason } }))
    const unavailable = [
      ...newer.flatMap(({ release, problem }) => problem ? [{ version: release.version, problem }] : []),
      ...unknown
    ].filter(({ version }) => compareModVersions(version, offer?.release.version ?? mod.version) > 0)
      .sort((a, b) => compareModVersions(b.version, a.version))[0]
    return offer || unavailable ? [{ mod, offer, unavailable }] : []
  }).sort((a, b) => Number(b.mod.status === 'needs-update') - Number(a.mod.status === 'needs-update'))
}

export function pendingChangeParts(pending: PendingModDetails | PendingModChanges | null, installed: readonly InstalledModInfo[], sources: readonly ModSourceResult[]) {
  if (!pending) return []
  const describe = (id: string, version?: string) => {
    const staged = 'staged' in pending && Object.hasOwn(pending.staged, id) ? pending.staged[id] : undefined
    const row = installed.find((mod) => mod.id === id)
    const listed = listedReleases(id, sources, true).find(({ release }) => release.version === (version ?? row?.version))?.release.manifest
    return {
      row,
      name: staged?.name ?? row?.name ?? listed?.name ?? id,
      library: staged?.library ?? row?.library ?? listed?.library ?? false
    }
  }
  return [
    ...Object.entries(pending.current).map(([id, version]) => {
      const { row, name, library } = describe(id, version)
      return { id, name, library, version, action: !row ? 'install' as const
        : compareModVersions(version, row.version) < 0 ? 'restore' as const : 'update' as const }
    }),
    ...pending.remove.map((id) => {
      const { name, library } = describe(id)
      return { id, name, library, version: undefined, action: 'remove' as const }
    })
  ]
}
