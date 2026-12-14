import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { MOD_CHECK_INTERVAL, modCheckDue, modUpdates, pendingChangeParts } from '@shared/modUpdates'
import type { InstalledModInfo, ModSourceResult } from '@shared/modInstall'
import { installedModInfo, ModUpdateCheck } from '../../src/main/mods/updateStatus'
import { sourceList, sourceRelease } from './sourceFixtures'

const address = 'https://example.com/mods'
const installed = (id: string, status: InstalledModInfo['status'] = 'loaded'): InstalledModInfo => ({
  id, name: id, version: '1.0.0', origin: 'installed', status, approved: true, listedSource: address, otherVersions: [], requires: []
})
const sources: ModSourceResult[] = [{
  ok: true, data: { url: address, approvedList: true, kind: 'list',
    source: sourceList(
      sourceRelease('one', '1.2.0'),
      sourceRelease('one', '1.1.0'),
      sourceRelease('one', '1.3.0', { hooks: ['absent-hook'] }),
      sourceRelease('two', '1.1.0')
    )
  }
}]
describe('mod update choices', () => {
  it('finds the highest compatible release, retains the newer refusal, and puts needs-update first', () => {
    const other: ModSourceResult = { ok: true, data: {
      url: 'https://other.example/list', approvedList: false, kind: 'list',
      source: sourceList(sourceRelease('one', '3.0.0'), sourceRelease('unrecorded', '3.0.0'))
    } }
    const updates = modUpdates([
      installed('one'), installed('two', 'needs-update'),
      { ...installed('unrecorded'), listedSource: undefined }
    ], [other, ...sources], null, false)
    expect(updates.map((item) => [item.mod.id, item.offer?.release.version])).toEqual([['two', '1.1.0'], ['one', '1.2.0']])
    expect(updates[1].unavailable?.version).toBe('1.3.0')
    expect(updates[1].unavailable?.problem?.missing).toEqual(['absent-hook'])
  })

  it('offers updates from the approved list after it moves and ignores the old cached address', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vu-mod-updates-'))
    try {
      const old = 'https://old.example/list'
      const current = sourceRelease('one', '1.0.0')
      const folder = join(root, 'one', current.version)
      await mkdir(folder, { recursive: true })
      await writeFile(join(folder, 'vxmod.json'), JSON.stringify(current.manifest))
      await writeFile(join(root, 'installed.json'), JSON.stringify({
        schemaVersion: 1, mods: { one: { '1.0.0': { source: old, approved: true } } }
      }))
      const stale = new ModUpdateCheck(() => root, () => old)
      await stale.run(true, async () => ({
        count: 0,
        sources: [{ ok: true, data: {
          url: old, approvedList: true, kind: 'list', source: sourceList(current)
        } }]
      }))

      const check = new ModUpdateCheck(() => root, () => address)
      const refreshed = await check.run(false, async () => ({ sources, count: 1 }))
      const customAtOldAddress: ModSourceResult = { ok: true, data: {
        url: old, approvedList: false, kind: 'list', source: sourceList(sourceRelease('one', '2.0.0'))
      } }
      const results = [customAtOldAddress, ...refreshed.sources]
      const rows = installedModInfo(root, [], {
        mods: [], order: [], safeStart: null, loaderError: null, coreVersion: '0.1.0'
      }, results)
      expect(modUpdates(rows, results, null, false)[0]?.offer).toMatchObject({
        source: { url: address }, release: { version: '1.2.0' }
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('waits one day unless the saved check is missing or ahead of the clock', () => {
    expect(modCheckDue(null, 10)).toBe(true)
    expect(modCheckDue(10, 9)).toBe(true)
    expect(modCheckDue(10, 10 + MOD_CHECK_INTERVAL - 1)).toBe(false)
    expect(modCheckDue(10, 10 + MOD_CHECK_INTERVAL)).toBe(true)
  })

  it('keeps install, update, rollback and removal distinct from housekeeping', () => {
    const parts = pendingChangeParts({
      pending: 1, current: { one: '1.2.0', two: '0.9.0', three: '1.0.0' }, remove: ['four'],
      cleanup: { five: { keep: '2.0.0', versions: ['1.0.0'] } }
    }, [installed('one'), installed('two'), installed('four')], sources)
    expect(parts.map(({ id, action }) => [id, action])).toEqual([
      ['one', 'update'], ['two', 'restore'], ['three', 'install'], ['four', 'remove']
    ])
  })

  it('keeps the names and library flags of queued releases even without a listing', () => {
    const parts = pendingChangeParts({
      pending: 1, current: { hello: '1.0.0', lib: '1.0.0' }, remove: [],
      staged: { hello: { name: 'Hello mod' }, lib: { name: 'Lib', library: true } }
    }, [], [])
    expect(parts.map(({ name, library }) => [name, library])).toEqual([['Hello mod', false], ['Lib', true]])
  })
})
