import { photoIdentityUrl } from './photoRevision'
import { useSyncExternalStore } from 'react'
import { photoCompanionIds, type ChatPhoto, type PhotoOrientation } from '../../shared/photoTypes'
import { usePhotoConfiguration } from './photoConfiguration'
import { usePhotoPpmState } from './photoPpm'

// Shared by the feed, gallery and full view, so opening a loaded picture knows its shape.
const orientations = new Map<string, PhotoOrientation>()
const listeners = new Set<() => void>()

export function rememberPhotoOrientation(src: string, orientation: PhotoOrientation): void {
  src = photoIdentityUrl(src)
  if (orientations.get(src) === orientation) return
  orientations.set(src, orientation)
  for (const listener of listeners) listener()
}

export function usePhotoOrientation(src: string | null): PhotoOrientation | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    () => src ? orientations.get(photoIdentityUrl(src)) : undefined,
    () => undefined
  )
}

export function loadedPhotoOrientation(image: HTMLImageElement): void {
  rememberPhotoOrientation(image.src, image.naturalWidth > image.naturalHeight ? 'wide' : 'portrait')
}

/** First photos of two use the wide ppm graph. Recorded images still use their own dimensions. */
export function useExpectedPhotoOrientation(photo: ChatPhoto, _src: string | null): PhotoOrientation {
  const state = usePhotoPpmState()
  const config = usePhotoConfiguration()
  return photoCompanionIds(photo).length && (photo.pending || photo.held || photo.failed) &&
    (config?.engine === 'anima' || state === 'installed') ? 'wide' : 'portrait'
}
