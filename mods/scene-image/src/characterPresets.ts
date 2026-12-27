export interface CharacterPreset {
  name: string
  tags: string[]
}

export interface ParsedCharacterPresets {
  presets: CharacterPreset[]
  problems: string[]
}

function tagsOf(text: string): string[] {
  return [
    ...new Set(
      text
        .split(',')
        .map((tag) => tag.trim().toLowerCase().replace(/\s+/g, '_'))
        .filter(Boolean)
    )
  ]
}

function nameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Character presets written one to a line as `Name: tag, tag`. A
 * line that cannot be read is reported and skipped; blank lines and lines starting with # are
 * ignored.
 */
export function parseCharacterPresets(text: string): ParsedCharacterPresets {
  const presets: CharacterPreset[] = []
  const problems: string[] = []
  const seen = new Set<string>()
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) return
    const at = `Line ${index + 1}`
    const colon = line.indexOf(':')
    if (colon === -1) {
      problems.push(`${at}: write it as "Name: tags".`)
      return
    }
    const name = line.slice(0, colon).trim()
    if (name === '') {
      problems.push(`${at}: the name before the colon is empty.`)
      return
    }
    const tags = tagsOf(line.slice(colon + 1))
    if (tags.length === 0) {
      problems.push(`${at}: ${name} has no tags.`)
      return
    }
    const key = nameKey(name)
    if (seen.has(key)) {
      problems.push(`${at}: ${name} is already listed above; the first line is used.`)
      return
    }
    seen.add(key)
    presets.push({ name, tags })
  })
  return { presets, problems }
}

/** The preset for a character, found by her full name first and then her first name. */
export function presetFor(
  presets: readonly CharacterPreset[],
  names: readonly string[]
): CharacterPreset | null {
  for (const name of names) {
    const key = nameKey(name)
    if (key === '') continue
    const found = presets.find((preset) => nameKey(preset.name) === key)
    if (found) return found
  }
  return null
}
