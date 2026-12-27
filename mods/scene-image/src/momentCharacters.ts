import { lookFor, type CharacterLook } from './characterLooks'

export type MomentSource = 'game' | 'remembered' | 'none'

export interface MomentCharacter {
  charId: string
  name: string
  look: CharacterLook | null
  source: MomentSource
}

export interface MomentReaders {
  /** The game's own look for a character; undefined where the kit gives none, as in a created scene. */
  character: (charId: string) => CharacterLook | undefined
  /** A character's first and last name from the scene's own cast list, if she is in it. */
  nameOf: (charId: string) => { firstName: string; lastName: string } | undefined
}

/**
 * The characters a moment involves, the latest speaker first: whoever speaks in the visible
 * lines, then whoever is on stage or present. A character the game defines uses its own look.
 * One it will not define, as in a created scene, is matched by name to a look remembered from an
 * earlier normal scene; with none the character is listed with nothing.
 */
export function momentCharactersOf(
  charIds: readonly string[],
  remembered: readonly CharacterLook[],
  readers: MomentReaders
): MomentCharacter[] {
  const found: MomentCharacter[] = []
  for (const charId of new Set(charIds)) {
    const game = readers.character(charId)
    if (game) {
      found.push({ charId, name: game.name, look: game, source: 'game' })
      continue
    }
    const named = readers.nameOf(charId)
    if (!named) continue
    const look = lookFor(remembered, [`${named.firstName} ${named.lastName}`, named.firstName])
    found.push(
      look
        ? { charId, name: named.firstName, look, source: 'remembered' }
        : { charId, name: named.firstName, look: null, source: 'none' }
    )
  }
  return found
}

/** One line saying who the moment involves and where each look came from. */
export function momentSummary(characters: readonly MomentCharacter[]): string {
  if (characters.length === 0) return 'No known characters were found in this moment.'
  return characters
    .map((one) => {
      if (one.source === 'none') {
        return `${one.name} (not known yet; make an image in a normal scene with her once)`
      }
      return `${one.name} (${one.source === 'game' ? 'from the game' : 'remembered'})`
    })
    .join('; ')
}
