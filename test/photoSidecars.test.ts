import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readPhotoSidecar } from '../src/main/photoFiles'
import { describe, expect, it, vi } from 'vitest'
import { isPhotoFile, isPhotoSidecar, photoSidecarOf } from '../src/shared/photoFiles'

vi.mock('electron', () => ({ app: {} }))

describe('photo sidecar names', () => {
  it('shares a stem with current PNG/WebP pictures and legacy pictures', () => {
    for (const file of ['k3f9x2ab7q.png', 'k3f9x2ab7q.webp', 'risa_chat_001.png', 'risa_chat_001.webp', 'risa_bunnyboard_123456.webp', 'photo_1790092329373_a1b2c3d4.png']) {
      const sidecar = photoSidecarOf(file)
      expect(isPhotoSidecar(sidecar)).toBe(true)
      expect(photoSidecarOf(sidecar.replace(/\.json$/, '.png'))).toBe(sidecar)
      expect(isPhotoFile(sidecar)).toBe(false)
      expect(isPhotoSidecar(file)).toBe(false)
    }
  })

  it('refuses JSON names outside the picture vocabulary', () => {
    for (const name of ['../risa_chat_001.json', 'risa_chat_1.json', 'risa_diary_001.json', 'Risa_chat_001.json', 'photo_1_A1B2C3D4.json', 'settings.json', 'risa_chat_001.json.png']) {
      expect(isPhotoSidecar(name)).toBe(false)
      expect(isPhotoFile(name)).toBe(false)
    }
  })

})

it('accepts original and Anima sidecars and refuses unknown engines', async () => {
  const root = await mkdtemp(join(tmpdir(), 'photo-sidecar-'))
  const path = join(root, 'k3f9x2ab7q.json')
  const sidecar = { schemaVersion: 1, seed: 42, tier: 'everyday', positive: 'scene', negative: 'negative' }
  try {
    for (const engine of [undefined, 'anima', 'sdxl']) {
      const record = engine === undefined ? sidecar : { ...sidecar, engine }
      await writeFile(path, JSON.stringify(record))
      expect(await readPhotoSidecar(path)).toEqual(engine === 'sdxl' ? undefined : record)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps each half’s LoRA on a photo of two and refuses one that does not line up with its people', async () => {
  const root = await mkdtemp(join(tmpdir(), 'photo-sidecar-'))
  const path = join(root, 'k3f9x2ab7q.json')
  const duo = {
    schemaVersion: 1, seed: 42, tier: 'everyday', positive: 'scene', negative: 'negative',
    left: 'left', right: 'right', couple: 'ppm', people: ['a', 'b']
  }
  try {
    for (const [halfLoras, kept] of [
      [[{ name: 'a.safetensors', weight: 0.8 }, null], true],
      [[{ name: 'a.safetensors', weight: 0.8 }], false],
      [[{ name: 'a.safetensors' }, null], false]
    ] as const) {
      const record = { ...duo, halfLoras }
      await writeFile(path, JSON.stringify(record))
      expect(await readPhotoSidecar(path)).toEqual(kept ? record : undefined)
    }
    const { couple: _couple, left: _left, right: _right, ...solo } = duo
    await writeFile(path, JSON.stringify({ ...solo, halfLoras: [null, null] }))
    expect(await readPhotoSidecar(path)).toBeUndefined()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
