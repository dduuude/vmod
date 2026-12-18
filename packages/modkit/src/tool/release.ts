import { fork } from 'child_process'
import { createHash } from 'crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, join } from 'path'
import { zipSync, type Zippable } from 'fflate'
import { checkCompat, hookNamesOf } from '../shared/compat'
import { hookNameKind, parseManifest, type Manifest } from '../shared/manifest'
import { HOOKS } from '../shared/hookTable'
import { KIT_VERSION } from '../shared/version'
import { readRelease } from '../bridge/tool'
import { bundleHalf, bundleToRun, usedBy, usedByBuiltMain } from './bundle'
import { Problem } from './problem'
import { readProject, type Project } from './project'

/** A mod's release: every file by its name in the zip. */
export type Files = ReadonlyMap<string, Uint8Array>

export interface Release {
  readonly manifest: Manifest
  readonly files: Files
  readonly warnings: readonly string[]
}

/** How long a mod's own code may take to be imported. */
const RUN_MS = 30_000

interface Collected {
  readonly value: string | null
  readonly registered: readonly { readonly modId: string; readonly hooks: object }[]
}

/** Runs bundled code in a process of its own, and answers its default export and what it registered. */
function collect(code: string, standIns: string, what: string): Promise<Collected> {
  const folder = mkdtempSync(join(tmpdir(), 'vxmod-'))
  const file = join(folder, 'run.mjs')
  writeFileSync(file, code)
  return new Promise<Collected>((resolve, reject) => {
    const child = fork(join(standIns, 'collect.mjs'), [file], { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Problem(`${what} did not finish loading in ${RUN_MS / 1000} seconds`))
    }, RUN_MS)
    child.once('message', (answer: ({ ok: true } & Collected) | { ok: false; name: string; message: string }) => {
      if (answer.ok) resolve(answer)
      else reject(new Problem(`${what} could not be loaded outside the game: ${answer.message}${advice(answer.message)}`))
    })
    child.once('error', reject)
    child.once('exit', () => {
      clearTimeout(timer)
      reject(new Problem(`${what} ended the process while it was loading`))
    })
  }).finally(() => rmSync(folder, { recursive: true, force: true }))
}

/** What to do about a mod's top level reaching for what is not there. */
function advice(message: string): string {
  if (/import\.meta\.glob|glob is not a function/.test(message)) return '\n`import.meta.glob` is Vite\'s: import each file by name'
  const name = /^(\w+) is not defined$/.exec(message)?.[1]
  return name ? `\nuse \`${name}\` inside a hook or a component, not as the file is imported` : ''
}

/** The release's files under `assets/`, beside what the bundling put there. */
function assetsOf(folder: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>()
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue
    const path = join(entry.parentPath, entry.name)
    files.set(`assets${path.slice(folder.length).replace(/\\/g, '/')}`, readFileSync(path))
  }
  return files
}

const FIXED = ['manifest', 'author', 'version', 'source', 'kit', 'hooks', 'main'] as const

/** What `src/mod.ts` says, before the manifest's own rules read it. */
async function readSpec(project: Project, standIns: string): Promise<Record<string, unknown>> {
  const code = await bundleToRun(project.root, project.mod, standIns, new Map())
  const { value } = await collect(code, standIns, 'src/mod.ts')
  const spec: unknown = value === null ? null : JSON.parse(value)
  if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) throw new Problem('src/mod.ts has no default export saying what the mod is')
  const fixed = FIXED.find((key) => Object.hasOwn(spec, key))
  if (fixed) {
    const from = fixed === 'author' || fixed === 'version' ? `package.json's "${fixed}"` : fixed === 'source' ? 'package.json\'s "repository"' : 'the build'
    throw new Problem(`src/mod.ts gives "${fixed}", which comes from ${from}`)
  }
  return spec as Record<string, unknown>
}

/** The manifest, or the reason the game would refuse it. */
function manifestOf(json: Record<string, unknown>): Manifest {
  const parsed = parseManifest(json)
  if (!parsed.ok) throw new Problem(`the manifest would be refused: ${parsed.error}`)
  return parsed.manifest
}

const RANK = { hook: 0, api: 1, export: 2 }

function inOrder(names: Iterable<string>): string[] {
  const rank = (name: string): number => RANK[hookNameKind(name).kind]
  return [...new Set(names)].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))
}

const ofGame = (hooks: readonly string[]): string[] => hooks.filter((hook) => hookNameKind(hook).kind !== 'export')

/** Builds the mod in `root`. `standIns` is the folder the kit's build keeps them in. */
export async function buildRelease(root: string, standIns: string): Promise<Release> {
  const project = readProject(root)
  const spec = await readSpec(project, standIns)
  const base = {
    manifest: 1,
    ...spec,
    author: project.author,
    version: project.version,
    source: project.source,
    kit: KIT_VERSION,
    main: project.main !== null
  }
  // Read once for its id and what it requires, which the bundling goes by.
  const { id, requires, optional, library, exports = [] } = manifestOf({ ...base, hooks: [] })
  const libraries = [...Object.keys(requires ?? {}), ...Object.keys(optional ?? {})]

  const hooks = new Set<string>()
  const exported = new Set<string>()
  const files = new Map<string, Uint8Array>()
  const warnings: string[] = []

  if (project.renderer || project.style) {
    const built = await bundleHalf(root, project.renderer, 'renderer', id, libraries, project.style)
    for (const [name, bytes] of built.files) files.set(name, bytes)
    warnings.push(...built.warnings)
  }
  if (project.renderer) {
    const used = await usedBy(root, project.renderer, 'renderer', libraries)
    const ofLibraries = new Map(libraries.map((one) => [one, used.names.filter((name) => name.startsWith(`${one}:`)).map((name) => name.slice(one.length + 1))]))
    const { registered } = await collect(await bundleToRun(root, project.renderer, standIns, ofLibraries), standIns, 'src/renderer')
    const foreign = registered.find((entry) => entry.modId !== id)
    if (foreign) throw new Problem(`src/renderer registers hooks as \`${foreign.modId}\`, and the mod is \`${id}\``)
    for (const name of [...used.names, ...registered.flatMap((entry) => hookNamesOf(entry.hooks))]) hooks.add(name)
    for (const name of used.exports) exported.add(name)
  }
  if (project.main) {
    const built = await bundleHalf(root, project.main, 'main', id, libraries)
    for (const [name, bytes] of built.files) files.set(name, bytes)
    warnings.push(...built.warnings)
    const used = await usedBy(root, project.main, 'main', libraries)
    const write = '`export const invoke` and `export const protocols`'
    if (used.commonJs) throw new Problem(`${basename(project.main)} uses \`exports\` or \`module.exports\`: write ${write}`)
    if (used.exports.includes('default')) throw new Problem(`src/main has a default export: the game reads ${write}`)
    for (const name of used.names) hooks.add(name)
    for (const name of used.exports) {
      exported.add(name)
      if (HOOKS.some((hook) => hook.side === 'main' && hook.name === name)) hooks.add(name)
    }
  }

  const absent = library ? exports.find((name) => !exported.has(name)) : undefined
  if (absent !== undefined) throw new Problem(`src/mod.ts says the library exports \`${absent}\`, and neither half does`)

  if (project.assets) {
    for (const [name, bytes] of assetsOf(project.assets)) files.set(name, bytes)
  }
  const manifest = manifestOf({ ...base, hooks: inOrder(hooks) })
  const compat = checkCompat(ofGame(manifest.hooks))
  if (compat.status !== 'loads') throw new Problem(compat.message)
  for (const hook of compat.deprecated) warnings.push(`\`${hook.name}\` is going in core ${hook.goesIn}: use \`${hook.replacedBy}\``)
  files.set('vxmod.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'))
  return { manifest, files, warnings }
}

/** The release's zip: the same files give the same bytes, so a reviewer's own build can be compared with it. */
export function zipRelease(files: Files): Uint8Array {
  const entries: Zippable = {}
  for (const name of [...files.keys()].sort()) entries[name] = [files.get(name)!, { level: 9, mtime: new Date(1980, 0, 1) }]
  return zipSync(entries)
}

export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** Everything the game would hold against a release, without running any of it. Empty where it would load. */
export async function checkRelease(files: Files): Promise<{ manifest: Manifest | null; problems: string[] }> {
  let unpacked: ReturnType<typeof readRelease>
  try {
    unpacked = readRelease(zipRelease(files))
  } catch (error) {
    return { manifest: null, problems: [(error as Error).message] }
  }
  const text = unpacked['vxmod.json']
  if (!text) return { manifest: null, problems: ['has no vxmod.json'] }
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(text))
  } catch (error) {
    return { manifest: null, problems: [`vxmod.json cannot be read: ${(error as Error).message}`] }
  }
  const parsed = parseManifest(json)
  if (!parsed.ok) return { manifest: null, problems: [parsed.error] }
  const { manifest } = parsed
  const problems: string[] = []
  const hasMain = files.has('main.js')
  if (manifest.main !== hasMain) problems.push(hasMain ? 'has a main.js but its manifest says main: false' : 'says main: true but has no main.js')
  if (!hasMain && !files.has('renderer.js')) problems.push('has neither a renderer.js nor a main.js')
  const compat = checkCompat(ofGame(manifest.hooks))
  if (compat.status !== 'loads') problems.push(compat.message)
  const renderer = files.get('renderer.js')
  if (renderer) problems.push(...(await undeclared(renderer, manifest)))
  const main = files.get('main.js')
  if (main) problems.push(...(await undeclaredByMain(main, manifest)))
  return { manifest, problems }
}

const librariesOf = (manifest: Manifest): string[] => [...Object.keys(manifest.requires ?? {}), ...Object.keys(manifest.optional ?? {})]

const unlisted = (file: string, names: readonly string[], manifest: Manifest): string[] =>
  names.filter((name) => !manifest.hooks.includes(name)).map((name) => `${file} uses \`${name}\`, which its manifest does not list`)

/** What a built `main.js` reads that its manifest does not say: the game refuses the mod as it runs. */
async function undeclaredByMain(main: Uint8Array, manifest: Manifest): Promise<string[]> {
  try {
    const { names, problems } = await usedByBuiltMain(Buffer.from(main).toString('utf8'), librariesOf(manifest))
    return [...problems, ...unlisted('main.js', names, manifest)]
  } catch (error) {
    if (error instanceof Problem) return error.message.split('\n')
    throw error
  }
}

/** What a built `renderer.js` imports that its manifest does not say. */
async function undeclared(renderer: Uint8Array, manifest: Manifest): Promise<string[]> {
  const folder = mkdtempSync(join(tmpdir(), 'vxmod-'))
  try {
    const file = join(folder, 'renderer.js')
    writeFileSync(file, renderer)
    const used = await usedBy(folder, file, 'renderer', librariesOf(manifest))
    return [
      ...unlisted('renderer.js', used.names, manifest),
      ...(manifest.library ? (manifest.exports ?? []) : [])
        .filter((name) => !used.exports.includes(name) && !manifest.main)
        .map((name) => `its manifest lists the export \`${name}\`, which renderer.js does not have`)
    ]
  } catch (error) {
    if (error instanceof Problem) return error.message.split('\n')
    throw error
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
