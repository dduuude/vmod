import type { Character } from '@vx/modkit/shared'
import { SCENE_READER_KEY, sceneReaderPerson } from '../../shared/photoScene'
import { useMemo, useSyncExternalStore } from 'react'
import { character, characterInfo, subscribeCharacter, subscribeCharacterInfo } from '@vx/modkit/renderer'
import { photoCompanionIds, type ChatPhoto } from '../../shared/photoTypes'

function useCompanionRecords<T>(
  photo: ChatPhoto | null,
  read: (id: string) => T | undefined,
  subscribe: (id: string, listener: () => void) => () => void
): readonly (T | undefined)[] {
  const key = JSON.stringify(photoCompanionIds(photo))
  const store = useMemo(() => {
    const ids = JSON.parse(key) as string[]
    let previous: (T | undefined)[] = []
    const snapshot = (): readonly (T | undefined)[] => {
      const values = ids.map(read)
      if (values.length !== previous.length || values.some((value, index) => value !== previous[index])) {
        previous = values
      }
      return previous
    }
    return {
      snapshot,
      follow(listener: () => void) {
        const stops = ids.map(id => subscribe(id, listener))
        return () => stops.forEach(stop => stop())
      }
    }
  }, [key, read, subscribe])
  return useSyncExternalStore(store.follow, store.snapshot, store.snapshot)
}

export function photoCompanion(
  photo: ChatPhoto | null, id: string, read: (id: string) => Character | undefined
): Character | undefined {
  if (id === SCENE_READER_KEY && photo?.sceneShot?.reader) return sceneReaderPerson(photo.sceneShot.reader)
  return read(id)
}

export function usePhotoCompanions(photo: ChatPhoto) {
  const companions = useCompanionRecords(photo, character, subscribeCharacter)
  return useMemo(() => companions.map((person, index) => person ??
    photoCompanion(photo, photoCompanionIds(photo)[index], () => undefined)), [companions, photo])
}

export function usePhotoCompanionInfo(photo: ChatPhoto | null) {
  return useCompanionRecords(photo, characterInfo, subscribeCharacterInfo)
}
