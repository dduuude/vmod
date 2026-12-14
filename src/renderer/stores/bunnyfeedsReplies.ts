import {
  fallbackHandleOf,
  globalSlotOf,
  areNpcFriends,
  npcFriendsOf,
  npcPairOf,
  zoneOf,
  type NpcRelationshipMap,
  type Character,
  type CharInfo,
  type PostComment,
  charKeyOf
} from '@vx/modkit/shared'
import {
  followingOf,
  pickJoiningFriend,
  pickOpeningFriend,
  planCrowd,
  rollCrowd
} from '../../shared/bunnyfeedsCrowd'
import {
  drawFeedHandles,
  drawFeedEmoji,
  FEED_EMOJI,
  FEED_HANDLE_POOL,
  isFeedContact
} from '@vx/modkit/renderer'
import { readBunnyfeedsContext } from './bunnyfeedsReadContext'
import { commentData } from './bunnyfeedsData'

/** Bunnyfeeds' side of a post's replies: who may write them, and how they are filed. */

type CrowdPlan = { words: number; picture: number }

/**
 * The crowd each girl's posts waiting to be filed were told to draw. A girl asked for again while
 * one is waiting is told the same crowd, so either post may file first. `slot` is the opening's
 * claim on it, and `late` holds, for each post asked for outside an opening, the opening it was
 * asked after.
 */
const plannedCrowds = new Map<string, { plan: CrowdPlan; slot: boolean; late: number[] }>()
let openings = 0

function waitingCrowd(charId: string): { plan: CrowdPlan; slot: boolean; late: number[] } {
  const waiting = plannedCrowds.get(charId)
  if (waiting) return waiting
  const game = readBunnyfeedsContext()
  const fresh = {
    plan: planCrowd(followingOf(game.playthroughId, charId, game.characters[charId])),
    slot: false,
    late: []
  }
  plannedCrowds.set(charId, fresh)
  return fresh
}

/**
 * Rolls the crowd under each of the slot's posts before they are written, so the call writes as
 * many replies as are kept and no more. The opening planned before gives up its claims, and each
 * post asked for outside an opening keeps its crowd until the opening after next is planned.
 */
export function planSlotCrowds(charIds: readonly string[]): Map<string, CrowdPlan> {
  openings++
  for (const [charId, waiting] of plannedCrowds) {
    waiting.slot = false
    waiting.late = waiting.late.filter(askedAfter => askedAfter >= openings - 1)
    if (waiting.late.length === 0) plannedCrowds.delete(charId)
  }
  const planned = new Map<string, CrowdPlan>()
  for (const charId of charIds) {
    const waiting = waitingCrowd(charId)
    waiting.slot = true
    planned.set(charId, waiting.plan)
  }
  return planned
}

/** Rolls the crowd under a post asked for outside the slot's opening, for each character who may write it. */
export function planLateCrowds(charIds: readonly string[]): Map<string, CrowdPlan> {
  const planned = new Map<string, CrowdPlan>()
  for (const charId of charIds) {
    const waiting = waitingCrowd(charId)
    waiting.late.push(openings)
    planned.set(charId, waiting.plan)
  }
  return planned
}

/**
 * The crowd one filed post of hers was told to draw, giving up one claim on it: the opening's
 * first, then the oldest asked for outside it, so a post still out never loses its crowd early.
 */
function takePlannedCrowd(charId: string): CrowdPlan | undefined {
  const waiting = plannedCrowds.get(charId)
  if (!waiting) return undefined
  if (waiting.slot) waiting.slot = false
  else waiting.late.shift()
  if (!waiting.slot && waiting.late.length === 0) plannedCrowds.delete(charId)
  return waiting.plan
}

/** How a roster girl stands with the poster whose post she replies under. */
export type PosterStanding = 'friend' | 'enemy' | 'barely'

/** A roster girl who may reply under one poster's post, and how the two stand. */
export interface Replier {
  character: Character
  charKey: string
  standing: PosterStanding
  /** What the game knows of her, for how she stands with the reader. */
  info?: CharInfo
}

/** How `charId` stands with `posterId`, read off the game's pairs. */
function standingOf(
  relationships: NpcRelationshipMap | undefined,
  posterId: string,
  charId: string
): PosterStanding {
  const pair = npcPairOf(relationships, posterId, charId)
  if (!pair) return 'barely'
  const zone = zoneOf(pair.affinity)
  return zone === 'friends' ? 'friend' : zone === 'enemies' ? 'enemy' : 'barely'
}

/** One roster girl as a replier under `posterId`'s post; null for one the game does not hold. */
export function replierOf(
  charId: string,
  posterId: string,
  relationships: NpcRelationshipMap | undefined
): Replier | null {
  const game = readBunnyfeedsContext()
  const character = game.characters[charId]
  if (!character) return null
  return {
    character,
    charKey: charKeyOf(character.firstName, character.lastName),
    standing: standingOf(relationships, posterId, charId),
    info: game.charInfo[charId]
  }
}

/** The friend of hers, if the roll offers one, who may reply under a post as it is written. */
export function repliersFor(posterId: string, relationships: NpcRelationshipMap | undefined): Replier[] {
  const friends = npcFriendsOf(relationships, posterId, readBunnyfeedsContext().chars)
  const picked = pickOpeningFriend(friends)
  const replier = picked ? replierOf(picked, posterId, relationships) : null
  return replier ? [replier] : []
}

/**
 * The friend who may reply under a post asked for outside the opening: rolled as under the
 * opening's, and one of her friends regardless when no follower would answer it.
 */
export function lateRepliersFor(
  posterId: string,
  relationships: NpcRelationshipMap | undefined,
  quiet: boolean
): Replier[] {
  const rolled = repliersFor(posterId, relationships)
  if (rolled.length > 0 || !quiet) return rolled
  const friends = npcFriendsOf(relationships, posterId, readBunnyfeedsContext().chars)
  const picked = friends[Math.floor(Math.random() * friends.length)]
  const replier = picked ? replierOf(picked, posterId, relationships) : null
  return replier ? [replier] : []
}

/**
 * The friend of hers, if the roll offers one, who may join a round of answers to the reader:
 * a friend he has on his contacts too is likelier than one he does not.
 */
export function joiningFriendOf(
  posterId: string,
  relationships: NpcRelationshipMap | undefined
): Replier | null {
  const game = readBunnyfeedsContext()
  const friends = npcFriendsOf(relationships, posterId, game.chars)
  const mutuals = friends.filter((id) => isFeedContact(game.charInfo[id]))
  const others = friends.filter((id) => !mutuals.includes(id))
  const picked = pickJoiningFriend(mutuals, others)
  return picked ? replierOf(picked, posterId, relationships) : null
}

/**
 * The replies a post came back with, each signed by the roster girl its "from" names. A key
 * nobody holds, or the poster's own, leaves the reply to a follower; one from a girl who is not
 * the poster's friend is dropped, since only her friends reply under a post as it is written.
 */
export function writtenComments(raw: unknown, posterId: string): WrittenComment[] {
  if (!Array.isArray(raw)) return []
  const game = readBunnyfeedsContext()
  return raw.flatMap((one): WrittenComment[] => {
    if (typeof one === 'string') return [{ text: one }]
    if (!one || typeof one !== 'object') return []
    const { from, text } = one as { from?: unknown; text?: unknown }
    if (typeof text !== 'string') return []
    const charId = typeof from === 'string' && from ? game.charKeyToId[from.trim()] : undefined
    if (from && !charId) console.warn(`[bunnyfeeds] reply from unknown key "${String(from)}"`)
    if (charId && charId !== posterId) {
      return areNpcFriends(game.npcRelationships, posterId, charId) ? [{ charId, text }] : []
    }
    return [{ text }]
  })
}

/** One reply as the model wrote it: the roster girl it is signed by, if any, and her words. */
export interface WrittenComment {
  charId?: string
  text: string
}

/**
 * Dresses the replies the model wrote for one post: a face, a handle, and the slot each one
 * turns up in. A roster girl replies as her own handle; a stranger is drawn a handle and an emoji.
 * How many are kept is read off her following and what she posted: a picture draws more than
 * words, and a girl the campus watches more than one it does not.
 */
export function rollFeedComments(
  charId: string,
  written: readonly WrittenComment[] | undefined,
  picture = false
): PostComment[] {
  // As many as she was told to draw, claimed by every post filed, even one nobody answered; a post
  // nobody planned for is rolled now.
  const planned = takePlannedCrowd(charId)
  const lines = (written ?? [])
    .map((one) => ({ ...one, text: one.text.trim() }))
    .filter((one) => one.text)
  if (lines.length === 0) return []

  const game = readBunnyfeedsContext()
  const allowed = planned
    ? planned[picture ? 'picture' : 'words']
    : rollCrowd({
        picture,
        following: followingOf(game.playthroughId, charId, game.characters[charId])
      })
  // The followers counted, and the friend of hers named under the post on top of them.
  const isFriend = (one: WrittenComment): boolean => Boolean(one.charId && game.characters[one.charId])
  let followers = 0
  let friends = 0
  const kept = lines.filter((one) =>
    isFriend(one) ? friends++ < 1 : followers++ < allowed
  )
  if (kept.length === 0) return []
  const strangers = kept.filter((one) => !isFriend(one)).length
  // Through the bags, so a handle and a face are both spent before either comes round again.
  const handles = drawFeedHandles(strangers)
  const emoji = drawFeedEmoji(strangers)

  // Three to a slot, so a loud post arrives loud and still grows; a quiet one trickles.
  const posted = globalSlotOf(game.date, game.time)
  let drawn = 0
  return kept.map((one, i) => {
    const at = posted + Math.min(2, Math.floor(i / 3))
    const replier = one.charId ? game.characters[one.charId] : undefined
    if (one.charId && replier) {
      return commentData.with<PostComment>({
        id: crypto.randomUUID(),
        handle:
          game.charInfo[one.charId]?.handle ??
          fallbackHandleOf(replier.firstName, replier.lastName),
        emoji: '',
        text: one.text,
        at
      }, { charId: one.charId })
    }
    const n = drawn++
    return {
      id: crypto.randomUUID(),
      handle: handles[n] ?? FEED_HANDLE_POOL[0].handle,
      emoji: emoji[n] ?? FEED_EMOJI[0],
      text: one.text,
      at
    }
  })
}
