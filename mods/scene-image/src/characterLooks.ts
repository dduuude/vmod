/** One outfit a character can wear: the tags the game draws it from. */
export interface OutfitOption {
  key: string
  label: string
  tags: string[]
}

/** What the game draws a character from: her appearance tags and the outfits she can wear. */
export interface CharacterLook {
  /** The game's id for her, where it is known. */
  charId?: string
  name: string
  fullName: string
  appearance: string[]
  /** The default outfit first, then the others she has. */
  outfits: OutfitOption[]
}

export const MAX_REMEMBERED_LOOKS = 1000
const MAX_TAGS = 200

function nameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ')
}

function isTagList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_TAGS &&
    value.every((tag) => typeof tag === 'string' && tag.length <= 80)
  )
}

function isOutfitOption(value: unknown): value is OutfitOption {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.key === 'string' &&
    record.key !== '' &&
    typeof record.label === 'string' &&
    isTagList(record.tags)
  )
}

export function isCharacterLook(value: unknown): value is CharacterLook {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    (record.charId === undefined || typeof record.charId === 'string') &&
    typeof record.name === 'string' &&
    record.name.trim() !== '' &&
    typeof record.fullName === 'string' &&
    isTagList(record.appearance) &&
    Array.isArray(record.outfits) &&
    record.outfits.length <= 30 &&
    record.outfits.every(isOutfitOption)
  )
}

/** The saved looks with this one added, replacing any saved under the same full name. */
export function withLook(
  looks: readonly CharacterLook[],
  look: CharacterLook
): CharacterLook[] {
  const key = nameKey(look.fullName || look.name)
  const kept = looks.filter((one) => nameKey(one.fullName || one.name) !== key)
  return [...kept, look].slice(-MAX_REMEMBERED_LOOKS)
}

/** The look saved for a character, found by her id, then her full name, then her first name. */
export function lookFor(
  looks: readonly CharacterLook[],
  names: readonly string[],
  charId?: string
): CharacterLook | null {
  const byId = charId ? looks.find((one) => one.charId === charId) : undefined
  if (byId) return byId
  for (const name of names) {
    const key = nameKey(name)
    if (key === '') continue
    const found = looks.find(
      (one) => nameKey(one.fullName) === key || nameKey(one.name) === key
    )
    if (found) return found
  }
  return null
}
