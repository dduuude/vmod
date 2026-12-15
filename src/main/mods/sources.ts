import { imageTypeOf } from '@shared/imageBytes'
import { app } from 'electron'
import { createReadStream } from 'fs'
import { fileURLToPath } from 'url'
import { appError, toAppError } from '@shared/errors'
import { APPROVED_MOD_SOURCE } from '@shared/modSource'
import type { FetchedModSource, ModSourceResult } from '@shared/modInstall'
import {
  parseManifest,
  parseSource,
  unavailableManifest,
  type SourceMod
} from '@vx/modkit/host/shared'
import { redactUrl } from '../services/downloadService'
import { getSettings, patchStoredSettings } from '../services/settingsService'

export const MOD_SOURCE_MAX_BYTES = 2 * 1024 * 1024
export const MOD_SOURCE_TIMEOUT_MS = 30_000
const REPO_RELEASE_LIMIT = 20
const REPO_MANIFEST_CONCURRENCY = 4
const REPO_PAGE_SIZE = 100
const REPO_PAGE_LIMIT = 3

function fail(code: string, message: string): never {
  throw appError(code, message)
}

/** Bound an awaited transport operation even when an injected adapter does not wire aborts. */
async function beforeDeadline<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort!: () => void
  const cancelled = new Promise<never>((_resolve, reject) => {
    abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([cancelled, operation])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

/** Starts stream cleanup while preserving the read's result and deadline. */
function cancelBody(body: { cancel(): Promise<unknown> } | null | undefined): void {
  try {
    void body?.cancel().catch(() => {})
  } catch {
    // Cleanup errors leave the transport result intact.
  }
}

/** Decodes the bytes of a bounded source response. */
function decodeSource(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'))
  } catch {
    return fail('MOD_SOURCE_JSON', 'The mod source is not valid JSON.')
  }
}

/** A canonical source address. Only the development replacement may name a local file. */
export function modSourceAddress(value: string, allowFile = false): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return fail('MOD_SOURCE_ADDRESS', 'The mod source address is not a URL.')
  }
  if (
    url.username ||
    url.password ||
    url.hash ||
    (url.protocol !== 'https:' && !(allowFile && url.protocol === 'file:'))
  ) {
    fail('MOD_SOURCE_ADDRESS', 'Mod sources must use https, without credentials or a fragment.')
  }
  if (url.hostname === 'github.com' && !url.search && /^\/[^/]+\/[^/]+\/?$/.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\/$/, '').toLowerCase()
  }
  return url.href
}

type GitHubAsset = Record<string, unknown>

/** Reads a stable GitHub release's asset records. */
function stableAssets(raw: unknown): GitHubAsset[] | null {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('draft' in raw) ||
    raw.draft !== false ||
    !('prerelease' in raw) ||
    raw.prerelease !== false ||
    !('assets' in raw) ||
    !Array.isArray(raw.assets)
  ) {
    return null
  }
  return raw.assets.filter(
    (asset: unknown): asset is GitHubAsset => !!asset && typeof asset === 'object'
  )
}

/** Finds a manifest asset on releases that also have a versioned zip. */
function manifestAddress(assets: readonly GitHubAsset[]): string | null {
  const manifests = assets.filter((asset) => asset.name === 'vxmod.json')
  const hasZip = assets.some(
    (asset) => typeof asset.name === 'string' && /^.+-\d+\.\d+\.\d+\.zip$/.test(asset.name)
  )
  if (manifests.length !== 1 || !hasZip) return null
  const address = manifests[0].browser_download_url
  if (typeof address !== 'string')
    fail('MOD_SOURCE_FORMAT', 'A GitHub manifest asset has no download address.')
  return address
}

/** Matches a release manifest to its unique downloadable zip. */
function repoRelease(assets: readonly GitHubAsset[], manifest: { id: string; version: string }) {
  const zips = assets.filter((asset) => asset.name === `${manifest.id}-${manifest.version}.zip`)
  if (!zips.length) return null
  if (zips.length !== 1)
    fail('MOD_SOURCE_FORMAT', `${manifest.id}@${manifest.version} has duplicate zip assets.`)
  const zip = zips[0]
  if (
    typeof zip.browser_download_url !== 'string' ||
    !Number.isSafeInteger(zip.size) ||
    (zip.size as number) <= 0
  ) {
    fail('MOD_SOURCE_FORMAT', `${manifest.id}@${manifest.version} has an invalid zip asset.`)
  }
  return {
    version: manifest.version,
    zip: modSourceAddress(zip.browser_download_url),
    size: zip.size as number
  }
}

/** A session reader. Repo answers, including concurrent reads, share one successful fetch. */
export class ModSourceReader {
  private readonly repos = new Map<string, Promise<FetchedModSource>>()
  constructor(
    private readonly options: {
      fetch?: typeof fetch
      packaged?: boolean
      env?: Readonly<Record<string, string | undefined>>
      timeoutMs?: number
    } = {}
  ) {}

  approvedAddress(): string {
    const packaged = this.options.packaged ?? app.isPackaged
    const override = !packaged ? (this.options.env ?? process.env).VU_MOD_SOURCE : undefined
    return modSourceAddress(override ?? APPROVED_MOD_SOURCE, !packaged && override !== undefined)
  }

  async readApproved(): Promise<FetchedModSource> {
    return this.readAddress(this.approvedAddress(), true, true)
  }

  /** Custom sources never gain approval from a block they supplied themselves. */
  async readCustom(address: string): Promise<FetchedModSource> {
    return this.readAddress(modSourceAddress(address), false, false)
  }

  /**
   * Reports the approved list first, followed by each custom source in settings order. A custom
   * address that names the approved list, or one listed earlier, is read once: a second copy of
   * the same listing would offer every mod twice.
   */
  readAll(customAddresses: readonly string[]): Promise<ModSourceResult[]> {
    const seen = new Set<string>()
    const approved = this.readResult(() => {
      const address = this.approvedAddress()
      seen.add(address)
      return address
    }, true)
    const custom = customAddresses.filter((address) => {
      let normalized: string
      try {
        normalized = modSourceAddress(address)
      } catch {
        // An unreadable address keeps its own refusal from readResult.
        return true
      }
      if (seen.has(normalized)) return false
      seen.add(normalized)
      return true
    })
    return Promise.all([
      approved,
      ...custom.map((address) =>
        this.readResult(() => modSourceAddress(address), false)
      )
    ])
  }

  private async readResult(addressOf: () => string, approvedList: boolean): Promise<ModSourceResult> {
    let url: string | undefined
    try {
      const address = addressOf()
      url = redactUrl(address)
      return { ok: true, data: await this.readAddress(address, approvedList, approvedList) }
    } catch (caught) {
      const error = toAppError(caught, 'MOD_SOURCE_FETCH')
      return { ok: false, url, approvedList, error: appError(error.code, error.message) }
    }
  }

  private readAddress(
    address: string,
    approvedList: boolean,
    allowFile: boolean
  ): Promise<FetchedModSource> {
    const url = new URL(address)
    const repo =
      url.hostname === 'github.com' && !url.search
        ? /^\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)\/?$/.exec(url.pathname)
        : null
    if (repo && !approvedList) {
      const key = `https://github.com/${repo[1].toLowerCase()}/${repo[2].toLowerCase()}`
      let answer = this.repos.get(key)
      if (!answer) {
        answer = this.readRepo(key, repo[1], repo[2]).catch((error) => {
          this.repos.delete(key)
          throw error
        })
        this.repos.set(key, answer)
      }
      return answer.then((result) => structuredClone(result))
    }
    return this.readList(address, approvedList, allowFile)
  }

  /** One deadline and byte budget cover the entire source, including repo pages and manifests. */
  private transportReader(limit = MOD_SOURCE_MAX_BYTES): (
    address: string,
    allowFile?: boolean
  ) => Promise<{ bytes: Buffer; response?: Response }> {
    const signal = AbortSignal.timeout(this.options.timeoutMs ?? MOD_SOURCE_TIMEOUT_MS)
    const fetcher = this.options.fetch ?? fetch
    let remaining = limit
    return async (address, allowFile = false) => {
      const chunks: Uint8Array[] = []
      const take = (chunk: Uint8Array): void => {
        remaining -= chunk.byteLength
        if (remaining < 0) fail('MOD_SOURCE_SIZE', limit === MOD_SOURCE_MAX_BYTES ? 'The mod source exceeds the 2 MB limit.' : 'The mod image exceeds the 1 MB limit.')
        chunks.push(chunk)
      }
      let response: Response | undefined
      try {
        let url = new URL(modSourceAddress(address, allowFile))
        if (url.protocol === 'file:') {
          for await (const chunk of createReadStream(fileURLToPath(url), { signal })) take(chunk)
        } else {
          for (let redirects = 0; ; redirects++) {
            response = await beforeDeadline(
              fetcher(url.href, {
                redirect: 'manual',
                signal,
                headers: { Accept: limit === MOD_SOURCE_MAX_BYTES ? 'application/json' : 'image/*', 'User-Agent': 'VenusUniversity-mod-sources' }
              }),
              signal
            )
            if (![301, 302, 303, 307, 308].includes(response.status)) break
            cancelBody(response.body)
            const location = response.headers.get('location')
            if (!location || redirects >= 5) {
              fail(
                'MOD_SOURCE_REDIRECT',
                'The mod source redirected too many times or without an address.'
              )
            }
            url = new URL(modSourceAddress(new URL(location, url).href))
          }
          // A fetch adapter must not conceal an insecure redirect of its own.
          if (response.url) modSourceAddress(response.url)
          if (!response.ok)
            fail('MOD_SOURCE_HTTP', `Could not read the mod source (HTTP ${response.status}).`)
          if (!response.body) fail('MOD_SOURCE_EMPTY', 'The mod source has no response body.')
          const size = Number(response.headers.get('content-length'))
          if (Number.isFinite(size) && size > remaining) {
            cancelBody(response.body)
            fail('MOD_SOURCE_SIZE', limit === MOD_SOURCE_MAX_BYTES ? 'The mod source exceeds the 2 MB limit.' : 'The mod image exceeds the 1 MB limit.')
          }
          const body = response.body.getReader()
          try {
            for (;;) {
              signal.throwIfAborted()
              const { done, value } = await beforeDeadline(body.read(), signal)
              if (done) break
              take(value)
            }
          } finally {
            cancelBody(body)
          }
        }
        signal.throwIfAborted()
      } catch (error) {
        if (
          error &&
          typeof error === 'object' &&
          'code' in error &&
          String(error.code).startsWith('MOD_SOURCE_')
        ) {
          throw error
        }
        fail(
          signal.aborted ? 'MOD_SOURCE_TIMEOUT' : 'MOD_SOURCE_FETCH',
          signal.aborted
            ? 'The mod source took too long to answer.'
            : 'Could not read the mod source.'
        )
      }
      return { bytes: Buffer.concat(chunks), ...(response ? { response } : {}) }
    }
  }

  /** Artwork may only be requested from a listing this process fetched. */
  async readImage(listings: readonly ModSourceResult[], source: unknown, url: unknown): Promise<string> {
    if (typeof url !== 'string' || !listings.some((result) => result.ok && result.data.url === source
        && result.data.source.mods.some((mod) => mod.cover === url || mod.screenshots?.some((shot) => shot.url === url)))) {
      fail('MOD_IMAGE_UNLISTED', 'This image is not listed by the mod source.')
    }
    const { bytes } = await this.transportReader(1024 * 1024)(url)
    const type = imageTypeOf(bytes)
    if (!type) fail('MOD_IMAGE_FORMAT', 'This mod image is not a PNG, JPEG or WebP.')
    return `data:${type};base64,${bytes.toString('base64')}`
  }

  /** Decodes source documents under one transport budget and deadline. */
  private reader(): (
    address: string,
    allowFile?: boolean
  ) => Promise<{ json: unknown; response?: Response }> {
    const read = this.transportReader()
    return async (address, allowFile = false) => {
      const { bytes, response } = await read(address, allowFile)
      return { json: decodeSource(bytes), ...(response ? { response } : {}) }
    }
  }

  private async readList(
    address: string,
    approvedList: boolean,
    allowFile: boolean
  ): Promise<FetchedModSource> {
    const { json } = await this.reader()(address, allowFile)
    const parsed = parseSource(json)
    if (!parsed.ok) fail('MOD_SOURCE_FORMAT', parsed.error)
    const source = approvedList
      ? parsed.source
      : {
          ...parsed.source,
          mods: parsed.source.mods.map((mod) => ({
            ...mod,
            releases: mod.releases.map(({ approved: _approved, ...release }) => release)
          }))
        }
    return { url: address, kind: 'list', approvedList, source }
  }

  private async readRepo(address: string, owner: string, repo: string): Promise<FetchedModSource> {
    const read = this.reader()
    const mods = new Map<string, SourceMod>()
    const entries: { assets: GitHubAsset[]; manifestUrl: string }[] = []
    for (let page = 1; page <= REPO_PAGE_LIMIT && entries.length < REPO_RELEASE_LIMIT; page++) {
      const { json } = await read(
        `https://api.github.com/repos/${owner}/${repo}/releases?per_page=${REPO_PAGE_SIZE}&page=${page}`
      )
      if (!Array.isArray(json))
        fail('MOD_SOURCE_FORMAT', 'The GitHub releases response is not a list.')
      // GitHub returns releases newest first. Skip drafts and releases without both assets.
      for (const raw of json) {
        const assets = stableAssets(raw)
        if (!assets) continue
        const manifestUrl = manifestAddress(assets)
        if (!manifestUrl) continue
        entries.push({ assets, manifestUrl })
        if (entries.length === REPO_RELEASE_LIMIT) break
      }
      if (json.length < REPO_PAGE_SIZE) break
    }
    for (let at = 0; at < entries.length; at += REPO_MANIFEST_CONCURRENCY) {
      const batch = entries.slice(at, at + REPO_MANIFEST_CONCURRENCY)
      const releases = await Promise.all(batch.map(async ({ assets, manifestUrl }) => {
        const { json } = await read(modSourceAddress(manifestUrl))
        const parsed = parseManifest(json)
        const unavailable = parsed.ok ? null : unavailableManifest(json, parsed.error)
        const identity = parsed.ok ? parsed.manifest : unavailable
        if (!identity) fail('MOD_SOURCE_FORMAT', `GitHub release manifest: ${!parsed.ok && parsed.error}`)
        const release = repoRelease(assets, identity)
        return { identity, release, parsed, unavailable }
      }))
      for (const { identity: { id, version }, release, parsed, unavailable } of releases) {
        if (!release) continue
        const mod = mods.get(id) ?? { id, repo: address, releases: [] }
        if (mod.releases.some((one) => one.version === version) ||
            mod.unavailable?.some((one) => one.version === version))
          fail('MOD_SOURCE_FORMAT', `${id}@${version} is listed twice.`)
        if (parsed.ok) {
          mods.set(id, { ...mod, releases: [...mod.releases, { ...release, manifest: parsed.manifest }] })
        } else if (unavailable) {
          mods.set(id, {
            ...mod,
            unavailable: [...(mod.unavailable ?? []), { ...release, reason: unavailable.reason }]
          })
        }
      }
    }
    return {
      url: address,
      kind: 'repo',
      approvedList: false,
      source: { source: 1, name: `${owner}/${repo}`, mods: [...mods.values()] }
    }
  }
}

/** Shared by future IPC callers for the lifetime of the main process. Nothing fetches at boot. */
export const modSourceReader = new ModSourceReader()

/** Fetches the current source settings for callers in main. */
export async function readModSources(): Promise<ModSourceResult[]> {
  const { modSources = [] } = await getSettings()
  if (Array.isArray(modSources)) return modSourceReader.readAll(modSources)
  const results = await modSourceReader.readAll([])
  return [
    ...results,
    {
      ok: false,
      approvedList: false,
      error: appError('MOD_SOURCE_SETTINGS', 'The stored mod sources are not a list of addresses.')
    }
  ]
}

function storedSources(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.every((one) => typeof one === 'string'))
    fail('MOD_SOURCE_SETTINGS', 'The stored mod sources are not a list of addresses.')
  return [...new Set(value.map((one) => modSourceAddress(one)))]
}
export async function modSources(): Promise<string[]> {
  return storedSources((await getSettings()).modSources)
}
/**
 * The address to add, canonical; undefined when there is nothing to add: the approved list, or a
 * source already stored. Refuses an address that is not one.
 */
export async function sourceToAdd(address: unknown): Promise<string | undefined> {
  const source = customAddress(address, true)
  if (!source || storedSources((await getSettings()).modSources).includes(source)) return undefined
  return source
}
export async function addModSource(address: unknown): Promise<void> {
  const source = customAddress(address, true)
  if (!source) return
  await patchStoredSettings((settings) => ({
    ...settings,
    modSources: [...new Set([...storedSources(settings.modSources), source])]
  }))
}
export async function removeModSource(address: unknown): Promise<void> {
  const source = customAddress(address)
  await patchStoredSettings((settings) => ({
    ...settings,
    modSources: storedSources(settings.modSources).filter((one) => one !== source)
  }))
}

function customAddress(address: unknown, adding?: false): string
function customAddress(address: unknown, adding: true): string | undefined
function customAddress(address: unknown, adding = false): string | undefined {
  if (typeof address !== 'string') fail('MOD_SOURCE_ADDRESS', 'Enter an HTTPS source address.')
  const source = modSourceAddress(address)
  if (source === APPROVED_MOD_SOURCE || source === modSourceReader.approvedAddress()) {
    if (adding) return undefined
    fail('MOD_SOURCE_APPROVED', 'The approved mod source is fixed.')
  }
  return source
}
