import { build, transform, type BuildFailure, type BuildOptions, type BuildResult, type Message, type Plugin } from 'esbuild'
import { isBuiltin } from 'module'
import { join, resolve } from 'path'
import { KIT_APIS } from '../shared/hookTable'
import { MOD_ID_RULE } from '../shared/manifest'
import { KIT_VERSION } from '../shared/version'
import { Problem } from './problem'
import { HOST_SPECIFIERS, standInModule, standInName } from './standIn'

/**
 * The esbuild side of `vxmod`. Each of a mod's two halves is bundled twice: once as it ships, with
 * everything the game provides left out, and once to read which of the kit's names it uses, with
 * the kit replaced by a module of marked exports. What tree shaking leaves of the marks is what
 * the mod uses.
 */

export type Half = 'renderer' | 'main'

const KIT_SIDES: readonly string[] = ['shared', 'renderer', 'main']

const FILE_TYPES = [
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg',
  '.mp3', '.ogg', '.wav', '.m4a', '.flac', '.webm', '.mp4',
  '.woff', '.woff2', '.ttf', '.otf', '.wasm'
]

/** `vxmod:<id>`, or the address it stands for. */
function libraryOf(specifier: string): string | null {
  const id = /^vxmod:(?:\/\/([^/]+)\/renderer\.js|([^/]+))$/.exec(specifier)
  const found = id?.[1] ?? id?.[2]
  return found !== undefined && MOD_ID_RULE.test(found) ? found : null
}

/** Why `specifier` may not be imported by this half, or null. `bundled`: by a package, not the mod's own code. */
export function refusedImport(specifier: string, half: Half, libraries: readonly string[], bundled = false): string | null {
  if (specifier === '@vx/modkit' || specifier.startsWith('@vx/modkit/')) {
    const side = specifier.slice('@vx/modkit/'.length)
    if (side === 'shared' || side === half) return null
    if (side === 'main') return '`@vx/modkit/main` is for src/main.ts: the window cannot import it'
    if (side === 'renderer') return '`@vx/modkit/renderer` is for src/renderer.ts: the main process cannot import it'
    return `\`${specifier}\` is not for mods`
  }
  if (specifier.startsWith('vxmod:')) {
    const library = libraryOf(specifier)
    if (library === null) return half === 'renderer' ? `\`${specifier}\` is not a library: write \`vxmod:<id>\`` : `\`${specifier}\` is not \`vxmod:<id>\``
    return libraries.includes(library) ? null : `imports \`${library}\`, which src/mod.ts has in neither \`requires\` nor \`optional\``
  }
  if (half === 'main') return null
  // A package may name one its `browser` field leaves out of a page; esbuild refuses the rest.
  if (!bundled && (specifier === 'electron' || isBuiltin(specifier))) return `\`${specifier}\` is for src/main.ts: the window has no Node and no Electron`
  // A second copy of React breaks every hook, so what the game does not serve is not bundled either.
  if (/^react(-dom)?(\/|$)/.test(specifier) && !HOST_SPECIFIERS.includes(specifier)) {
    return `\`${specifier}\` is not served by the game: it has ${HOST_SPECIFIERS.filter((one) => one.startsWith('react')).map((one) => `\`${one}\``).join(', ')}`
  }
  return null
}

const isCode = (kind: string): boolean => kind !== 'url-token' && kind !== 'import-rule'

/** Refuses, in every bundling, what a half may not import. */
function rules(half: Half, libraries: readonly string[]): Plugin {
  return {
    name: 'vxmod-rules',
    setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, ({ path, kind, importer }) => {
        if (kind === 'entry-point' || !isCode(kind)) return null
        const refused = refusedImport(path, half, libraries, /[\\/]node_modules[\\/]/.test(importer))
        if (refused) return { errors: [{ text: refused }] }
        if (path.startsWith('@vx/modkit/') && (kind === 'dynamic-import' || kind === 'require-call')) {
          return { errors: [{ text: `\`${path}\` must be read with \`import { … } from\`, so the manifest can say what the mod uses` }] }
        }
        return null
      })
    }
  }
}

/** Leaves out what the game provides. */
function provided(half: Half): Plugin {
  return {
    name: 'vxmod-provided',
    setup(plugin) {
      plugin.onResolve({ filter: /^vxmod:/ }, ({ path, kind }) => {
        // An address in a style sheet, such as a file in the mod's own assets.
        if (!isCode(kind)) return { path, external: true }
        const library = libraryOf(path)
        return { path: half === 'renderer' ? `vxmod://${library}/renderer.js` : `vxmod:${library}`, external: true }
      })
      if (half === 'main') {
        plugin.onResolve({ filter: /^(electron|@vx\/modkit\/.*)$/ }, ({ path }) => ({ path, external: true }))
        return
      }
      plugin.onResolve({ filter: /^(react|react-dom|motion|@vx\/modkit)(\/|$)/ }, ({ path, kind, namespace }) => {
        if (!HOST_SPECIFIERS.includes(path)) return null
        // A bundled CommonJS package's `require('react')` has no `require` to call in the window.
        if (kind === 'require-call' && namespace !== 'vxmod-required') return { path, namespace: 'vxmod-required' }
        return { path, external: true }
      })
      plugin.onLoad({ filter: /.*/, namespace: 'vxmod-required' }, ({ path }) => ({
        contents: `import * as host from ${JSON.stringify(path)}\nmodule.exports = host`,
        loader: 'js'
      }))
    }
  }
}

/**
 * The kit and the libraries as marked exports: `mark` is a name nothing in the mod has. Each module
 * also exports the mark itself, which nobody imports: it is left only where the module is used whole.
 */
function marked(mark: string, exportsOf: ReadonlyMap<string, ReadonlySet<string>>): Plugin {
  const module = (prefix: string, names: Iterable<string>): string =>
    `${[...names, mark].map((name, at) => `const $${at} = /* @__PURE__ */ ${mark}(${JSON.stringify(`${prefix}:${name}`)}); export { $${at} as ${JSON.stringify(name)} };`).join('\n')}`
  return {
    name: 'vxmod-marked',
    setup(plugin) {
      plugin.onResolve({ filter: /^@vx\/modkit\// }, ({ path }) => ({ path: path.slice('@vx/modkit/'.length), namespace: 'vxkit', sideEffects: false }))
      plugin.onResolve({ filter: /^vxmod:/ }, ({ path, kind }) => {
        // The names behind a dynamic import cannot be known; the mod is left to look before it uses one.
        if (!isCode(kind) || kind === 'dynamic-import') return { path, external: true }
        return { path: libraryOf(path) ?? path, namespace: 'vxlib', sideEffects: false }
      })
      plugin.onLoad({ filter: /.*/, namespace: 'vxkit' }, ({ path }) => ({
        contents: module(path, KIT_APIS.filter((api) => api.startsWith(`${path}:`)).map((api) => api.slice(path.length + 1))),
        loader: 'js'
      }))
      plugin.onLoad({ filter: /.*/, namespace: 'vxlib' }, ({ path }) => ({ contents: module(path, exportsOf.get(path) ?? []), loader: 'js' }))
    }
  }
}

function settings(root: string, half: Half): InMemory {
  return {
    absWorkingDir: root,
    bundle: true,
    write: false,
    metafile: true,
    logLevel: 'silent',
    logLimit: 0,
    target: 'esnext',
    charset: 'utf8',
    jsx: 'automatic',
    jsxDev: false,
    outdir: join(root, 'dist'),
    ...(half === 'renderer'
      ? {
          format: 'esm',
          platform: 'browser',
          define: { 'process.env.NODE_ENV': '"production"' },
          loader: Object.fromEntries(FILE_TYPES.map((type) => [type, 'file' as const])),
          assetNames: 'assets/[name]-[hash]'
        }
      : {
          format: 'cjs',
          platform: 'node',
          // The loader runs main.js with a `require` and nothing that answers an `import()`.
          supported: { 'dynamic-import': false }
        })
  }
}

function at(message: Message): string {
  return message.location ? `${message.location.file}:${message.location.line}: ` : ''
}

const MISSING = /^No matching export in "vx(kit|lib):([^"]+)" for import "([^"]+)"$/
/** The same of a stand-in, which is the kit to a mod's author. */
const NOT_IN_KIT = /^No matching export in "[^"]*\/kit-(shared|renderer)\.mjs" for import "([^"]+)"$/
const UNDEFINED = /^Import "([^"]+)" will always be undefined because there is no matching export in "vx(kit|lib):([^"]+)"$/

/** A name read off the kit or a library that its module does not export, if that is what `message` says. */
function missingName({ text }: Message): { from: 'kit' | 'lib'; module: string; name: string } | null {
  const missing = MISSING.exec(text)
  if (missing) return { from: missing[1] as 'kit' | 'lib', module: missing[2], name: missing[3] }
  const absent = NOT_IN_KIT.exec(text)
  if (absent) return { from: 'kit', module: absent[1], name: absent[2] }
  const unset = UNDEFINED.exec(text)
  return unset ? { from: unset[2] as 'kit' | 'lib', module: unset[3], name: unset[1] } : null
}

function problemOf(messages: readonly Message[]): Problem {
  return new Problem(
    messages
      .map((message) => {
        const missing = missingName(message)
        return at(message) + (missing ? `\`${missing.name}\` is not in \`@vx/modkit/${missing.module}\` ${KIT_VERSION}` : message.text)
      })
      .join('\n')
  )
}

const isFailure = (error: unknown): error is BuildFailure => Array.isArray((error as BuildFailure | null)?.errors)

type InMemory = BuildOptions & { write: false; metafile: true }

async function run(options: InMemory): Promise<BuildResult<{ write: false; metafile: true }>> {
  try {
    return await build(options)
  } catch (error) {
    throw isFailure(error) ? problemOf(error.errors) : error
  }
}

export interface Bundled {
  /** The files by their name in the release. */
  readonly files: ReadonlyMap<string, Uint8Array>
  readonly warnings: readonly string[]
}

/** Output paths as the release names them. */
function named(root: string, outputs: readonly { path: string; contents: Uint8Array }[]): Map<string, Uint8Array> {
  const folder = join(root, 'dist')
  return new Map(outputs.map(({ path, contents }) => [path.slice(folder.length + 1).replace(/\\/g, '/'), contents]))
}

/** One half as it ships. `style` is the mod's own style sheet, which joins what the window's code imports. */
export async function bundleHalf(
  root: string,
  entry: string | null,
  half: Half,
  id: string,
  libraries: readonly string[],
  style: string | null = null
): Promise<Bundled> {
  const result = await run({
    ...settings(root, half),
    entryPoints: { ...(entry && { [half]: entry }), ...(style && { style }) },
    publicPath: `vxmod://${id}`,
    plugins: [rules(half, libraries), provided(half)]
  })
  const files = named(root, result.outputFiles)
  // Two sheets: what the code imports first, so the mod's own can settle the rest.
  const imported = files.get('renderer.css')
  if (imported) {
    const inputs = Object.keys(result.metafile.outputs['dist/renderer.css']?.inputs ?? {})
    const again = style !== null && inputs.some((input) => resolve(root, input) === resolve(style))
    const own = again ? undefined : files.get('style.css')
    files.delete('renderer.css')
    files.set('style.css', own ? Buffer.concat([imported, Buffer.from('\n'), own]) : imported)
  }
  return { files, warnings: result.warnings.map((warning) => at(warning) + warning.text) }
}

export interface Used {
  /** `side:name` for the kit's, `<library>:<name>` for a library's, sorted. */
  readonly names: readonly string[]
  /** What the half exports. */
  readonly exports: readonly string[]
  /** Whether its file is CommonJS, whose exports have no names to read. */
  readonly commonJs: boolean
}

/** The names one half uses of the kit and of its libraries, and what it exports. */
export async function usedBy(root: string, entry: string, half: Half, libraries: readonly string[]): Promise<Used> {
  const mark = `__vxmod_${Math.random().toString(36).slice(2)}`
  const exportsOf = new Map<string, Set<string>>()
  // A library's own names are learned from what esbuild says is missing, then given to it.
  for (;;) {
    let warnings: readonly Message[]
    let result: BuildResult<{ write: false; metafile: true }> | null = null
    let errors: readonly Message[] = []
    try {
      result = await build({
        ...settings(root, half),
        entryPoints: { [half]: entry },
        plugins: [rules(half, libraries), marked(mark, exportsOf), provided(half)]
      })
      warnings = result.warnings
    } catch (error) {
      if (!isFailure(error)) throw error
      errors = error.errors
      warnings = error.warnings
    }
    let learned = false
    const rest: Message[] = []
    for (const message of [...errors, ...warnings]) {
      const missing = missingName(message)
      if (missing?.from === 'lib') {
        const names = exportsOf.get(missing.module) ?? new Set()
        learned ||= !names.has(missing.name)
        exportsOf.set(missing.module, names.add(missing.name))
      } else if (missing || errors.includes(message)) rest.push(message)
    }
    if (rest.length > 0) throw problemOf(rest)
    if (learned) continue
    if (!result) throw problemOf(errors)
    const code = result.outputFiles.find((file) => file.path.endsWith('.js'))?.text ?? ''
    const names = [...code.matchAll(new RegExp(`${mark}\\("([^"]+)"\\)`, 'g'))].map((match) => match[1])
    const whole = names.find((name) => name.endsWith(`:${mark}`))?.slice(0, -mark.length - 1)
    if (whole !== undefined) {
      const module = KIT_SIDES.includes(whole) ? `@vx/modkit/${whole}` : `vxmod:${whole}`
      throw new Problem(`\`${module}\` is passed on whole: import the names the mod uses, so the manifest can list them`)
    }
    const output = outputOf(result)
    const commonJs = result.metafile.inputs[output?.entryPoint ?? '']?.format === 'cjs'
    const exports = half === 'renderer' ? output?.exports : commonJs ? [] : await mainExports(root, entry, libraries)
    return { names: [...new Set(names)].sort(), exports: exports ?? [], commonJs }
  }
}

const outputOf = (result: BuildResult<{ metafile: true }>): BuildResult<{ metafile: true }>['metafile']['outputs'][string] | undefined =>
  Object.entries(result.metafile.outputs).find(([path]) => path.endsWith('.js'))?.[1]

/**
 * What the main half exports. The metafile lists none for CommonJS, so the mod's own files are
 * bundled as a module for it, without their packages: an old one may not be allowed in a module.
 */
async function mainExports(root: string, entry: string, libraries: readonly string[]): Promise<readonly string[]> {
  const result = await run({
    ...settings(root, 'main'),
    format: 'esm',
    packages: 'external',
    entryPoints: { main: entry },
    plugins: [rules('main', libraries), provided('main')]
  })
  return outputOf(result)?.exports ?? []
}

/**
 * What a built `main.js` requires of the kit and of its libraries, and the names it reads off them,
 * without running it. esbuild tells its code from its text and one scope's names from another's: each
 * `require`, then each variable holding one, gets a name nothing else has, and what follows it is read.
 */
export async function usedByBuiltMain(code: string, libraries: readonly string[]): Promise<{ names: readonly string[]; problems: readonly string[] }> {
  const mark = `__vxmod_${Math.random().toString(36).slice(2)}`
  const rename = async (source: string, define: Record<string, string>, minifySyntax: boolean): Promise<string> => {
    try {
      return (await transform(source, { define, minifySyntax, legalComments: 'none', charset: 'utf8', logLevel: 'silent' })).code
    } catch (error) {
      throw isFailure(error) ? new Problem(error.errors.map((message) => `main.js cannot be read: ${message.text}`).join('\n')) : error
    }
  }
  const problems = new Set<string>()
  const unread = (specifier: string): unknown => problems.add(`main.js requires \`${specifier}\` in a way that cannot be read: build it with \`vxmod\``)

  let text = await rename(code, { require: mark }, false)
  const required = `${mark}\\("((?:@vx/modkit|vxmod:)[^"]*)"\\)`
  const refused = new Set<string>()
  for (const [, specifier] of text.matchAll(new RegExp(required, 'g'))) {
    const why = refusedImport(specifier, 'main', libraries)
    if (!why) continue
    refused.add(specifier)
    problems.add(`main.js: ${why}`)
  }

  const held: { name: string; specifier: string; declared: boolean }[] = []
  text = text.replace(
    new RegExp(`((?:var|let|const) |, )?(?<![\\w$.])([\\w$]+) = (?:__toESM\\d*\\(${required}(?:, 1)?\\)|${required})`, 'g'),
    (_all, before: string | undefined, name: string, wrapped?: string, plain?: string) => {
      held.push({ name, specifier: wrapped ?? plain ?? '', declared: before !== undefined })
      return `${before ?? ''}${mark}_held${held.length} = 0`
    }
  )
  // The names behind an `import()` of a library cannot be known; the mod is left to look before it uses one.
  for (const [, specifier] of text.matchAll(new RegExp(required, 'g'))) {
    if (!specifier.startsWith('vxmod:') && !refused.has(specifier)) unread(specifier)
  }

  const define: Record<string, string> = {}
  held.forEach(({ name, specifier, declared }, at) => {
    const whole = new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$&')}(?![\\w$])`, 'g')
    // esbuild declares a variable apart from its value in a list of nothing but names.
    let listed = false
    text = text.replace(/^\s*(?:var|let) [\w$]+(?:, [\w$]+)*;$/gm, (list) =>
      list.replace(whole, () => {
        listed = true
        return `${mark}_listed${at}`
      })
    )
    if (!declared && !listed) unread(specifier)
    text = text.replace(whole, `${mark}_free${at}`)
    define[`${mark}_free${at}`] = `${mark}_use${at}`
  })

  const names = new Set<string>()
  const uses = new RegExp(`${mark}_use(\\d+)(?![\\w$])(?:\\??\\.([\\w$]+))?`, 'g')
  for (const [, at, property] of (await rename(text, define, true)).matchAll(uses)) {
    const { specifier } = held[Number(at)]
    if (refused.has(specifier)) continue
    if (property === undefined || property === 'default') problems.add(`main.js passes \`${specifier}\` on whole, so what it uses cannot be read`)
    else names.add(`${libraryOf(specifier) ?? specifier.slice('@vx/modkit/'.length)}:${property}`)
  }
  return { names: [...names].sort(), problems: [...problems] }
}

/** Bundles one file to be run by `collect.mjs`, the kit, React and the libraries all stood in for. */
export async function bundleToRun(
  root: string,
  entry: string,
  standIns: string,
  libraries: ReadonlyMap<string, readonly string[]>
): Promise<string> {
  const standIn: Plugin = {
    name: 'vxmod-stand-in',
    setup(plugin) {
      plugin.onResolve({ filter: /^(react|react-dom|motion|@vx\/modkit)(\/|$)/ }, ({ path }) =>
        HOST_SPECIFIERS.includes(path) ? { path: join(standIns, `${standInName(path)}.mjs`) } : null
      )
      plugin.onResolve({ filter: /^vxmod:/ }, ({ path, kind }) =>
        isCode(kind) ? { path: libraryOf(path) ?? path, namespace: 'vxlib' } : { path, external: true }
      )
      plugin.onLoad({ filter: /.*/, namespace: 'vxlib' }, ({ path }) => ({
        contents: standInModule(libraries.get(path) ?? [], './anything.mjs'),
        resolveDir: standIns,
        loader: 'js'
      }))
    }
  }
  const result = await run({
    ...settings(root, 'renderer'),
    platform: 'neutral',
    mainFields: ['browser', 'module', 'main'],
    conditions: ['browser', 'import'],
    entryPoints: { run: entry },
    plugins: [rules('renderer', [...libraries.keys()]), standIn]
  })
  return result.outputFiles.find((file) => file.path.endsWith('run.js'))?.text ?? ''
}
