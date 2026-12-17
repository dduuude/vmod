import { fillPronouns, genderOf } from '../../shared/photoGender'
import { photoCompanionIds } from '../../shared/photoTypes'
import { postPhoto } from './photoRecords'
import { type Character, type StructuredRequest, type TimeSlot } from '@vx/modkit/shared'
import {
  canSharePhoto,
  DUO_COOLDOWN_DAYS
} from '../../shared/photoDuo'
import { animaGroupsOn, photoGroupLimit } from '../../shared/photoSwitches'
import { photoPersonLabels } from '../../shared/photoPrompt'
import { photoGame } from './photoGame'
import { canSendPhotos } from './localPhotoStore'
import { sceneGroupKey } from '../../shared/photoScene'

function slotKey(): string | null {
  const { playthroughId, date, time } = photoGame()
  return playthroughId ? `${playthroughId}:${date}:${time}` : null
}

/** Recent sets from either source, including old posts with a single companion field. */
export function groupsOnCooldown(game: ReturnType<typeof photoGame>, date: number): string[][] {
  const since = date - DUO_COOLDOWN_DAYS
  const groups = new Map<string, string[]>()
  for (const [poster, info] of Object.entries(game.charInfo)) {
    for (const post of info.feed ?? []) {
      if (post.date <= since) continue
      const keys = [...new Set([poster, ...photoCompanionIds(postPhoto.read(post))])]
      if (keys.length > 1) groups.set(sceneGroupKey(keys), keys)
    }
  }
  return [...groups.values()]
}

/** The slot's feed post that is a picture with a friend: poster to friend, by charId. */
let feedFriends: { slot: string; groups: Map<string, string[]> } | null = null

/** One poster as the slot's opening is given it, with whoever it places them with. */
interface FeedPoster {
  character: Character
  charKey: string
  whereabouts?: { companions: { knownNames: readonly string[] } }
}

/** The posters in a fresh random order. */
function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/**
 * Who this poster is with right now that a picture could show: somebody the slot's opening names
 * beside them, whose name the reader knows, and who is their friend or partner.
 */
function companionsFor(poster: FeedPoster, count: number): Character[] {
  const names = poster.whereabouts?.companions.knownNames ?? []
  if (names.length === 0) return []
  const game = photoGame()
  const { characters, charInfo, npcRelationships } = game
  const friends = Object.values(characters).filter(
    (one): one is Character =>
      !!one &&
      one.charId !== poster.character.charId &&
      names.includes(one.firstName) &&
      charInfo[one.charId]?.nameKnown === true &&
      canSharePhoto(npcRelationships, poster.character.charId, one.charId)
  )
  // The largest group that has not posted within the cooldown, its members in a random order.
  const pool = shuffled(friends)
  const cooldown = new Set(groupsOnCooldown(game, game.date).map(sceneGroupKey))
  for (let size = Math.min(count, pool.length); size > 0; size--) {
    for (const group of groupsOf(pool, size)) {
      if (!cooldown.has(sceneGroupKey([poster.character.charId, ...group.map(person => person.charId)]))) return group
    }
  }
  return []
}

/** Every way to choose `size` of the items, in their order. */
function* groupsOf<T>(items: readonly T[], size: number, from = 0): Generator<T[]> {
  if (size === 0) { yield []; return }
  for (let i = from; i <= items.length - size; i++) {
    for (const rest of groupsOf(items, size - 1, i + 1)) yield [items[i], ...rest]
  }
}

/**
 * How a group photo drawn with Anima is described: the place, then one sentence for each person,
 * named by the look its prompt gives them, so each one's pose stays with their own look.
 */
function animaGroupImage(people: readonly Character[]): string {
  const labels = photoPersonLabels(people)
  const who = people.map((person, index) => `"the ${labels[index]}" for ${person.firstName}`).join(', ')
  return `describes the photograph in a few full sentences. The first says where they are, the light and the shot: from the waist up, or head to toe when they are doing something together. Then one sentence for each of them, starting with who it is: ${who}. It says where they are beside the others, how they stand or sit, what their hands are doing and the look on their face. Each has their own pose, the way friends pose together: one might flash a peace sign while another laughs. A hand that holds something makes no gesture. In a selfie, say which of them holds the camera out; nobody else reaches for it. They wear "their everyday clothes", "their PE kit" for sport or the gym, or "their swimsuits" at a pool or a beach, rather than what each one wears. Never a name and never a count of people.`
}

/** The entry for a picture of a poster and the friend they are with. */
function duoPictureLine(poster: Character, friend: Character): string {
  return fillPronouns(
    `{Their} post is a picture of {them} and {their} friend ${friend.firstName}, who {they} is with right now, so it carries an "image": the two of them side by side and not touching, from the waist up, "in their everyday clothes", "in their PE kit" for sport or the gym, or "in their swimsuits" only where they are at a pool or a beach, rather than what each one wears, each with their own face and their own hands, the way two people pose together — one might flash a peace sign while the other winks, or both just laugh — written as "{their} … while {their} friend …". A hand that holds something makes no gesture. It can be a photo somebody took of them, or a selfie {they} holds out at arm's length, whichever fits the moment. Say "{them} and {their} friend", never ${friend.firstName}'s name.`,
    genderOf(poster)
  )
}

/**
 * The slot's feed pictures, decided by the game rather than the model, which pictured girls
 * posting selfies and boys posting words: one post carries a picture of its poster with a friend
 * they are with right now, and one other a picture of its poster alone. Without such a pair, both
 * are pictures alone. Every other post is just words. Told to the slot's opening call.
 */
export function withFeedPicturesRequest(
  request: StructuredRequest,
  input: { posters: readonly FeedPoster[]; date: number; time: TimeSlot }
): StructuredRequest {
  if (!canSendPhotos() || input.posters.length === 0) return request
  const { playthroughId } = photoGame()
  if (!playthroughId) return request
  const slot = `${playthroughId}:${input.date}:${input.time}`
  const order = shuffled(input.posters)
  let group: { poster: FeedPoster; companions: Character[] } | null = null
  const limit = photoGroupLimit()
  // The poster with the most friends beside them takes the slot's one group picture.
  if (limit > 1) {
    for (const poster of order) {
      const companions = companionsFor(poster, limit - 1)
      if (companions.length > (group?.companions.length ?? 0)) group = { poster, companions }
    }
  }
  const alone = order
    .filter(poster => poster !== group?.poster)
    .slice(0, group ? 1 : 2)
  feedFriends = {
    slot,
    groups: new Map(group ? [[group.poster.character.charId, group.companions.map(person => person.charId)]] : [])
  }
  if (group) {
    console.log(`[photo] ${group.poster.character.firstName}'s post this slot is a picture with ${group.companions.map(person => person.firstName).join(', ')}`)
  }
  if (alone.length > 0) {
    console.log(
      `[photo] a picture alone this slot: ${alone.map((one) => one.character.firstName).join(', ')}`
    )
  }
  const block = [
    'FEED PICTURES',
    ...(group ? [`- ${group.poster.charKey}: ${animaGroupsOn()
      ? `The post is a picture of the poster with ${group.companions.map(person => person.firstName).join(', ')}, who they are with right now, so it carries an "image" that ${animaGroupImage([group.poster.character, ...group.companions])}`
      : group.companions.length === 1
      ? duoPictureLine(group.poster.character, group.companions[0])
      : `The post's "image" describes a photo of the poster with ${group.companions.map(person => person.firstName).join(', ')}, side by side from the waist up, in everyday clothes or swimwear. Give each person their own pose.`}`] : []),
    ...alone.map(({ character, charKey }) =>
      fillPronouns(
        `- ${charKey}: {their} post carries a picture of {them} alone: describe it in "image".`,
        genderOf(character)
      )
    ),
    'Every other post is just words: leave its "image" empty.',
    ''
  ].join('\n')
  const at = request.user.lastIndexOf('YOUR TURN')
  const user =
    at >= 0
      ? `${request.user.slice(0, at)}${block}\n${request.user.slice(at)}`
      : `${request.user}\n\n${block}`
  return { ...request, user }
}

/** The companions rolled for this poster's picture this slot, by charId. */
export function feedCompanionsFor(charId: string): string[] {
  const companions = feedFriends?.slot === slotKey() ? feedFriends.groups.get(charId) ?? [] : []
  return companions.filter(id => canSharePhoto(photoGame().npcRelationships, charId, id))
}
