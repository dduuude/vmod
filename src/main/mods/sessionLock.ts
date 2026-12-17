import { mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs'
import { join } from 'path'

/**
 * The lock a running copy of the game holds on its `data/mods`, so that a second copy started on
 * the same data folder neither replays `pending.json` nor changes the mods under the first. It is a
 * file naming the holder's process id, touched while the copy runs; a holder that has stopped, or
 * a lock not touched for a while (the id reused by another process after a crash), is stale.
 */

const LOCK_FILE = 'session.lock'
const TOUCH_MS = 60_000
const STALE_MS = 5 * 60_000

let held: { path: string; timer: NodeJS.Timeout } | null = null
let releasedOnExit = false

function liveHolder(path: string): boolean {
  try {
    if (Date.now() - statSync(path).mtimeMs > STALE_MS) return false
    const pid = Number(readFileSync(path, 'utf8').trim())
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return false
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process is there, owned by someone else. Anything else: no holder to defer to.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Takes the lock on `modsDir`, answering whether this copy holds it. A lock that cannot be written
 * at all (a read-only folder) is answered as held, so the game behaves as it would with no lock.
 */
export function takeModLock(modsDir: string, warn: (line: string) => void = console.warn): boolean {
  const path = join(modsDir, LOCK_FILE)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(modsDir, { recursive: true })
      writeFileSync(path, `${process.pid}\n`, { flag: 'wx' })
      const timer = setInterval(touchModLock, TOUCH_MS)
      timer.unref()
      held = { path, timer }
      // Covers exits that skip Electron's quit sequence.
      if (!releasedOnExit) process.on('exit', releaseModLock)
      releasedOnExit = true
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        warn(`[mods] could not take ${LOCK_FILE}: ${(error as Error).message}`)
        return true
      }
    }
    if (liveHolder(path)) return false
    rmSync(path, { force: true })
  }
  return false
}

/**
 * Marks the lock as still held, if this copy holds it. Also called as the computer wakes, so a
 * copy that slept past the stale time is not taken for gone by one opened just after.
 */
export function touchModLock(): void {
  if (!held) return
  try {
    // A lock another copy has taken over stays that copy's.
    if (readFileSync(held.path, 'utf8').trim() !== String(process.pid)) return
    const now = new Date()
    utimesSync(held.path, now, now)
  } catch {
    // A missed touch only brings the lock nearer to stale.
  }
}

/** Gives the lock up, if this copy holds it. Safe to call more than once. */
export function releaseModLock(): void {
  if (!held) return
  const { path, timer } = held
  held = null
  clearInterval(timer)
  try {
    if (readFileSync(path, 'utf8').trim() === String(process.pid)) rmSync(path, { force: true })
  } catch {
    // Already gone.
  }
}
