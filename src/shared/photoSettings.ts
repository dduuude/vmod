export type PhotoEngine = 'sdxl' | 'anima'
export const ANIMA_GROUP_MAX = 4

export const PHOTO_SAMPLERS = [
  'euler', 'euler_ancestral', 'heun', 'lms', 'dpm_2', 'dpm_2_ancestral',
  'dpmpp_2s_ancestral', 'dpmpp_sde', 'dpmpp_2m', 'dpmpp_2m_sde', 'dpmpp_3m_sde',
  'ddpm', 'ddim', 'lcm', 'uni_pc'
] as const
export const PHOTO_SCHEDULERS = [
  'normal', 'karras', 'exponential', 'sgm_uniform', 'simple', 'ddim_uniform', 'beta'
] as const

export interface PhotoSampler {
  steps: number
  cfg: number
  sampler: (typeof PHOTO_SAMPLERS)[number]
  scheduler: (typeof PHOTO_SCHEDULERS)[number]
}

interface EngineSettings {
  lora: string | null
  loraWeight: number
  sampling: PhotoSampler
  groupPhotos: boolean
  readerInScenePhotos?: boolean
}

export interface PhotoSettings {
  schemaVersion: 1
  engine: PhotoEngine
  /** A null LoRA uses the game's style, an empty string removes it. */
  sdxl: EngineSettings & { checkpoint: string | null }
  anima: EngineSettings & { diffusionModel: string | null; textEncoder: string | null; vae: string | null }
}

export const DEFAULT_PHOTO_SETTINGS: PhotoSettings = {
  schemaVersion: 1,
  engine: 'sdxl',
  sdxl: {
    checkpoint: null, lora: null, loraWeight: 1, groupPhotos: false, readerInScenePhotos: false,
    sampling: { steps: 16, cfg: 4, sampler: 'dpmpp_2m_sde', scheduler: 'sgm_uniform' }
  },
  anima: {
    diffusionModel: null, textEncoder: null, vae: null, lora: null, loraWeight: 1,
    groupPhotos: false, readerInScenePhotos: false, sampling: { steps: 28, cfg: 5, sampler: 'euler_ancestral', scheduler: 'normal' }
  }
}

export const GAME_PHOTO_CHECKPOINT = 'novaAnimeXL_ilV190.safetensors'
export const GAME_PHOTO_LORA = 'usnrStyle.safetensors'

export type PhotoModelLists = Record<'checkpoints' | 'loras' | 'diffusion_models' | 'text_encoders' | 'vae', string[]>

export interface PhotoConfiguration {
  settings: PhotoSettings
  engine: PhotoEngine
  models?: PhotoModelLists
  modelError?: string
}

export function isPhotoEngine(value: unknown): value is PhotoEngine {
  return value === 'sdxl' || value === 'anima'
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function numberIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function modelName(value: unknown): boolean {
  return value === null || (typeof value === 'string' && value.trim().length > 0)
}

function engineSettings(value: Record<string, unknown>): boolean {
  const { sampling } = value
  return (value.lora === '' || modelName(value.lora)) && numberIn(value.loraWeight, -10, 10) &&
    (value.readerInScenePhotos === undefined || typeof value.readerInScenePhotos === 'boolean') &&
    typeof value.groupPhotos === 'boolean' && record(sampling) &&
    numberIn(sampling.steps, 1, 10000) && Number.isInteger(sampling.steps) &&
    numberIn(sampling.cfg, 0, 100) &&
    PHOTO_SAMPLERS.some(name => name === sampling.sampler) &&
    PHOTO_SCHEDULERS.some(name => name === sampling.scheduler)
}

export function isPhotoSettings(value: unknown): value is PhotoSettings {
  if (!record(value) || value.schemaVersion !== 1 || !isPhotoEngine(value.engine)) return false
  const { sdxl, anima } = value
  return record(sdxl) && engineSettings(sdxl) && modelName(sdxl.checkpoint) &&
    record(anima) && engineSettings(anima) && anima.lora !== '' &&
    modelName(anima.diffusionModel) && modelName(anima.textEncoder) && modelName(anima.vae)
}

function preferredFile(files: readonly string[], preferred: string): string | null {
  return files.includes(preferred) ? preferred : files.length === 1 ? files[0] : null
}

/** A saved name is kept even when the file has been moved. */
export function animaModelPicks(settings: PhotoSettings['anima'], lists: PhotoModelLists): PhotoSettings['anima'] {
  return {
    ...settings,
    textEncoder: settings.textEncoder ?? preferredFile(lists.text_encoders, 'qwen_3_06b_base.safetensors'),
    vae: settings.vae ?? preferredFile(lists.vae, 'qwen_image_vae.safetensors')
  }
}

export function missingAnimaModels(picks: PhotoSettings['anima'], lists: PhotoModelLists): boolean {
  return !picks.diffusionModel || !lists.diffusion_models.includes(picks.diffusionModel) ||
    !picks.textEncoder || !lists.text_encoders.includes(picks.textEncoder) ||
    !picks.vae || !lists.vae.includes(picks.vae) ||
    (picks.lora !== null && (picks.lora === GAME_PHOTO_LORA || !lists.loras.includes(picks.lora)))
}
