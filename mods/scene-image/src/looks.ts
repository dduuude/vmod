import { outfitTagsFor, type Character } from '@vx/modkit/shared'
import type { CharacterLook, OutfitOption } from './characterLooks'

/** The parts of a character record the look is made from; a record read off disk may lack any of them. */
type LooseCharacter = Partial<Record<keyof Character, unknown>>

function tagsOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((tag): tag is string => typeof tag === 'string' && tag.length <= 80)
    : []
}

function labelOf(name: unknown, slot: string): string {
  return typeof name === 'string' && name.trim() ? name.toLowerCase().replace(/\s+/g, '') : slot
}

/** What the game draws a character from: her appearance and every outfit she has, her default first. */
export function lookOfCharacter(record: LooseCharacter, charId: string): CharacterLook | null {
  if (typeof record.firstName !== 'string' || record.firstName.trim() === '') return null
  const lastName = typeof record.lastName === 'string' ? record.lastName : ''
  const outfits: OutfitOption[] = [
    { key: 'default', label: 'default', tags: tagsOf(record.outfit) },
    { key: 'pe', label: 'pe', tags: tagsOf(record.peOutfit) },
    { key: 'swim', label: 'swim', tags: tagsOf(record.swimOutfit) },
    { key: 'nude', label: 'nude', tags: [...outfitTagsFor(record as Character, 'nude')] }
  ]
  const custom = record.customOutfits
  if (typeof custom === 'object' && custom !== null) {
    for (const [slot, value] of Object.entries(custom)) {
      if (!/^custom[1-9]\d*$/.test(slot) || typeof value !== 'object' || value === null) continue
      const outfit = value as { name?: unknown; tags?: unknown }
      outfits.push({ key: slot, label: labelOf(outfit.name, slot), tags: tagsOf(outfit.tags) })
    }
  }
  return {
    charId,
    name: record.firstName,
    fullName: `${record.firstName} ${lastName}`.trim(),
    appearance: tagsOf(record.baseAppearance),
    outfits: outfits.filter((one) => one.key === 'default' || one.tags.length > 0)
  }
}
