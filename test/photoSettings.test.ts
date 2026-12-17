import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { DEFAULT_PHOTO_SETTINGS } from '../src/shared/photoSettings'

let root = ''
vi.mock('electron', () => ({ app: {
  isPackaged: false, getAppPath: () => root, getPath: () => root
} }))

it('migrates the old switch only on a missing file and round-trips a valid configuration', async () => {
  const { readPhotoSettings, savePhotoSettings } = await import('../src/main/photoSettings')
  root = await mkdtemp(join(tmpdir(), 'photo-settings-'))
  try {
    expect(await readPhotoSettings()).toEqual(DEFAULT_PHOTO_SETTINGS)
    await writeFile(join(root, 'data', 'mods.json'), JSON.stringify({
      schemaVersion: 1, options: { 'photo-feature:duo': true }
    }))
    const migrated = await readPhotoSettings()
    expect(migrated.sdxl.groupPhotos).toBe(true)
    expect(migrated.anima.groupPhotos).toBe(false)

    const path = join(root, 'data', 'mod-data', 'photo-feature', 'settings.json')
    await writeFile(path, JSON.stringify({ ...migrated, anima: { ...migrated.anima, sampling: { steps: -1 } } }))
    expect(await readPhotoSettings()).toEqual(DEFAULT_PHOTO_SETTINGS)

    const valid = structuredClone(DEFAULT_PHOTO_SETTINGS)
    valid.engine = 'anima'
    valid.anima.diffusionModel = 'Nova/model.safetensors'
    valid.anima.groupPhotos = true
    await savePhotoSettings(valid)
    expect(await readPhotoSettings()).toEqual(valid)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
