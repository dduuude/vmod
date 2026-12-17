import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { Problem } from './problem'

/** A mod's folder, as `vxmod build` reads it. */
export interface Project {
  readonly root: string
  readonly version: string
  readonly author: string
  /** The repo's address, for the manifest's `source`. */
  readonly source: string
  readonly mod: string
  readonly renderer: string | null
  readonly main: string | null
  readonly style: string | null
  readonly assets: string | null
}

const CODE = ['.ts', '.tsx', '.js', '.jsx']

function entry(root: string, name: string): string | null {
  const found = CODE.map((extension) => join(root, 'src', name + extension)).filter((file) => existsSync(file))
  if (found.length > 1) throw new Problem(`src/ has more than one ${name} file: keep one`)
  return found[0] ?? null
}

const SITES = { github: 'github.com', gitlab: 'gitlab.com', bitbucket: 'bitbucket.org' }

/** The address a browser opens for what package.json's `repository` says, or null. */
export function repositoryAddress(value: unknown): string | null {
  const given = typeof value === 'string' ? value : (value as { url?: unknown } | null | undefined)?.url
  if (typeof given !== 'string') return null
  // A branch or a tag after it is npm's, and no part of the address.
  const text = given.replace(/#.*$/, '')
  const short = /^(?:(github|gitlab|bitbucket):)?(\w[\w-]*\/[\w.-]+)$/.exec(text)
  if (short) return `https://${SITES[short[1] as keyof typeof SITES] ?? SITES.github}/${short[2].replace(/\.git$/, '')}`
  const ssh = /^(?:git\+)?(?:ssh:\/\/)?git@([\w.-]+)[:/](.+?)(?:\.git)?$/.exec(text)
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`
  const url = /^(?:git\+)?https?:\/\/(?:[^@/]*@)?(.+?)(?:\.git)?\/?$/.exec(text) ?? /^git:\/\/(.+?)(?:\.git)?$/.exec(text)
  return url ? `https://${url[1]}` : null
}

/** The name alone: an address or a site after it is the author's, and the manifest is public. */
function authorName(value: unknown): string {
  const text = typeof value === 'string' ? value : (value as { name?: unknown } | null | undefined)?.name
  return typeof text === 'string' ? text.replace(/\s*[<(].*$/, '').trim() : ''
}

export function readProject(root: string): Project {
  const file = join(root, 'package.json')
  if (!existsSync(file)) throw new Problem(`no package.json in ${root}: run vxmod in the mod's own folder`)
  let json: Record<string, unknown>
  try {
    json = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new Problem(`package.json cannot be read: ${(error as Error).message}`)
  }
  const version = typeof json.version === 'string' ? json.version : ''
  if (!version) throw new Problem('package.json has no "version"')
  const author = authorName(json.author)
  if (!author) throw new Problem('package.json has no "author"')
  const source = repositoryAddress(json.repository)
  if (!source) throw new Problem('package.json has no "repository" address')
  const mod = entry(root, 'mod')
  if (!mod) throw new Problem('no src/mod.ts: it says what the mod is')
  const renderer = entry(root, 'renderer')
  const main = entry(root, 'main')
  if (!renderer && !main) throw new Problem('no src/renderer.ts and no src/main.ts: the mod does nothing')
  const style = join(root, 'src', 'style.css')
  const assets = join(root, 'assets')
  return {
    root,
    version,
    author,
    source,
    mod,
    renderer,
    main,
    style: existsSync(style) ? style : null,
    assets: existsSync(assets) ? assets : null
  }
}
