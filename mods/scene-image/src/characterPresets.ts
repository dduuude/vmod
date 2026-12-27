export interface PresetLora {
  name: string
  weight: number
}

export interface CharacterPreset {
  name: string
  tags: string[]
  lora: PresetLora | null
}

export interface ParsedCharacterPresets {
  presets: CharacterPreset[]
  problems: string[]
}

const DEFAULT_PRESET_LORA_WEIGHT = 1
const PRESET_LORA_WEIGHT_LIMIT = 100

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

function loraOf(text: string): PresetLora | string {
  const value = text.trim()
  if (value === '') return 'the LoRA file name is empty'
  const colon = value.lastIndexOf(':')
  if (colon === -1) return { name: value, weight: DEFAULT_PRESET_LORA_WEIGHT }
  const name = value.slice(0, colon).trim()
  const weightText = value.slice(colon + 1).trim()
  const weight = Number(weightText)
  if (name === '') return 'the LoRA file name is empty'
  if (weightText === '' || !Number.isFinite(weight) || Math.abs(weight) > PRESET_LORA_WEIGHT_LIMIT) {
    return `"${weightText}" is not a LoRA weight`
  }
  return { name, weight }
}

/**
 * Character presets written one to a line as `Name: tag, tag | lora=file.safetensors:0.8`. A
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
    const [tagText, ...options] = line.slice(colon + 1).split('|')
    let lora: PresetLora | null = null
    for (const option of options) {
      const trimmed = option.trim()
      if (trimmed === '') continue
      const equals = trimmed.indexOf('=')
      const key = equals === -1 ? trimmed : trimmed.slice(0, equals).trim().toLowerCase()
      if (key !== 'lora' || equals === -1) {
        problems.push(`${at}: "${trimmed}" is not an option; use lora=file.safetensors:weight.`)
        return
      }
      const found = loraOf(trimmed.slice(equals + 1))
      if (typeof found === 'string') {
        problems.push(`${at}: ${found}.`)
        return
      }
      lora = found
    }
    const tags = tagsOf(tagText)
    if (tags.length === 0 && !lora) {
      problems.push(`${at}: ${name} has no tags and no LoRA.`)
      return
    }
    const key = nameKey(name)
    if (seen.has(key)) {
      problems.push(`${at}: ${name} is already listed above; the first line is used.`)
      return
    }
    seen.add(key)
    presets.push({ name, tags, lora })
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
