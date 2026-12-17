import { create } from 'zustand'
import { currentRun, gameFacts, runStale, subscribeRosterIds } from '@vx/modkit/renderer'
import { photoSwitches } from '../../shared/photoSwitches'
import type { PlayerLook, PlayerPortraitDraw } from '../../shared/photoPlayerLook'
import { photoInvoke } from './photoInvoke'
import { encodePhotoWebp } from './photoWebp'

interface PortraitJob {
  pid: string
  run: object
  busy: boolean
  error: string
}

export const usePortraitJob = create<{ job: PortraitJob | null }>(() => ({ job: null }))
const edits = new Map<string, ReturnType<typeof save>>()

/** Saves one edit through main's atomic writer. */
function save(pid: string, look: PlayerLook) {
  return photoInvoke('savePlayerLook', [pid, look])
}

/** Keeps edits in order even if the popup closes during a save. */
export async function persistPlayerLook(pid: string, look: PlayerLook) {
  const before = edits.get(pid)
  const pending = (async () => {
    await before
    return save(pid, look)
  })()
  edits.set(pid, pending)
  try { return await pending }
  finally { if (edits.get(pid) === pending) edits.delete(pid) }
}

/** Loads the last edit, including one kept while the previous popup was closing. */
export async function loadPlayerLook(pid: string) {
  await edits.get(pid)
  return photoInvoke('playerLook', [pid])
}

/** Owns a draw from its first write through optional WebP storage, outside the popup. */
export async function renderPlayerPortrait(pid: string, draw: PlayerPortraitDraw): Promise<void> {
  const run = currentRun()
  const previous = usePortraitJob.getState().job
  if (previous?.busy && previous.pid === pid && previous.run === run) return
  const job: PortraitJob = { pid, run, busy: true, error: '' }
  usePortraitJob.setState({ job })
  const controller = new AbortController()
  const { signal } = controller
  const check = (): void => {
    if (runStale(run) || gameFacts().playthroughId !== pid) controller.abort()
  }
  const off = subscribeRosterIds(check)
  const timer = setInterval(check, 100)
  let error = ''
  try {
    check()
    if (signal.aborted) return
    const saved = await edits.get(pid)
    check()
    if (signal.aborted) return
    if (saved && !saved.ok) { error = saved.error.message; return }
    const result = await photoInvoke('drawPortrait', [pid, draw], signal)
    if (!result.ok) { error = result.error.message; return }
    if (photoSwitches().webp) {
      try {
        const found = await photoInvoke('readPortrait', [pid], signal)
        if (found.ok && found.data?.mime === 'image/png') {
          const bytes = await encodePhotoWebp(found.data.bytes)
          check()
          if (!signal.aborted) await photoInvoke('storePortraitWebp', [pid, result.data, bytes], signal)
        }
      } catch (err) { console.warn('[photo] kept the portrait as PNG:', err) }
    }
  } finally {
    clearInterval(timer)
    off()
    if (usePortraitJob.getState().job === job) {
      usePortraitJob.setState({ job: signal.aborted ? null : { ...job, busy: false, error } })
    }
  }
}
