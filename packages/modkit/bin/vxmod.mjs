#!/usr/bin/env node
import { existsSync } from 'node:fs'

const tool = new URL('../dist/vxmod.mjs', import.meta.url)
if (!existsSync(tool)) {
  console.error('The kit is not built: run `npm run build` in packages/modkit.')
  process.exit(2)
}
const { main } = await import(tool.href)
process.exitCode = await main(process.argv.slice(2), process.cwd())
