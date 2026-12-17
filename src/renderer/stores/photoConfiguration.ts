import { create } from 'zustand'
import { subscribeLocalImageSource } from '@vx/modkit/renderer'
import { bindPhotoGroupReader } from '../../shared/photoSwitches'
import type { PhotoConfiguration, PhotoSettings } from '../../shared/photoSettings'
import { photoInvoke } from './photoInvoke'

const useConfiguration = create<{ config: PhotoConfiguration | null }>(() => ({ config: null }))
let revision = 0
let started = false

export function currentPhotoConfiguration(): PhotoConfiguration | null {
  return useConfiguration.getState().config
}

export function usePhotoConfiguration(): PhotoConfiguration | null {
  return useConfiguration(state => state.config)
}

export async function refreshPhotoConfiguration(includeSdxl = false, refresh = false) {
  const request = ++revision
  const result = await photoInvoke('configuration', [includeSdxl, refresh])
  if (result.ok && request === revision) useConfiguration.setState({ config: result.data })
  return result
}

export async function updatePhotoConfiguration(settings: PhotoSettings) {
  const result = await photoInvoke('saveSettings', [settings])
  if (result.ok) {
    revision++
    useConfiguration.setState({ config: result.data })
  }
  return result
}

export function startPhotoConfiguration(): void {
  bindPhotoGroupReader(() => {
    const { config } = useConfiguration.getState()
    const engine = config?.engine ?? 'sdxl'
    return { engine, groupPhotos: config?.settings[engine].groupPhotos ?? false }
  })
  if (started) return
  started = true
  subscribeLocalImageSource(() => {
    useConfiguration.setState({ config: null })
    void refreshPhotoConfiguration()
  })
  void refreshPhotoConfiguration()
}
