import { useSyncExternalStore } from 'react'

/** Where the picture is drawn: behind the sprites, over everything on the stage, or not at all. */
export type SceneImageMode = 'background' | 'full' | 'hidden'

export interface SceneImageState {
  url: string | null
  mode: SceneImageMode
}

let state: SceneImageState = { url: null, mode: 'hidden' }
const listeners = new Set<() => void>()

function change(next: SceneImageState): void {
  if (state.url !== null && state.url !== next.url) URL.revokeObjectURL(state.url)
  state = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The picture on the stage and how it is shown, redrawn when either changes. */
export function useSceneImage(): SceneImageState {
  return useSyncExternalStore(subscribe, () => state, () => state)
}

/** Shows a new picture behind the sprites; the one it replaces is released. */
export function setSceneImage(url: string): void {
  change({ url, mode: 'background' })
}

export function setSceneImageMode(mode: SceneImageMode): void {
  if (state.url === null || state.mode === mode) return
  change({ url: state.url, mode })
}

/** Takes the picture off the stage and releases it. */
export function dismissSceneImage(): void {
  if (state.url === null) return
  change({ url: null, mode: 'hidden' })
}
