import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { emptyPlayerLook, type PlayerPortraitSidecar } from '../src/shared/photoPlayerLook'

let root = ''
vi.mock('electron', () => ({ app: {
  isPackaged: false, getAppPath: () => root, getPath: () => root
} }))

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const webp = Buffer.from('RIFF____WEBP')
const signal = new AbortController().signal

it('replaces one portrait and sidecar, carries its snapshot, and keeps it out of character sweeps', async () => {
  const {
    copyPlayerPhotoFolder, keepPlayerPortrait, keepPlayerPortraitWebp, readPlayerLook, readPlayerPortrait, savePlayerLook
  } = await import('../src/main/photoPlayerPortrait')
  const { getPhotosRoot, photoCharacters, playerFolder } = await import('../src/main/photoFiles')
  root = await mkdtemp(join(tmpdir(), 'player-portrait-'))
  try {
    for (const id of ['1', '2']) await mkdir(join(root, 'data', 'saves', id), { recursive: true })
    const look = { ...emptyPlayerLook(), upperBody: 'white_shirt' }
    const record: PlayerPortraitSidecar = {
      schemaVersion: 1, seed: 11, tier: 'everyday', positive: 'portrait', negative: '', look
    }
    await savePlayerLook('1', look)
    const revision = await keepPlayerPortrait('1', png, record, signal)
    await keepPlayerPortraitWebp('1', revision, webp, signal)
    expect((await readdir(playerFolder('1'))).sort()).toEqual(['look.json', 'portrait.json', 'portrait.webp'])
    expect(await readPlayerPortrait('1')).toMatchObject({ mime: 'image/webp', info: record })
    expect(await photoCharacters(getPhotosRoot('1'))).toEqual([])

    await expect(keepPlayerPortrait('1', png, { ...record, seed: 12 }, AbortSignal.abort())).rejects.toThrow()
    expect((await readPlayerPortrait('1'))?.info?.seed).toBe(11)
    await keepPlayerPortrait('1', png, { ...record, engine: 'anima', seed: 13 }, signal)
    expect((await readdir(playerFolder('1'))).sort()).toEqual(['look.json', 'portrait.json', 'portrait.png'])

    const { photoBackupPart } = await import('../src/main/localPhotoBackup')
    const scratch = join(root, 'backup-share')
    await mkdir(scratch)
    const exported = await photoBackupPart.export({ scratch, playthroughIds: ['1'] })
    expect([...(exported.files ?? [])].sort()).toEqual([
      '1/_player/look.json', '1/_player/portrait.json', '1/_player/portrait.png'
    ])

    const copied = await copyPlayerPhotoFolder(playerFolder('1'), playerFolder('2'), true)
    expect(copied.sort()).toEqual(['look.json', 'portrait.json', 'portrait.png'])
    expect((await readPlayerPortrait('2'))?.info).toMatchObject({ engine: 'anima', seed: 13 })
    const nextLook = { ...look, head: 'blue_eyes' }
    await savePlayerLook('2', nextLook)
    expect(await copyPlayerPhotoFolder(playerFolder('1'), playerFolder('2'), true)).toEqual([])
    expect(await readPlayerLook('2')).toEqual(nextLook)
    await rm(playerFolder('1'), { recursive: true })
    const restored = await photoBackupPart.prepare(exported.json, { dir: scratch, list: exported.files ?? [] },
      { record: {}, dirs: [], archive: join(root, 'backup.zip') })
    await restored.commit()
    expect(await readPlayerLook('1')).toEqual(look)
    expect((await readPlayerPortrait('1'))?.info).toMatchObject({ engine: 'anima', seed: 13 })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
