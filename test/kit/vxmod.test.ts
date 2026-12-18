import { spawnSync } from 'child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import { pathToFileURL } from 'url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadMods } from '../../src/main/mods/loader'
import { unpackRelease } from '../../src/main/mods/unpack'
import { refusedImport, usedByBuiltMain } from '../../packages/modkit/src/tool/bundle'
import { main } from '../../packages/modkit/src/tool/cli'
import { repositoryAddress } from '../../packages/modkit/src/tool/project'
import { HOST_SPECIFIERS } from '../../packages/modkit/src/tool/standIn'
import { KIT_VERSION } from '@vx/modkit/shared'

/**
 * `vxmod`, from a mod's source to a release the game's own loader takes. The kit is built once into
 * a temporary folder: the stand-ins it writes are what a mod's code is read against.
 */

const PACKAGE = resolve(__dirname, '../../packages/modkit')
const FIXTURES = resolve(__dirname, '../fixtures/vxmod')
let kit: string
let standIns: string
let root: string
let said: string[]
let wrong: string[]

beforeAll(async () => {
  // Inside the package, so the built command finds esbuild and fflate where the installed one would.
  mkdirSync(join(PACKAGE, 'temp'), { recursive: true })
  kit = mkdtempSync(join(PACKAGE, 'temp/vxmod-'))
  cpSync(join(PACKAGE, 'bin'), join(kit, 'bin'), { recursive: true })
  const script = pathToFileURL(join(PACKAGE, 'scripts/build.mjs')).href
  const { buildKit } = (await import(/* @vite-ignore */ script)) as { buildKit: (out: string) => Promise<void> }
  await buildKit(join(kit, 'dist'))
  standIns = join(kit, 'dist/stand-in')
}, 60_000)

afterAll(() => rmSync(kit, { recursive: true, force: true }))

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vxmod-test-'))
  said = []
  wrong = []
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

const run = (args: string[], cwd: string, signal?: AbortSignal): Promise<number> =>
  main(args, cwd, { standIns, signal, out: { log: (line) => said.push(line), error: (line) => wrong.push(line) } })

/** A fixture mod, copied where it may be built. */
function fixture(id: string): string {
  cpSync(join(FIXTURES, id), join(root, id), { recursive: true })
  return join(root, id)
}

/** A small mod of the test's own: `files` beside a package.json and a src/mod.ts that work. */
function mod(files: Record<string, string>, spec = ''): string {
  const folder = join(root, 'small')
  const all = {
    'package.json': JSON.stringify({ version: '1.0.0', author: 'Someone', repository: 'example/small' }),
    'src/mod.ts': `export default { id: 'small', name: 'Small', blurb: 'Small.', scope: 'anytime', defaultOn: true, ${spec} }`,
    ...files
  }
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  return folder
}

const manifestIn = (folder: string): Record<string, unknown> => JSON.parse(readFileSync(join(folder, 'vxmod.json'), 'utf8'))
const text = (folder: string, name: string): string => readFileSync(join(folder, name), 'utf8')

/** The table the game's loader makes of some releases, each in a developer folder. */
const load = (...devFolders: string[]): ReturnType<typeof loadMods> =>
  loadMods({
    modsDir: join(root, 'mods'), devFolders, allowUnreviewedMain: true, builtIn: [], builtInMain: {}, coreVersion: '0.1.0',
    gameVersion: '0.9.2', safeStart: null, log: () => {}, warn: () => {}
  })

describe('vxmod build', () => {
  it('builds both halves and writes the manifest from the code', async () => {
    const folder = fixture('hello')
    expect(await run(['build'], folder), wrong.join('\n')).toBe(0)
    const dist = join(folder, 'dist')
    expect(manifestIn(dist)).toEqual({
      manifest: 1, id: 'hello', name: 'Hello', author: 'Someone', version: '1.2.0',
      blurb: 'Says hello in App settings.', source: 'https://github.com/example/hello', kit: KIT_VERSION,
      hooks: [
        'invoke', 'prompts.dm', 'protocols', 'settingsSection',
        'main:modIsOn', 'renderer:modState', 'renderer:registerHooks', 'renderer:useModOn',
        'shared:PRONOUNS', 'shared:sharedModOn'
      ],
      game: '>=0.9.0 <0.10.0', main: true, scope: 'anytime', defaultOn: false,
      options: [expect.objectContaining({ default: true, label: expect.any(String) })]
    })
    const renderer = text(dist, 'renderer.js')
    const left = [...renderer.matchAll(/^import .*? from "([^"]+)";$/gm)].map((match) => match[1])
    expect([...new Set(left)].sort()).toEqual(['@vx/modkit/renderer', '@vx/modkit/shared', 'motion/react', 'react', 'react/jsx-runtime'])
    expect(text(dist, 'main.js')).toContain('require("@vx/modkit/main")')
    expect(text(dist, 'assets/sounds/note.txt')).toContain('copied as it is')
    // Nothing in a release says where it was built.
    for (const name of ['renderer.js', 'main.js', 'style.css', 'vxmod.json']) expect(text(dist, name)).not.toContain(tmpdir())
  })

  it('serves an imported file from the mod, in code and in style', async () => {
    const folder = fixture('hello')
    await run(['build'], folder)
    const dist = join(folder, 'dist')
    const address = /"vxmod:\/\/hello\/(assets\/badge-\w+\.png)"/.exec(text(dist, 'renderer.js'))?.[1]
    expect(address && existsSync(join(dist, address))).toBe(true)
    const style = text(dist, 'style.css')
    expect(style).toContain(`vxmod://hello/${address}`)
    expect(style).toContain('vxmod://hello/assets/dot.png')
    expect(style.indexOf('background')).toBeLessThan(style.indexOf('border-image'))
    expect(existsSync(join(dist, 'renderer.css'))).toBe(false)
  })

  it('puts a style sheet in once where the code imports the mod\'s own', async () => {
    const folder = mod({ 'src/renderer.ts': `import './style.css'`, 'src/style.css': '.only-once { color: red }' })
    expect(await run(['build'], folder), wrong.join('\n')).toBe(0)
    expect(text(join(folder, 'dist'), 'style.css').match(/only-once/g)).toHaveLength(1)
  })

  it('makes a release the loader loads, main half and library included', async () => {
    const folders = ['hello', 'greet-lib', 'uses-greet'].map(fixture)
    for (const folder of folders) expect(await run(['build'], folder), wrong.join('\n')).toBe(0)
    const dist = (at: number): string => join(folders[at], 'dist')
    expect(manifestIn(dist(1))).toMatchObject({ library: true, exports: ['greet', 'GREETINGS'], hooks: [] })
    expect(manifestIn(dist(2)).hooks).toEqual(['prompts.dm', 'renderer:registerHooks', 'greet-lib:GREETINGS', 'greet-lib:greet'])
    expect(text(dist(2), 'renderer.js')).toContain('from "vxmod://greet-lib/renderer.js"')

    const result = load(dist(0), dist(1), dist(2))
    expect(result.table.mods.map(({ id, status, message }) => [id, status, message])).toEqual([
      ['hello', 'loaded', null], ['greet-lib', 'loaded', null], ['uses-greet', 'loaded', null]
    ])
    expect(result.routes.get('hello')?.get('on')?.(new Request('vxmod://hello/@/on'))).toBe('false')
    expect([...(result.invokes.get('hello')?.keys() ?? [])]).toEqual(['greet'])
  })

  it('gives a bundled CommonJS package the page\'s React', async () => {
    const folder = mod({
      'node_modules/old/package.json': '{ "name": "old", "version": "1.0.0", "main": "index.js" }',
      'node_modules/old/index.js': `const react = require('react'); exports.useOld = () => react.useState(0)`,
      'src/renderer.ts': `import { useOld } from 'old'\nimport { registerHooks } from '@vx/modkit/renderer'\nregisterHooks('small', { settingsSection: () => useOld() })`
    })
    expect(await run(['build'], folder), wrong.join('\n')).toBe(0)
    const built = text(join(folder, 'dist'), 'renderer.js')
    expect(built).toMatch(/^import .* from "react";$/m)
    expect(built).not.toMatch(/__require\("react"\)/)
  })

  it('reads a mod\'s own tsconfig without giving up the page\'s JSX', async () => {
    const folder = mod({
      'tsconfig.json': '{ "compilerOptions": { "jsx": "preserve", "target": "ES5", "useDefineForClassFields": false } }',
      'src/renderer.tsx': `import { registerHooks } from '@vx/modkit/renderer'\nregisterHooks('small', { settingsSection: () => <p>hello</p> })`
    })
    expect(await run(['build'], folder), wrong.join('\n')).toBe(0)
    expect(text(join(folder, 'dist'), 'renderer.js')).toContain('from "react/jsx-runtime"')
  })

  it('builds the same bytes from the same files, wherever they are', async () => {
    const one = fixture('hello')
    const other = join(root, 'elsewhere')
    cpSync(one, other, { recursive: true })
    for (const folder of [one, other]) expect(await run(['pack'], folder), wrong.join('\n')).toBe(0)
    const zip = (folder: string): Buffer => readFileSync(join(folder, 'release/hello-1.2.0.zip'))
    expect(Buffer.compare(zip(one), zip(other))).toBe(0)
  })

  it('writes only what changed, takes out what is gone, and leaves a folder that is not its own', async () => {
    const folder = fixture('hello')
    await run(['build'], folder)
    const dist = join(folder, 'dist')
    const before = statSync(join(dist, 'main.js')).mtimeMs
    rmSync(join(folder, 'assets/sounds'), { recursive: true })
    expect(await run(['build'], folder)).toBe(0)
    expect(statSync(join(dist, 'main.js')).mtimeMs).toBe(before)
    expect(existsSync(join(dist, 'assets/sounds'))).toBe(false)

    rmSync(join(dist, 'vxmod.json'))
    writeFileSync(join(dist, 'notes.txt'), 'mine')
    expect(await run(['build'], folder)).toBe(1)
    expect(wrong.join('\n')).toContain('holds files vxmod did not write')
    expect(text(dist, 'notes.txt')).toBe('mine')
  })

  it('keeps the last good build when the next one fails', async () => {
    const folder = fixture('greet-lib')
    await run(['build'], folder)
    writeFileSync(join(folder, 'src/renderer.ts'), 'export const greet = (')
    expect(await run(['build'], folder)).toBe(1)
    expect(wrong.join('\n')).toMatch(/src\/renderer\.ts:1: /)
    expect(text(join(folder, 'dist'), 'renderer.js')).toContain('GREETINGS')
  })
})

describe('what vxmod build refuses', () => {
  const REGISTER = `import { registerHooks } from '@vx/modkit/renderer'\n`
  const cases: [string, Record<string, string>, string, string?][] = [
    ['a kit name that is not there', { 'src/renderer.ts': `import { noSuch } from '@vx/modkit/renderer'\nnoSuch()` }, 'src/renderer.ts:1: `noSuch` is not in `@vx/modkit/renderer`'],
    ['a kit name in src/mod.ts that is not there', { 'src/renderer.ts': '', 'src/mod.ts': `import { noSuch } from '@vx/modkit/shared'\nexport default noSuch` }, 'src/mod.ts:1: `noSuch` is not in `@vx/modkit/shared`'],
    ['a kit name read off the whole kit', { 'src/renderer.ts': `import * as kit from '@vx/modkit/renderer'\n;(kit as any).noSuch()` }, '`noSuch` is not in `@vx/modkit/renderer`'],
    ['the kit passed on whole', { 'src/renderer.ts': `import * as kit from '@vx/modkit/renderer'\nexport const all = { ...kit }` }, '`@vx/modkit/renderer` is passed on whole'],
    ['a library passed on whole', { 'src/renderer.ts': `export * as all from 'vxmod:lib'` }, '`vxmod:lib` is passed on whole', `requires: { lib: '*' }`],
    ['a hook core does not have', { 'src/renderer.ts': `${REGISTER}registerHooks('small', { noSuchHook: 1 } as never)` }, 'needs an update: `noSuchHook` is not in this core'],
    ['another mod\'s id', { 'src/renderer.ts': `${REGISTER}registerHooks('other', {})` }, 'registers hooks as `other`, and the mod is `small`'],
    ['a library nobody declared', { 'src/renderer.ts': `import { a } from 'vxmod:greet-lib'\na()` }, 'imports `greet-lib`, which src/mod.ts has in neither'],
    ['the window reaching for main', { 'src/renderer.ts': `import { modIsOn } from '@vx/modkit/main'\nmodIsOn('small')` }, 'is for src/main.ts'],
    ['main reaching for the window', { 'src/main.ts': `import { registerHooks } from '@vx/modkit/renderer'\nregisterHooks('small', {})` }, 'is for src/renderer.ts'],
    ['Node in the window', { 'src/renderer.ts': `import { readFileSync } from 'node:fs'\nreadFileSync('a')` }, 'the window has no Node'],
    ['the kit\'s host side', { 'src/renderer.ts': `import { HOOKS } from '@vx/modkit/host/shared'\nHOOKS.length` }, 'is not for mods'],
    ['the kit by require', { 'src/main.js': `const { modIsOn } = require('@vx/modkit/main')\nexports.invoke = { a: () => modIsOn('small') }` }, 'must be read with `import'],
    ['a window at the top level', { 'src/renderer.ts': `document.title = 'mine'` }, 'use `document` inside a hook or a component'],
    ['main written as CommonJS', { 'src/main.js': `exports.invoke = { a: async (name) => 'hi ' + name }` }, 'main.js uses `exports` or `module.exports`: write `export const invoke`'],
    ['a default export from main', { 'src/main.ts': 'export default { invoke: {} }' }, 'the game reads `export const invoke`'],
    ['an export the library does not have', { 'src/renderer.ts': 'export const a = 1' }, 'says the library exports `b`', `library: true, exports: ['a', 'b']`],
    ['a reserved id', { 'src/renderer.ts': '', 'src/mod.ts': `export default { id: 'host', name: 'A', blurb: 'A.', scope: 'anytime', defaultOn: true }` }, '"id" host is reserved'],
    ['a version in src/mod.ts', { 'src/renderer.ts': '' }, 'comes from package.json\'s "version"', `version: '1.0.0'`],
    ['requirements without ranges', { 'src/renderer.ts': '' }, '"requires" is not an object of mod ids and version ranges', `requires: ['greet-lib']`],
    ['a mod that does nothing', {}, 'the mod does nothing'],
    ['no repository', { 'src/renderer.ts': '', 'package.json': '{ "version": "1.0.0", "author": "A" }' }, 'no "repository" address']
  ]
  it.each(cases)('%s', async (_what, files, message, spec) => {
    const folder = mod(files, spec)
    expect(await run(['build'], folder)).toBe(1)
    expect(wrong.join('\n')).toContain(message)
    expect(existsSync(join(folder, 'dist'))).toBe(false)
  })

  it('allows main Electron and Node, and the window only what the page serves', () => {
    expect(refusedImport('electron', 'main', [])).toBeNull()
    expect(refusedImport('node:fs', 'main', [])).toBeNull()
    for (const specifier of HOST_SPECIFIERS) expect(refusedImport(specifier, 'renderer', [])).toBeNull()
    expect(refusedImport('react/compiler-runtime', 'renderer', [])).toContain('not served by the game')
    // A package's own `browser` field may leave a Node module out.
    expect(refusedImport('crypto', 'renderer', [], true)).toBeNull()
  })
})

describe('the main half', () => {
  /** Builds a small mod of this main.ts and answers what the loader made of it. */
  const loaded = async (files: Record<string, string>): Promise<ReturnType<typeof loadMods>> => {
    const folder = mod(files)
    expect(await run(['build'], folder), wrong.join('\n')).toBe(0)
    const result = load(join(folder, 'dist'))
    expect(result.table.mods.map(({ status, message }) => [status, message])).toEqual([['loaded', null]])
    return result
  }

  it('bundles a package too old to be a module', async () => {
    const result = await loaded({
      'node_modules/old/package.json': '{ "name": "old", "version": "1.0.0", "main": "index.js" }',
      'node_modules/old/index.js': `var package = { a: 1 }; with (package) { exports.one = a }`,
      'src/main.ts': `import { one } from 'old'\nexport const invoke = { one: async () => one }`
    })
    expect(await result.invokes.get('small')?.get('one')?.({} as never)).toBe(1)
  })

  it('may import what Node has as it runs', async () => {
    const result = await loaded({ 'src/main.ts': `export const invoke = { base: async () => (await import('node:path')).basename('a/b') }` })
    expect(await result.invokes.get('small')?.get('base')?.({} as never)).toBe('b')
  })

  it('is held to its manifest by check, as the game holds it', async () => {
    const folder = mod({
      'src/main.ts': `import { modIsOn } from '@vx/modkit/main'\nimport * as words from '@vx/modkit/shared'\nexport const invoke = { a: async () => [modIsOn('small'), words.PRONOUNS, (await import('./later')).b()] }`,
      'src/later.ts': `import { modIsOn } from '@vx/modkit/main'\nexport const b = () => modIsOn('small')`
    })
    expect(await run(['build'], folder), wrong.join('\n')).toBe(0)
    const dist = join(folder, 'dist')
    const manifest = manifestIn(dist)
    expect(manifest.hooks).toEqual(['invoke', 'main:modIsOn', 'shared:PRONOUNS'])
    writeFileSync(join(dist, 'vxmod.json'), JSON.stringify({ ...manifest, hooks: ['invoke'] }))
    expect(await run(['check', dist], root)).toBe(1)
    expect(wrong).toEqual([
      'main.js uses `main:modIsOn`, which its manifest does not list',
      'main.js uses `shared:PRONOUNS`, which its manifest does not list'
    ])
  })

  const cases: [string, string, string[], (string | RegExp)[]][] = [
    ['a name in a string', `const kit = require('@vx/modkit/main'); kit.modIsOn('a'); const file = 'kit.json, or the kit'`, ['main:modIsOn'], []],
    ['another scope\'s variable', `const a = require('@vx/modkit/main'); a.modIsOn('a'); function f(a) { return a.push(1) }`, ['main:modIsOn'], []],
    ['a name in brackets', `const kit = require('@vx/modkit/main'); kit['modIsOn']('a')`, ['main:modIsOn'], []],
    ['two in one statement', `const a = require('@vx/modkit/main'), b = require('@vx/modkit/shared'); a.modIsOn(b.PRONOUNS)`, ['main:modIsOn', 'shared:PRONOUNS'], []],
    ['a declared library', `const lib = require('vxmod:lib'); lib.greet()`, ['lib:greet'], []],
    ['a library nobody declared', `const other = require('vxmod:other'); other.greet()`, [], [/imports `other`, which/]],
    ['the window\'s side', `const kit = require('@vx/modkit/renderer'); kit.registerHooks()`, [], [/is for src\/renderer\.ts/]],
    ['the kit passed on', `const kit = require('@vx/modkit/main'); module.exports = { ...kit }`, [], [/on whole/]],
    ['a computed name', `const kit = require('@vx/modkit/main'); kit[process.argv[2]]()`, [], [/on whole/]],
    ['the kit taken apart', `const { modIsOn } = require('@vx/modkit/main'); modIsOn('a')`, [], [/in a way that cannot be read/]],
    ['a variable declared beside others', `var kit, two = 2; kit = require('@vx/modkit/main'); kit.modIsOn('a')`, [], [/in a way that cannot be read/]],
    ['a file that does not parse', `const = 1`, [], [/cannot be read/]]
  ]
  it.each(cases)('reads %s in a built main.js', async (_what, code, names, problems) => {
    const read = await usedByBuiltMain(code, ['lib']).catch((error: Error) => ({ names: [], problems: [error.message] }))
    expect(read).toEqual({ names, problems: problems.map((one) => expect.stringMatching(one)) })
  })
})

describe('vxmod pack and check', () => {
  it('packs a zip the installer unpacks, and checks it', async () => {
    const folder = fixture('hello')
    expect(await run(['pack'], folder), wrong.join('\n')).toBe(0)
    const zip = join(folder, 'release/hello-1.2.0.zip')
    expect(said.join('\n')).toMatch(new RegExp(`size   ${statSync(zip).size}\\nsha256 [0-9a-f]{64}`))
    const unpacked = join(root, 'unpacked')
    unpackRelease(readFileSync(zip), unpacked)
    expect(text(unpacked, 'vxmod.json')).toBe(text(join(folder, 'release'), 'vxmod.json'))
    expect(load(unpacked).table.mods.map((one) => one.status)).toEqual(['loaded'])
    expect(await run(['check', 'release/hello-1.2.0.zip'], folder)).toBe(0)
    expect(await run(['check', unpacked], root)).toBe(0)
  })

  it('says what is wrong with a release, and runs none of it', async () => {
    const folder = join(root, 'bad')
    mkdirSync(folder)
    const marker = join(root, 'ran')
    const manifest = {
      manifest: 1, id: 'bad', name: 'Bad', author: 'A', version: '1.0.0', blurb: 'Bad.', source: 'https://example.com', kit: '0.7.0',
      hooks: ['noSuchHook'], main: false, scope: 'anytime', defaultOn: true
    }
    writeFileSync(join(folder, 'vxmod.json'), JSON.stringify(manifest))
    writeFileSync(join(folder, 'main.js'), `require('fs').writeFileSync(${JSON.stringify(marker)}, '')`)
    writeFileSync(join(folder, 'renderer.js'), `import { useModOn } from '@vx/modkit/renderer'\nimport left from 'left-pad'\nexport const a = [useModOn, left]`)
    expect(await run(['check', folder], root)).toBe(1)
    expect(wrong.join('\n')).toContain('has a main.js but its manifest says main: false')
    expect(wrong.join('\n')).toContain('`noSuchHook` is not in this core')
    expect(wrong.join('\n')).toContain('left-pad')
    writeFileSync(join(folder, 'renderer.js'), `import { useModOn } from '@vx/modkit/renderer'\nexport const a = useModOn`)
    wrong.length = 0
    await run(['check', folder], root)
    expect(wrong.join('\n')).toContain('renderer.js uses `renderer:useModOn`, which its manifest does not list')
    expect(existsSync(marker)).toBe(false)
  })
})

describe('vxmod build --watch', () => {
  it('builds again on a change, and goes on after a failure', async () => {
    const folder = fixture('greet-lib')
    const built = (): string => text(join(folder, 'dist'), 'renderer.js')
    const stop = new AbortController()
    const watching = run(['build', '--watch'], folder, stop.signal)
    const until = async (done: () => boolean): Promise<void> => {
      for (let tries = 0; tries < 200 && !done(); tries++) await new Promise((next) => setTimeout(next, 50))
      expect(done(), wrong.join('\n')).toBe(true)
    }
    const source = join(folder, 'src/renderer.ts')
    const good = readFileSync(source, 'utf8')
    await until(() => said.includes('watching for changes'))
    writeFileSync(source, good + '(')
    await until(() => wrong.length > 0)
    expect(built()).toContain('"hello"')
    writeFileSync(source, good.replace(`'hello'`, `'good day'`))
    await until(() => built().includes('"good day"'))
    // A folder made after the watching began is watched too.
    mkdirSync(join(folder, 'assets'))
    writeFileSync(join(folder, 'assets/a.txt'), 'one')
    await until(() => existsSync(join(folder, 'dist/assets/a.txt')))
    writeFileSync(join(folder, 'assets/a.txt'), 'two')
    await until(() => text(folder, 'dist/assets/a.txt') === 'two')
    rmSync(join(folder, 'assets'), { recursive: true })
    await until(() => !existsSync(join(folder, 'dist/assets')))
    stop.abort()
    expect(await watching).toBe(0)
  }, 30_000)
})

describe('the built package', () => {
  it('runs as the command does, and says by its exit code how it went', () => {
    const command = (cwd: string, ...args: string[]): ReturnType<typeof spawnSync> => spawnSync(process.execPath, [join(kit, 'bin/vxmod.mjs'), ...args], { cwd, encoding: 'utf8' })
    const folder = fixture('hello')
    const packed = command(folder, 'pack')
    expect(packed.status, String(packed.stderr)).toBe(0)
    expect(packed.stdout).toContain('release/hello-1.2.0.zip')
    expect(command(folder, 'check', 'release/hello-1.2.0.zip').status).toBe(0)
    expect(command(root, 'build').status).toBe(1)
    expect(command(root, 'nonsense').status).toBe(2)
  }, 30_000)

  it("gives a mod's own tests what it registered, and the real shared side", () => {
    const from = (name: string): string => JSON.stringify(pathToFileURL(join(standIns, name)).href)
    const code = `
      import { registerHooks, useModOn } from ${from('kit-renderer.mjs')}
      import { registeredHooks, resetRegisteredHooks } from ${from('test.mjs')}
      import { PRONOUNS } from ${from('kit-shared.mjs')}
      registerHooks('a', { settingsSection: useModOn })
      const seen = registeredHooks('a').length + registeredHooks('b').length
      resetRegisteredHooks()
      console.log(seen, registeredHooks('a').length, PRONOUNS.female.they)`
    const ran = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' })
    expect(ran.stdout.trim(), ran.stderr).toBe('1 0 she')
  })
})

describe('repositoryAddress', () => {
  it.each([
    ['example/hello', 'https://github.com/example/hello'],
    ['github:example/hello', 'https://github.com/example/hello'],
    ['git+https://github.com/example/hello.git', 'https://github.com/example/hello'],
    ['git@github.com:example/hello.git', 'https://github.com/example/hello'],
    ['git+ssh://git@github.com/example/hello.git', 'https://github.com/example/hello'],
    ['https://token@github.com/example/hello', 'https://github.com/example/hello'],
    ['git+https://github.com/example/hello.git#main', 'https://github.com/example/hello'],
    ['example/hello#v1.0.0', 'https://github.com/example/hello'],
    ['gitlab:example/hello', 'https://gitlab.com/example/hello'],
    ['bitbucket:example/hello', 'https://bitbucket.org/example/hello'],
    [{ url: 'https://codeberg.org/a/b' }, 'https://codeberg.org/a/b'],
    [undefined, null],
    ['../hello', null]
  ])('reads %j', (value, address) => expect(repositoryAddress(value)).toBe(address))
})
