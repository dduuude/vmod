export type CameraStyle = 'auto' | 'wide' | 'medium' | 'close'
export type ImageQuality = 'fast' | 'faces' | 'high'

export interface SceneImageSettings {
  styleLoraStrength: number
  extraPositiveTags: string
  cameraStyle: CameraStyle
  imageQuality: ImageQuality
  useCharacterLora: boolean
  characterPresets: string
}

export const MAX_CHARACTER_PRESETS_LENGTH = 20000

export const DEFAULT_SCENE_IMAGE_SETTINGS: SceneImageSettings = {
  styleLoraStrength: 1,
  extraPositiveTags: '',
  cameraStyle: 'auto',
  imageQuality: 'faces',
  useCharacterLora: true,
  characterPresets: ''
}

export function isCameraStyle(value: unknown): value is CameraStyle {
  return value === 'auto' || value === 'wide' || value === 'medium' || value === 'close'
}

export function isImageQuality(value: unknown): value is ImageQuality {
  return value === 'fast' || value === 'faces' || value === 'high'
}

export function isStyleLoraStrength(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1.2
}

/**
 * Settings read off a saved or submitted record, with any field a record saved by an older
 * version of the mod lacks filled in from the defaults, or null where a field it has is invalid.
 */
export function sceneImageSettingsOf(value: unknown): SceneImageSettings | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const merged = { ...DEFAULT_SCENE_IMAGE_SETTINGS }
  for (const key of Object.keys(DEFAULT_SCENE_IMAGE_SETTINGS) as (keyof SceneImageSettings)[]) {
    if (record[key] !== undefined) Object.assign(merged, { [key]: record[key] })
  }
  return (
    isStyleLoraStrength(merged.styleLoraStrength) &&
    typeof merged.extraPositiveTags === 'string' &&
    isCameraStyle(merged.cameraStyle) &&
    isImageQuality(merged.imageQuality) &&
    typeof merged.useCharacterLora === 'boolean' &&
    typeof merged.characterPresets === 'string' &&
    merged.characterPresets.length <= MAX_CHARACTER_PRESETS_LENGTH
  )
    ? merged
    : null
}
