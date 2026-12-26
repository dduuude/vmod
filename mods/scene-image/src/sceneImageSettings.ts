export type CameraStyle = 'auto' | 'wide' | 'medium' | 'close'

export interface SceneImageSettings {
  styleLoraStrength: number
  extraPositiveTags: string
  cameraStyle: CameraStyle
}

export const DEFAULT_SCENE_IMAGE_SETTINGS: SceneImageSettings = {
  styleLoraStrength: 1,
  extraPositiveTags: '',
  cameraStyle: 'auto'
}

export function isCameraStyle(value: unknown): value is CameraStyle {
  return value === 'auto' || value === 'wide' || value === 'medium' || value === 'close'
}

export function isStyleLoraStrength(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1.2
}

export function isSceneImageSettings(value: unknown): value is SceneImageSettings {
  if (typeof value !== 'object' || value === null) return false
  const settings = value as Record<string, unknown>
  return (
    isStyleLoraStrength(settings.styleLoraStrength) &&
    typeof settings.extraPositiveTags === 'string' &&
    isCameraStyle(settings.cameraStyle)
  )
}
