import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, watch, writeFileSync, type FSWatcher } from 'fs'
import { dirname, join, resolve } from 'path'
import { fileURLToPath } from 'url'
import { readRelease } from '../bridge/tool'
import { Problem } from './problem'
import { buildRelease, checkRelease, sha256, zipRelease, type Files, type Release } from './release'

/** Where the command's words go, so a test can read them. */
export interface Output {
  readonly log: (line: string) => void
  readonly error: (line: string) => void
}

const HELP = `vxmod build            build the mod in this folder into dist/
vxmod build --watch    build it again whenever a file changes
vxmod pack             build it and write release/<id>-<version>.zip and release/vxmod.json
vxmod check <path>     check a release, as a zip or a folder, without running it`

/** Every file under `folder`, by its path with forward slashes. */
function readFolder(folder: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>()
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    files.set(path.slice(folder.length + 1).replace(/\\/g, '/'), readFileSync(path))
  }
  return files
}

/**
 * Makes `folder` hold exactly `files`. Only what differs is written, the manifest last, so the
 * game watching it as a developer folder reloads once for a change and not at all for none.
 */
export function writeFolder(folder: string, files: Files): void {
  const there = existsSync(folder) ? readFolder(folder) : new Map<string, Uint8Array>()
  if (there.size > 0 && !there.has('vxmod.json')) {
    throw new Problem(`${folder} holds files vxmod did not write: move them, or empty it`)
  }
  for (const name of there.keys()) {
    if (files.has(name)) continue
    rmSync(join(folder, name))
    for (let up = dirname(join(folder, name)); up !== folder && readdirSync(up).length === 0; up = dirname(up)) rmdirSync(up)
  }
  const names = [...files.keys()].sort((a, b) => Number(a === 'vxmod.json') - Number(b === 'vxmod.json'))
  for (const name of names) {
    const bytes = files.get(name)!
    const old = there.get(name)
    if (old && Buffer.compare(old, bytes) === 0) continue
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), bytes)
  }
}

const size = (bytes: number): string => (bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

function report({ manifest, files, warnings }: Release, out: Output): void {
  for (const warning of warnings) out.error(`warning: ${warning}`)
  const total = [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0)
  out.log(`${manifest.name} ${manifest.version}: ${files.size} files, ${size(total)}`)
  out.log(manifest.hooks.length > 0 ? `uses ${manifest.hooks.join(', ')}` : 'uses no hook')
}

/** Builds, and holds the result to what the game would say of it. */
async function checkedBuild(root: string, standIns: string): Promise<Release> {
  const release = await buildRelease(root, standIns)
  const { problems } = await checkRelease(release.files)
  if (problems.length > 0) throw new Problem(problems.join('\n'))
  return release
}

async function buildOnce(root: string, standIns: string, out: Output): Promise<void> {
  const release = await checkedBuild(root, standIns)
  writeFolder(join(root, 'dist'), release.files)
  report(release, out)
}

async function pack(root: string, standIns: string, out: Output): Promise<void> {
  const release = await checkedBuild(root, standIns)
  const { id, version } = release.manifest
  const zip = zipRelease(release.files)
  const folder = join(root, 'release')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${id}-${version}.zip`), zip)
  writeFileSync(join(folder, 'vxmod.json'), release.files.get('vxmod.json')!)
  report(release, out)
  out.log(`release/${id}-${version}.zip\nsize   ${zip.length}\nsha256 ${sha256(zip)}`)
}

async function check(path: string, out: Output): Promise<boolean> {
  if (!existsSync(path)) throw new Problem(`there is no ${path}`)
  let files: Files
  if (statSync(path).isDirectory()) files = readFolder(path)
  else {
    try {
      files = new Map(Object.entries(readRelease(readFileSync(path))))
    } catch (error) {
      throw new Problem(`the zip would be refused: ${(error as Error).message}`)
    }
  }
  const { manifest, problems } = await checkRelease(files)
  for (const problem of problems) out.error(problem)
  if (problems.length === 0) out.log(`${manifest!.name} ${manifest!.version} would load on this kit`)
  return problems.length === 0
}

/** Calls back once the mod's own files have been still for a moment. Stops when `signal` says so. */
function onChange(root: string, signal: AbortSignal | undefined, changed: () => void): Promise<void> {
  return new Promise((done) => {
    let timer: NodeJS.Timeout | undefined
    const soon = (): void => {
      clearTimeout(timer)
      timer = setTimeout(changed, 100)
    }
    const folders = new Map<string, FSWatcher>()
    /** Watches src/ and assets/ as far as they are there. One that is taken away stops its watcher. */
    const follow = (): void => {
      for (const folder of ['src', 'assets']) {
        const there = existsSync(join(root, folder))
        if (there === folders.has(folder)) continue
        if (there) {
          const watcher = watch(join(root, folder), { recursive: true }, soon)
          watcher.on('error', () => {
            watcher.close()
            folders.delete(folder)
            soon()
          })
          folders.set(folder, watcher)
        } else {
          folders.get(folder)?.close()
          folders.delete(folder)
        }
      }
    }
    // The mod's own folder for package.json, and for the two coming and going.
    const own = watch(root, (_event, name) => {
      if (name !== 'package.json' && name !== 'src' && name !== 'assets') return
      follow()
      soon()
    })
    follow()
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      for (const watcher of [own, ...folders.values()]) watcher.close()
      done()
    }, { once: true })
  })
}

async function watchAndBuild(root: string, standIns: string, out: Output, signal?: AbortSignal): Promise<void> {
  let building = false
  let again = false
  const build = async (): Promise<void> => {
    if (building) {
      again = true
      return
    }
    building = true
    do {
      again = false
      await buildOnce(root, standIns, out).catch((error: unknown) => out.error(told(error)))
    } while (again)
    building = false
  }
  const watching = onChange(root, signal, () => void build())
  await build()
  if (!signal?.aborted) out.log('watching for changes')
  await watching
}

const told = (error: unknown): string => (error instanceof Problem ? error.message : String((error as Error)?.stack ?? error))

export interface RunOptions {
  readonly out?: Output
  /** The folder the kit's build keeps the stand-ins in. */
  readonly standIns?: string
  /** Ends `--watch`. */
  readonly signal?: AbortSignal
}

/** Runs the command in `cwd` and answers its exit code. */
export async function main(args: readonly string[], cwd: string, options: RunOptions = {}): Promise<number> {
  const { out = console, signal } = options
  const standIns = options.standIns ?? fileURLToPath(new URL('./stand-in', import.meta.url))
  const [command, ...rest] = args
  try {
    if (command === 'build' && rest.length === 0) await buildOnce(cwd, standIns, out)
    else if (command === 'build' && rest.length === 1 && rest[0] === '--watch') await watchAndBuild(cwd, standIns, out, signal)
    else if (command === 'pack' && rest.length === 0) await pack(cwd, standIns, out)
    else if (command === 'check' && rest.length === 1) return (await check(resolve(cwd, rest[0]), out)) ? 0 : 1
    else {
      const asked = command === undefined || command === 'help' || command === '--help' || command === '-h'
      ;(asked ? out.log : out.error)(HELP)
      return asked ? 0 : 2
    }
    return 0
  } catch (error) {
    out.error(told(error))
    return 1
  }
}
