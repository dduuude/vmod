import { tmpdir } from 'os'
import { mkdtemp, mkdir, readdir, rm, access } from 'fs/promises'
import { join } from 'path'
import {
  extractZip, requiredBackupPart,
  type BackupPart, type BackupPartLegacy
} from '@vx/modkit/main'
import { appError, BACKUP_ZIP_LIMITS, SAFE_CHAR_ID, SAFE_NUMERIC_ID } from '@vx/modkit/shared'
import { isPhotoSidecar } from '../shared/photoFiles'
import {
  copyPhotoFile, forgetPhotoMoves, getPhotoPath, getPhotosRoot, isPhotoImage, legacyPhotosRoot, movePhotoFiles,
  playerFolder, playerFolderExists, photoCharacters, photoFileRendering, photoNames, readPhotoSidecar
} from './photoFiles'
import { PLAYER_PORTRAIT_FILES, type PlayerPortraitFile } from '../shared/photoPlayerLook'
import { copyPlayerPhotoFile, copyPlayerPhotoFolder } from './photoPlayerPortrait'
import { PHOTO_FEATURE_ID } from '../shared/photoSwitches'

/** Photo's required share of a backup, including its older companion archives. */

/** The companion archive older Photo versions kept beside the game's backup. */
export function localPhotosBackupPath(backup: string): string {
  return backup.replace(/(\.zip)?$/i, '.photos.zip')
}

/** Recognizes only Photo's character files and the fixed files of the reader. */
function entryOf(rel: string) {
  const [pid, folder, file, ...rest] = rel.replaceAll('\\', '/').split('/')
  if (rest.length || !SAFE_NUMERIC_ID.test(pid ?? '')) return null
  if (folder === '_player' && PLAYER_PORTRAIT_FILES.includes(file as PlayerPortraitFile)) {
    return { pid, folder, file: file as PlayerPortraitFile, player: true as const }
  }
  if (!SAFE_CHAR_ID.test(folder ?? '') || !(isPhotoImage(file ?? '') || isPhotoSidecar(file ?? ''))) return null
  return { pid, folder, file, player: false as const }
}

/** Checks the file by its recognized type before keeping a backup copy. */
async function copyEntry(entry: NonNullable<ReturnType<typeof entryOf>>, source: string, dest: string): Promise<boolean> {
  if (entry.player) return copyPlayerPhotoFile(source, dest, entry.file)
  if (isPhotoSidecar(entry.file) && !(await readPhotoSidecar(source))) return false
  await copyPhotoFile(source, dest)
  return true
}

/** Lists extracted regular files without following links. */
async function filesUnder(root: string, prefix = ''): Promise<string[]> {
  const files: string[] = []
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) files.push(...await filesUnder(root, rel))
    else if (entry.isFile()) files.push(rel)
    else throw appError('PHOTO_BACKUP_INVALID', 'The photo backup contains a link or special file.')
  }
  return files
}

/** Stages an older companion under Photo's own folder, with the guarded backup limits. */
async function legacyFiles(legacy: BackupPartLegacy, stage: string): Promise<string[]> {
  const archive = localPhotosBackupPath(legacy.archive)
  try { await access(archive) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const extracted = join(stage, '.legacy')
  await mkdir(extracted)
  await extractZip(archive, extracted, BACKUP_ZIP_LIMITS)
  const files = await filesUnder(extracted)
  for (const rel of files) {
    const entry = entryOf(rel)
    if (!entry) continue
    await copyEntry(entry, join(extracted, rel), join(stage, rel))
  }
  await rm(extracted, { recursive: true, force: true })
  return filesUnder(stage)
}

export const photoBackupPart: BackupPart = {
  export: async ({ scratch, playthroughIds }) => {
    const files: string[] = []
    for (const pid of playthroughIds) {
      await movePhotoFiles(pid)
      const readerFiles = await copyPlayerPhotoFolder(playerFolder(pid), join(scratch, pid, '_player'), false)
      files.push(...readerFiles.map(file => `${pid}/_player/${file}`))
      const copied = new Set<string>()
      for (const root of [getPhotosRoot(pid), legacyPhotosRoot(pid)]) {
        for (const charId of await photoCharacters(root)) {
          for (const file of await photoNames(join(root, charId))) {
            const rel = `${pid}/${charId}/${file}`
            if (photoFileRendering(pid, charId, file)) continue
            const source = join(root, charId, file)
            // Old or unreadable metadata never makes a finished image optional.
            // The new folder is read first; an older copy of the same name is never the backup's.
            if (copied.has(rel)) continue
            if (isPhotoSidecar(file) && !(await readPhotoSidecar(source))) continue
            await copyPhotoFile(source, join(scratch, pid, charId, file))
            copied.add(rel)
            files.push(rel)
          }
        }
      }
    }
    return { json: { schemaVersion: 1 }, files }
  },
  prepare: async (json, files, legacy) => {
    // Staged in the system's temporary folder, so a restore makes no global mod-data folder.
    const stage = await mkdtemp(join(tmpdir(), 'vx-photo-restore-'))
    try {
      let names: string[]
      if (json === undefined && files.list.length === 0) {
        names = await legacyFiles(legacy, stage)
      } else {
        if (!json || typeof json !== 'object' || !('schemaVersion' in json) || json.schemaVersion !== 1) {
          throw appError('PHOTO_BACKUP_INVALID', 'The photo backup format is not supported.')
        }
        names = []
        for (const rel of files.list) {
          const entry = entryOf(rel)
          if (!entry) throw appError('PHOTO_BACKUP_INVALID', 'The photo backup has an invalid filename.')
          const source = join(files.dir, rel)
          if (await copyEntry(entry, source, join(stage, entry.pid, entry.folder, entry.file))) names.push(rel)
        }
      }
      return {
        commit: async () => {
          try {
            for (const rel of names) {
              const entry = entryOf(rel)!
              let dest: string
              try {
                if (entry.player) {
                  const folder = playerFolder(entry.pid)
                  await playerFolderExists(folder)
                  dest = join(folder, entry.file)
                } else dest = getPhotoPath(entry.pid, entry.folder, entry.file)
              } catch (error) {
                if ((error as { code?: string }).code === 'MOD_DATA_NO_PLAYTHROUGH') continue
                throw error
              }
              await copyEntry(entry, join(stage, entry.pid, entry.folder, entry.file), dest)
            }
          } finally {
            await rm(stage, { recursive: true, force: true })
            // The restored saves folder may hold old photo folders again: the next read looks.
            forgetPhotoMoves()
          }
        },
        discard: () => rm(stage, { recursive: true, force: true })
      }
    } catch (error) {
      await rm(stage, { recursive: true, force: true })
      throw error
    }
  }
}

let registered = false

export function registerPhotoBackup(): void {
  if (registered) return
  requiredBackupPart(PHOTO_FEATURE_ID, photoBackupPart)
  registered = true
}
