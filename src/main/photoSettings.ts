import { dirname, join } from 'node:path'
import { comfyModelFiles, modDataPath, readJsonFile, writeAtomicJson } from '@vx/modkit/main'
import { appError, messageOf, optionKey } from '@vx/modkit/shared'
import { PHOTO_FEATURE_ID } from '../shared/photoDefinition'
import {
  animaModelPicks, DEFAULT_PHOTO_SETTINGS, isPhotoSettings, missingAnimaModels,
  type PhotoConfiguration, type PhotoEngine, type PhotoModelLists, type PhotoSettings
} from '../shared/photoSettings'

const readOptions = {
  malformed: { code: 'PHOTO_SETTINGS_INVALID', message: 'Could not read photo settings.' },
  unreadable: { code: 'PHOTO_SETTINGS_UNREADABLE', message: 'Could not read photo settings.' },
  onMissing: () => undefined
}

/** The old option survives under its original key even after its declaration is removed. */
async function legacyDuo(folder: string): Promise<boolean> {
  try {
    const path = join(dirname(dirname(folder)), 'mods.json')
    const read = await readJsonFile(path, readOptions)
    if (read.kind === 'missing') return false
    const mods = read.parsed as { schemaVersion?: unknown; options?: Record<string, unknown> } | null
    return mods?.schemaVersion === 1 && mods.options?.[optionKey(PHOTO_FEATURE_ID, 'duo')] === true
  } catch {
    return false
  }
}

export async function readPhotoSettings(): Promise<PhotoSettings> {
  const defaults = structuredClone(DEFAULT_PHOTO_SETTINGS)
  try {
    const folder = await modDataPath(PHOTO_FEATURE_ID)
    const read = await readJsonFile(join(folder, 'settings.json'), readOptions)
    if (read.kind === 'missing') defaults.sdxl.groupPhotos = await legacyDuo(folder)
    else if (isPhotoSettings(read.parsed)) return read.parsed
  } catch {
    // An unreadable or malformed settings file has the same defaults as an invalid record.
  }
  return defaults
}

export async function savePhotoSettings(settings: unknown): Promise<void> {
  if (!isPhotoSettings(settings)) {
    throw appError('PHOTO_SETTINGS_INVALID', 'Check the photo settings and try again.')
  }
  const folder = await modDataPath(PHOTO_FEATURE_ID)
  await writeAtomicJson(join(folder, 'settings.json'), settings, {
    code: 'PHOTO_SETTINGS_UNWRITABLE', message: 'Could not save photo settings.'
  })
}

/** The first request refreshes the server listing once for all five dropdowns. */
async function modelLists(refresh: boolean, includeSdxl: boolean): Promise<PhotoModelLists> {
  const loras = await comfyModelFiles('loras', refresh)
  const [diffusion_models, text_encoders, vae, checkpoints] = await Promise.all([
    comfyModelFiles('diffusion_models'), comfyModelFiles('text_encoders'), comfyModelFiles('vae'),
    includeSdxl ? comfyModelFiles('checkpoints') : []
  ])
  return { checkpoints, loras, diffusion_models, text_encoders, vae }
}

export async function photoConfiguration(includeSdxl = false, refresh = false, requested?: PhotoEngine): Promise<PhotoConfiguration> {
  const settings = await readPhotoSettings()
  const target = requested ?? settings.engine
  if (target === 'sdxl' && !includeSdxl) return { settings, engine: 'sdxl' }
  try {
    const models = await modelLists(refresh, includeSdxl)
    const anima = animaModelPicks(settings.anima, models)
    const engine = target === 'anima' && !missingAnimaModels(anima, models) ? 'anima' : 'sdxl'
    return { settings: { ...settings, anima }, engine, models }
  } catch (error) {
    return { settings, engine: 'sdxl', modelError: messageOf(error) }
  }
}

const fallbackReasons = new Set<string>()

export async function photoRenderConfiguration(): Promise<PhotoConfiguration> {
  const config = await photoConfiguration(false, true)
  if (config.settings.engine === 'anima' && config.engine === 'sdxl') {
    const reason = config.modelError ?? 'Anima model settings are incomplete or a file is missing.'
    if (!fallbackReasons.has(reason)) {
      fallbackReasons.add(reason)
      console.warn(`[photo] Using SDXL. ${reason}`)
    }
  }
  return config
}
