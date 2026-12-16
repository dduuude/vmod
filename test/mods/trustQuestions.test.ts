import { existsSync, readFileSync } from 'fs'
import { mkdtemp } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The two trust questions main asks before it widens what the game trusts, through the real
 * `registerModIpc` handlers: only Electron is a stub, and the test answers its message box.
 */
let root = ''
const showMessageBox = vi.fn()
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => root, getPath: () => root, getVersion: () => '0.6.0', commandLine: { hasSwitch: () => false } },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  ipcMain: { on: () => {}, handle: () => {} },
  dialog: { showMessageBox: (...args: unknown[]) => showMessageBox(...args) },
  net: {},
  powerMonitor: { on: () => {} },
  protocol: {},
  safeStorage: {}
}))

const { registerModIpc } = await import('../../src/main/mods/session')
const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
registerModIpc((channel, listener) => { handlers.set(channel, listener as (event: unknown, ...args: unknown[]) => unknown) })
const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ sender: {} }, ...args)

function stored(): { allowUnreviewedMain?: boolean; modSources?: string[] } {
  const path = join(root, 'data', 'settings.json')
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
}

describe('main asks before it trusts more', () => {
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'vu-trust-'))
    showMessageBox.mockReset()
  })

  it('turns on unreviewed main code only for Turn on with the box ticked', async () => {
    showMessageBox.mockResolvedValueOnce({ response: 1, checkboxChecked: true })
    expect(await call('mods:setAllowUnreviewedMain', true)).toBe(false)
    expect(stored().allowUnreviewedMain).not.toBe(true)

    showMessageBox
      .mockResolvedValueOnce({ response: 0, checkboxChecked: false })
      .mockResolvedValueOnce({ response: 0, checkboxChecked: true })
    expect(await call('mods:setAllowUnreviewedMain', true)).toBe(true)
    expect(showMessageBox).toHaveBeenCalledTimes(3)
    expect(stored().allowUnreviewedMain).toBe(true)
  })

  it('adds a source only once the player agrees, and asks nothing for one already listed', async () => {
    showMessageBox.mockResolvedValueOnce({ response: 1 })
    expect(await call('mods:addSource', 'https://example.com/list.json')).toBe(false)
    expect(stored().modSources ?? []).toEqual([])

    showMessageBox.mockResolvedValueOnce({ response: 0 })
    expect(await call('mods:addSource', 'https://example.com/list.json')).toBe(true)
    expect(stored().modSources).toEqual(['https://example.com/list.json'])
    expect(await call('mods:addSource', 'https://example.com/list.json')).toBe(true)
    expect(showMessageBox).toHaveBeenCalledTimes(2)
  })
})
