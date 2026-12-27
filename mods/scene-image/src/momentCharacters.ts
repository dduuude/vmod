import { presetFor, type CharacterPreset, type PresetLora } from './characterPresets'

export type MomentSource = 'game' | 'preset' | 'none'

export interface MomentCharacter {
  charId: string
  name: string
  tags: readonly string[]
  lora: PresetLora | null
  source: MomentSource
}

/** What the game's own data says about a character, or nothing where it will not say. */
export interface GameCharacter {
  firstName: string
  baseAppearance: readonly string[]
  lora: PresetLora | null
}

export interface MomentReaders {
  /** The game's definition of a character; undefined where the kit gives none, as in a created scene. */
  character: (charId: string) => GameCharacter | undefined
  /** A character's first and last name from the scene's own cast list, if she is in it. */
  nameOf: (charId: string) => { firstName: string; lastName: string } | undefined
}

/**
 * The characters a moment involves, the latest speaker first: whoever speaks in the visible
 * lines, then whoever is on stage or present. A character the game defines uses its own tags and
 * LoRA. One it will not define, as in a created scene, is matched by name to a preset; with none
 * the character is listed with nothing.
 */
export function momentCharactersOf(
  charIds: readonly string[],
  presets: readonly CharacterPreset[],
  readers: MomentReaders
): MomentCharacter[] {
  const found: MomentCharacter[] = []
  for (const charId of new Set(charIds)) {
    const game = readers.character(charId)
    if (game) {
      found.push({
        charId,
        name: game.firstName,
        tags: game.baseAppearance,
        lora: game.lora,
        source: 'game'
      })
      continue
    }
    const named = readers.nameOf(charId)
    if (!named) continue
    const preset = presetFor(presets, [`${named.firstName} ${named.lastName}`, named.firstName])
    found.push(
      preset
        ? { charId, name: named.firstName, tags: preset.tags, lora: preset.lora, source: 'preset' }
        : { charId, name: named.firstName, tags: [], lora: null, source: 'none' }
    )
  }
  return found
}

/**
 * A line for the Character presets option that gives a single scene what the game gives this
 * character: her tags and her LoRA.
 */
export function presetLineOf(one: MomentCharacter): string {
  const lora = one.lora ? ` | lora=${one.lora.name}:${one.lora.weight}` : ''
  return `${one.name}: ${one.tags.join(', ')}${lora}`
}

/** The LoRA of the first character in the moment who has one. */
export function mainLoraOf(
  characters: readonly MomentCharacter[]
): (PresetLora & { owner: string }) | null {
  for (const one of characters) {
    if (one.lora) return { ...one.lora, owner: one.name }
  }
  return null
}

/** One line saying who the moment involves and what the mod found for each of them. */
export function momentSummary(characters: readonly MomentCharacter[]): string {
  if (characters.length === 0) return 'No known characters were found in this moment.'
  return characters
    .map((one) => {
      if (one.source === 'none') return `${one.name} (no preset; add one in the mod options)`
      const tags = one.tags.length > 0 ? 'appearance tags' : 'no appearance tags'
      const lora = one.lora ? 'LoRA' : 'no LoRA'
      return `${one.name} (${one.source === 'game' ? 'game' : 'preset'}: ${tags}, ${lora})`
    })
    .join('; ')
}
