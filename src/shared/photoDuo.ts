import {
  areNpcFriends,
  npcPairOf,
  type NpcRelationshipMap,
  type CharInfo
} from '@vx/modkit/shared'

/**
 * Picks a group of friends or partners, with the poster first in the returned list: the largest
 * the cast allows up to `limit`, leaving out a group that shared a photo within the cooldown.
 */
export function pickPhotoPeople(
  cast: readonly string[],
  relationships: NpcRelationshipMap | undefined,
  limit: number,
  rand: () => number = Math.random,
  postedRecently: (group: readonly string[]) => boolean = () => false
): string[] | null {
  const people = [...new Set(cast)]
  const groups: string[][] = []
  const eligible = (a: string, b: string): boolean => canSharePhoto(relationships, a, b)

  function collect(group: string[], start: number): void {
    if (group.length === limit) {
      if (!postedRecently(group)) groups.push(group)
      return
    }
    for (let index = start; index < people.length; index++) {
      const person = people[index]
      if (group.every(member => eligible(member, person))) collect([...group, person], index + 1)
    }
  }

  for (; limit >= 2; limit--) {
    collect([], 0)
    if (!groups.length) continue
    const index = Math.floor(rand() * groups.length * limit)
    const group = groups[Math.floor(index / limit)]
    const poster = index % limit
    return [group[poster], ...group.filter((_, position) => position !== poster)]
  }
  return null
}

/** Looks up the companions in their recorded order. */
export function photoPeople<T>(ids: readonly string[], read: (id: string) => T | undefined | null): T[] {
  return ids.flatMap(id => {
    const person = read(id)
    return person ? [person] : []
  })
}

/** How many days the same people wait after a picture together before they can share another. */
export const DUO_COOLDOWN_DAYS = 7

/** Friends and current partners share the feed's existing duo roll. */
export function canSharePhoto(
  relationships: NpcRelationshipMap | undefined,
  a: string,
  b: string
): boolean {
  return (
    a !== b &&
    (areNpcFriends(relationships, a, b) || npcPairOf(relationships, a, b)?.dating !== undefined)
  )
}

export function photoCompanions(
  relationships: NpcRelationshipMap | undefined,
  poster: string,
  roster: readonly string[]
): string[] {
  return [...new Set(roster)].filter((id) => canSharePhoto(relationships, poster, id))
}

/** The other girl's handle on a photo, only while she and its poster are friends. */
export function photoFriendHandle(
  relationships: NpcRelationshipMap | undefined,
  posterId: string,
  friendId: string | undefined,
  charInfo: Readonly<Record<string, Pick<CharInfo, 'handle'> | undefined>>
): string | null {
  if (!friendId || friendId === posterId || !canSharePhoto(relationships, posterId, friendId)) {
    return null
  }
  return charInfo[friendId]?.handle || null
}
