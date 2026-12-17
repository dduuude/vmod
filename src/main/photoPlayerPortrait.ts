import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rm } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { sniffImageFile, writeAtomicBytes, writeAtomicJson } from '@vx/modkit/main'
import { appError, imageTypeOf } from '@vx/modkit/shared'
import {
  parsePlayerLook, type PlayerLook, type PlayerPortrait, type PlayerPortraitFile, type PlayerPortraitSidecar
} from '../shared/photoPlayerLook'
import { playerFolder, playerFolderExists, playerPhotoNames, readPhotoSidecar } from './photoFiles'
import { recoverPhotoSwap, replacePhotoPair } from './photoSwap'

const writeError = { code: 'PHOTO_WRITE_FAILED', message: 'Could not save the portrait.' }
const writes = new Map<string, Promise<unknown>>()
const digest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/**
 * Makes the reader's folder only beneath a playthrough folder that still exists, two levels above
 * the mod data it sits in, so a write that finishes after the playthrough was deleted cannot
 * make it again.
 */
async function makePlayerFolder(folder: string): Promise<void> {
  const playthrough = join(dirname(folder), '..', '..')
  let at = playthrough
  for (const part of relative(playthrough, folder).split(sep)) {
    at = join(at, part)
    try {
      await mkdir(at)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EEXIST') continue
      if (code === 'ENOENT') throw appError('MOD_DATA_NO_PLAYTHROUGH', 'That playthrough is not here.')
      throw error
    }
  }
}

/** Makes reads, copies and swaps see a whole portrait pair. */
async function withFolder<T>(folder: string, work: () => Promise<T>): Promise<T> {
  const before = writes.get(folder)
  const next = (async () => {
    await before?.catch(() => {})
    if (await playerFolderExists(folder)) await recoverPhotoSwap(folder, 'portrait.png')
    return work()
  })()
  writes.set(folder, next)
  try { return await next }
  finally { if (writes.get(folder) === next) writes.delete(folder) }
}

async function regularBytes(path: string, limit: number): Promise<Buffer | null> {
  try {
    const stat = await lstat(path)
    return stat.isFile() && stat.size <= limit ? await readFile(path) : null
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** Reads a bounded look file without following links. */
async function readLookFile(path: string): Promise<PlayerLook | null> {
  const bytes = await regularBytes(path, 16 * 1024)
  if (!bytes) return null
  try { return parsePlayerLook(JSON.parse(bytes.toString())) }
  catch { return null }
}

/** The current look, independent of its last draw. */
export async function readPlayerLook(pid: string): Promise<PlayerLook | null> {
  const folder = playerFolder(pid)
  if (!(await playerFolderExists(folder))) return null
  return readLookFile(join(folder, 'look.json'))
}

/** Writes a validated look before any rendering starts. */
export async function savePlayerLook(pid: string, value: unknown): Promise<void> {
  const look = parsePlayerLook(value)
  if (!look) throw appError('PHOTO_LOOK_INVALID', 'Enter clothing and appearance tags for your portrait.')
  const folder = playerFolder(pid)
  await withFolder(folder, async () => {
    await makePlayerFolder(folder)
    await writeAtomicJson(join(folder, 'look.json'), look, writeError)
  })
}

/** The portrait's recorded look, engine, seed and prompt. */
async function readPortraitInfo(folder: string): Promise<PlayerPortraitSidecar | null> {
  const info = await readPhotoSidecar(join(folder, 'portrait.json')) as PlayerPortraitSidecar | undefined
  if (!info || info.tier !== 'everyday' || info.orientation || info.couple) return null
  const look = parsePlayerLook(info.look)
  return look ? { ...info, look } : null
}

const IMAGE_LIMIT = 32 * 1024 * 1024

/** Supplies the latest preview and its matching render metadata. */
export async function readPlayerPortrait(pid: string): Promise<PlayerPortrait | null> {
  const folder = playerFolder(pid)
  return withFolder(folder, async () => {
    if (!(await playerFolderExists(folder))) return null
    for (const extension of ['webp', 'png'] as const) {
      const bytes = await regularBytes(join(folder, `portrait.${extension}`), IMAGE_LIMIT)
      const mime = `image/${extension}` as const
      if (bytes && imageTypeOf(bytes) === mime) return { bytes, mime, info: await readPortraitInfo(folder) }
    }
    return null
  })
}

/** Stages the completed image and its look before replacing the current portrait. */
async function writePortraitPair(
  folder: string, bytes: Uint8Array, info: PlayerPortraitSidecar, signal: AbortSignal
): Promise<void> {
  const mime = imageTypeOf(bytes)
  if (bytes.length > IMAGE_LIMIT || (mime !== 'image/png' && mime !== 'image/webp')) {
    throw appError('PHOTO_FILE_INVALID', 'The portrait must be a PNG or WebP.')
  }
  signal.throwIfAborted()
  await makePlayerFolder(folder)
  const stem = `photo_${Date.now()}_${randomUUID().slice(0, 8)}`
  const temporary = `${stem}.${mime === 'image/webp' ? 'webp' : 'png'}`
  const path = join(folder, temporary)
  const sidecar = join(folder, `${stem}.json`)
  try {
    await writeAtomicBytes(path, bytes, writeError)
    await writeAtomicJson(sidecar, info, writeError)
    await replacePhotoPair(folder, 'portrait.png', temporary, async () => path, signal)
  } finally {
    await Promise.all([rm(path, { force: true }), rm(sidecar, { force: true })])
  }
}

/** Replaces the latest portrait after the render has returned all its bytes. */
export async function keepPlayerPortrait(
  pid: string, bytes: Uint8Array, info: PlayerPortraitSidecar, signal: AbortSignal
): Promise<string> {
  const folder = playerFolder(pid)
  await withFolder(folder, () => writePortraitPair(folder, bytes, info, signal))
  return digest(bytes)
}

/** Converts only the PNG that produced this WebP, even if another draw lands first. */
export async function keepPlayerPortraitWebp(
  pid: string, revision: string, bytes: unknown, signal: AbortSignal
): Promise<void> {
  if (!(bytes instanceof Uint8Array) || imageTypeOf(bytes) !== 'image/webp' || !/^[a-f0-9]{64}$/.test(revision)) {
    throw appError('PHOTO_FILE_INVALID', 'The portrait WebP is invalid.')
  }
  const folder = playerFolder(pid)
  await withFolder(folder, async () => {
    const png = await regularBytes(join(folder, 'portrait.png'), IMAGE_LIMIT)
    if (!png || digest(png) !== revision) return
    const info = await readPortraitInfo(folder)
    if (info) await writePortraitPair(folder, bytes, info, signal)
  })
}

/** Copies one recognized reader file through the same validation at export and restore. */
export async function copyPlayerPhotoFile(source: string, destination: string, file: PlayerPortraitFile): Promise<boolean> {
  const bytes = await regularBytes(source, file.endsWith('.json') ? 256 * 1024 : IMAGE_LIMIT)
  if (!bytes) return false
  if (file === 'look.json' && !(await readLookFile(source))) return false
  if (file === 'portrait.json' && !(await readPortraitInfo(dirname(source)))) return false
  if ((file === 'portrait.png' || file === 'portrait.webp') &&
      await sniffImageFile(source) !== (file === 'portrait.png' ? 'image/png' : 'image/webp')) return false
  await mkdir(dirname(destination), { recursive: true })
  await writeAtomicBytes(destination, bytes, writeError)
  return true
}

/** Copies the reader files as one snapshot. An existing semester folder owns its contents. */
export async function copyPlayerPhotoFolder(source: string, destination: string, preserve: boolean): Promise<PlayerPortraitFile[]> {
  return withFolder(source, async () => {
    const files = await playerPhotoNames(source)
    if (!files.length || (preserve && await playerFolderExists(destination))) return []
    const copied: PlayerPortraitFile[] = []
    for (const file of files) {
      if (await copyPlayerPhotoFile(join(source, file), join(destination, file), file)) copied.push(file)
    }
    return copied
  })
}
