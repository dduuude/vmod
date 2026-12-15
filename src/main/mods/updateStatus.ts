import { mkdir } from 'fs/promises'
import { parseManifest, sameInstallSource } from '@vx/modkit/host/shared'
import { isBuiltInRow, type ModSessionTable } from '@shared/modSession'
import type { InstalledModInfo, ModSourceResult, ModUpdateStatus, PendingModChanges, PendingModDetails } from '@shared/modInstall'
import { compareModVersions, modCheckDue, modUpdates } from '@shared/modUpdates'
import type { ModDef } from '@shared/mods'
import { writeAtomicJson } from '../services/jsonFile'
import { isModId, isModVersion, modPath, readInstalledFile, readModText } from './installFiles'
import { readdirSync } from 'fs'
import { findInstalledMods, INACTIVE_RELEASE, installProvenance } from './layout'
import { redactUrl } from '../services/downloadService'

const FILE = 'update-check.json'
const empty: ModUpdateStatus = { checkedAt: null, sources: [], count: 0 }

export function pendingModDetails(root: string, pending: PendingModChanges): PendingModDetails {
  const staged = Object.entries(pending.current).flatMap(([id, version]) => {
    try {
      const text = readModText(modPath(root, id, version, 'vxmod.json'))
      if (!text) return []
      const parsed = parseManifest(JSON.parse(text), { id, version })
      return parsed.ok ? [[id, { name: parsed.manifest.name, library: parsed.manifest.library === true }] as const] : []
    } catch {
      // The journal still describes the change if its manifest has gone away.
      return []
    }
  })
  return { ...pending, staged: Object.fromEntries(staged) }
}

export function installedModInfo(
  root: string, builtIn: readonly ModDef[], table: ModSessionTable, sources: readonly ModSourceResult[]
): InstalledModInfo[] {
  const records = readInstalledFile(root).mods
  const approved = sources.find((row) => row.ok && row.data.approvedList)
  const installed: InstalledModInfo[] = builtIn.map((mod) => ({
    id: mod.id, version: mod.version, name: mod.name, approved: false, origin: 'built-in',
    status: table.mods.find((row) => row.id === mod.id && isBuiltInRow(row))?.status ?? 'loaded',
    otherVersions: [], library: mod.library, requires: mod.requires ?? []
  }))
  for (const row of table.mods) {
    if (row.dev && row.def && !builtIn.some((mod) => mod.id === row.id)) installed.push({
      id: row.id, version: row.def.version, name: row.def.name, approved: false,
      origin: 'developer', status: row.status, otherVersions: [], library: row.def.library,
      requires: row.def.requires ?? []
    })
  }
  for (const row of findInstalledMods(root).mods) {
    if (!row.version || !isModId(row.id) || installed.some((mod) => mod.id === row.id)) continue
    const { id, version } = row
    const session = table.mods.find((item) => item.id === id && !item.dev && !isBuiltInRow(item))
    const record = Object.hasOwn(records, id) ? records[id][version] : undefined
    const provenance = installProvenance(record)
    const listedSource = sources.find((result) => result.ok && sameInstallSource(provenance, {
      source: result.data.url, approvedList: result.data.approvedList
    }))
    const withdrawn = approved?.ok
      ? approved.data.source.mods.find((item) => item.id === id)?.withdrawn?.find((item) => item.version === version)?.reason
      : undefined
    let otherVersions: string[] = []
    try {
      otherVersions = readdirSync(modPath(root, id), { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && isModVersion(entry.name) && entry.name !== version)
        .map((entry) => entry.name)
        .filter((other) => sameInstallSource(provenance, installProvenance(records[id]?.[other])))
        .filter((other) => readModText(modPath(root, id, other, INACTIVE_RELEASE)) === undefined)
        .sort((a, b) => compareModVersions(b, a))
    } catch {
      // The loader already reports folders it cannot read.
    }
    installed.push({
      id, version, name: session?.def?.name ?? id, approved: record?.approved === true,
      source: typeof record?.source === 'string' ? redactUrl(record.source) : undefined,
      listedSource: listedSource?.ok ? listedSource.data.url : undefined,
      origin: 'installed', status: session?.status ?? 'refused', otherVersions, withdrawn,
      library: session?.def?.library, requires: session?.def?.requires ?? []
    })
  }
  return installed
}

/** Keeps the previous listing for notices and the once-a-day menu check. */
export class ModUpdateCheck {
  private cached: ModUpdateStatus | undefined
  private running: Promise<ModUpdateStatus> | undefined

  constructor(
    private readonly root: () => string,
    private readonly approvedAddress: () => string
  ) {}

  private usesCurrentApprovedList(sources: readonly ModSourceResult[]): boolean {
    const approved = sources.find((row) => row.ok ? row.data.approvedList : row.approvedList)
    if (!approved) return false
    try {
      const address = this.approvedAddress()
      return approved.ok ? approved.data.url === address : approved.url === redactUrl(address)
    } catch {
      return !approved.ok && approved.url === undefined
    }
  }

  status(): ModUpdateStatus {
    if (this.cached) return this.cached
    try {
      const value = JSON.parse(readModText(modPath(this.root(), FILE)) ?? 'null')
      if (value && Number.isFinite(value.checkedAt) && Array.isArray(value.sources) &&
          value.sources.every((row: ModSourceResult) => row?.ok ? Array.isArray(row.data?.source?.mods) : row?.ok === false)
          && Number.isSafeInteger(value.count) && value.count >= 0 &&
          this.usesCurrentApprovedList(value.sources)) {
        return this.cached = value as ModUpdateStatus
      }
    } catch {
      // A missing or damaged cache just makes the check due.
    }
    return this.cached = empty
  }

  run(force: boolean, check: () => Promise<Omit<ModUpdateStatus, 'checkedAt'>>): Promise<ModUpdateStatus> {
    if (this.running) return this.running
    if (!force && !modCheckDue(this.status().checkedAt, Date.now())) return Promise.resolve(this.status())
    this.running = (async () => {
      let result: Omit<ModUpdateStatus, 'checkedAt'>
      try {
        result = await check()
      } catch {
        result = { sources: this.status().sources, count: 0 }
      }
      const next = this.cached = { ...result, checkedAt: Date.now() }
      try {
        await mkdir(modPath(this.root()), { recursive: true })
        await writeAtomicJson(modPath(this.root(), FILE), next, {
          code: 'MOD_UPDATE_CHECK', message: 'Could not remember the mod update check.'
        })
      } catch {
        // The current window can still use the check.
      }
      return next
    })().finally(() => { this.running = undefined })
    return this.running
  }
}

/** The updates offered by the sources that read; one that failed hides only its own. */
export function updateCount(
  installed: readonly InstalledModInfo[], results: readonly ModSourceResult[],
  pending: PendingModChanges, allowMain: boolean
): number {
  return modUpdates(installed, results, pending, allowMain).filter((row) => row.offer).length
}
