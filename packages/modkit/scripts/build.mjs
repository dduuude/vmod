// Builds what the package runs: `dist/vxmod.mjs`, the command, and `dist/stand-in/`, the modules
// that take the game's place where there is no game: while `vxmod build` reads a mod's hooks, and
// in a mod's own tests. The types in `dist/` are `scripts/report.mjs`'s.
import { build } from 'esbuild'
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const kit = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = resolve(kit, '../..')

const alias = {
  '@shared': join(root, 'src/shared'),
  '@vx/modkit/host/shared': join(kit, 'src/host/shared.ts'),
  '@vx/modkit/shared': join(kit, 'src/shared/index.ts')
}
const common = {
  absWorkingDir: root,
  bundle: true,
  format: 'esm',
  target: 'node22',
  charset: 'utf8',
  logLevel: 'warning',
  alias,
  // The game's own list of built-in mods is Vite's doing, and a kit on its own has none.
  define: { 'import.meta.glob': '__noGlob' },
  banner: { js: 'const __noGlob = () => ({});' }
}

export async function buildKit(out = join(kit, 'dist')) {
  const standIns = join(out, 'stand-in')
  rmSync(standIns, { recursive: true, force: true })
  mkdirSync(standIns, { recursive: true })
  for (const file of readdirSync(join(kit, 'src/stand-in'))) copyFileSync(join(kit, 'src/stand-in', file), join(standIns, file))

  await build({
    ...common,
    entryPoints: [join(kit, 'src/tool/cli.ts')],
    outfile: join(out, 'vxmod.mjs'),
    platform: 'node',
    external: ['esbuild', 'fflate']
  })
  // The shared side is the real one: it is pure, and a mod may use it as it is imported.
  await build({ ...common, entryPoints: [alias['@vx/modkit/shared']], outfile: join(standIns, 'kit-shared.mjs'), platform: 'neutral' })

  const tables = join(out, 'tables.mjs')
  await build({
    ...common,
    stdin: {
      contents: `export { KIT_APIS } from './src/shared/hookTable'\nexport { HOST_SPECIFIERS, standInModule, standInName } from './src/tool/standIn'`,
      resolveDir: kit
    },
    outfile: tables,
    platform: 'node'
  })
  const { KIT_APIS, HOST_SPECIFIERS, standInModule, standInName } = await import(`${pathToFileURL(tables).href}?${Date.now()}`)
  rmSync(tables)
  for (const side of ['renderer', 'main']) {
    const names = KIT_APIS.filter((api) => api.startsWith(`${side}:`)).map((api) => api.slice(side.length + 1))
    const recorded = names.includes('registerHooks') ? `export { registerHooks } from './record.mjs'\n` : ''
    writeFileSync(join(standIns, `kit-${side}.mjs`), recorded + standInModule(names.filter((name) => name !== 'registerHooks'), './anything.mjs'))
  }
  // React and motion as they are installed here, by the names they export.
  for (const specifier of HOST_SPECIFIERS.filter((one) => !one.startsWith('@vx/modkit/'))) {
    const names = Object.keys(await import(specifier)).filter((name) => name !== 'module.exports')
    writeFileSync(join(standIns, `${standInName(specifier)}.mjs`), standInModule(names, './anything.mjs'))
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await buildKit()
  console.log('The command and the stand-ins are in packages/modkit/dist.')
}
