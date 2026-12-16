import { HOST_MODULES } from '../bridge/hostModules'

/** What the page's import map serves to a mod. */
export const HOST_SPECIFIERS: readonly string[] = Object.values(HOST_MODULES)

/** The file a host module's stand-in has: `react/jsx-runtime` is `react-jsx-runtime`, the kit's `renderer` is `kit-renderer`. */
export function standInName(specifier: string): string {
  return specifier.replace('@vx/modkit', 'kit').replace(/\//g, '-')
}

/** A module whose every export is the stand-in value. */
export function standInModule(names: readonly string[], anything: string): string {
  const named = names.filter((name) => name !== 'default')
  return [
    `import { anything } from ${JSON.stringify(anything)}`,
    ...(names.includes('default') ? ['export default anything'] : []),
    ...(named.length > 0 ? [`export { ${named.map((name) => `anything as ${JSON.stringify(name)}`).join(', ')} }`] : [])
  ].join('\n') + '\n'
}
