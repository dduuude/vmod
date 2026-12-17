import { genderOf } from '../../shared/photoGender'
import { postPhoto } from './photoRecords'
import { photoInvoke } from './photoInvoke'
import { redrawPhoto, RENDER_PATIENCE_MS } from './photoRedraw'
import { allowedPostTier, settlePhoto, type PhotoTier } from '../../shared/photoGate'
import { photoCompanionIds, type ChatPhoto, type PhotoRenderOptions } from '../../shared/photoTypes'
import { photoPersonLabels, scenePhotoText, withoutPersonParts } from '../../shared/photoPrompt'
import { SCENE_READER_KEY, sceneReaderPerson, type ScenePhotoShot } from '../../shared/photoScene'
import { describedPhotoTier } from '../../shared/photoGate'
import { photoPeople } from '../../shared/photoDuo'
import type { Character, SocialPost } from '@vx/modkit/shared'
import { photoGame } from './photoGame'
import {
  canSendPhotos,
  photoNamesInSave,
  savePhotoState,
  setFeedPostPhoto
} from './localPhotoStore'
import { noNsfwImages } from '@vx/modkit/renderer'
import { photoCompanion } from './photoPeople'
import { renderPhoto } from './photoWebp'

/**
 * The picture on a post on her feed.
 *
 * What a post may show is flat, unlike a thread's. A post is public — there is no relationship
 * to read, no one reader it is for, and nothing she has been through with anybody changes what
 * her whole year gets to see. `allowedPostTier` says so: a swimsuit is ordinary on a feed, and
 * nothing past it is.
 *
 * The other rule here is that a post she took a picture for **waits for the picture**: it is
 * filed as the slot writes it, held (`postIsOut`), and comes out when the picture lands. A render
 * that fails, or that has not answered in {@link RENDER_PATIENCE_MS}, brings the post out anyway
 * with the frame saying so and a reroll on it — the words were written once, by the model, and
 * a machine that could not draw that minute is no reason to lose them. This is the one place the
 * feed and the thread part company — a bubble on a thread appears at once and fills in, because
 * her words have already landed and the reader is watching them land.
 */

/**
 * What a post's picture is allowed to be, read off the caption she wrote rather than a flag
 * beside it, and capped by the one rule a public feed has.
 */
function settlePostPhoto(
  image: string | undefined,
  charId: string,
  companions: readonly Pick<Character, 'gender'>[]
): { tier: PhotoTier; scene: string } | null {
  const scene = image?.trim()
  if (!scene || !canSendPhotos()) return null

  const allowed = allowedPostTier(noNsfwImages())
  const game = photoGame()
  const character = game.characters[charId]
  if (!character) return null
  const genders = companions.map(genderOf)
  const gender = genderOf(character)
  const companionGender = genders.find(other => other !== gender) ?? genders[0]
  const verdict = settlePhoto({
    sendPhoto: true,
    photoPrompt: scene,
    allowed,
    gender,
    ...(companionGender ? { companionGender } : {})
  })
  if (!verdict.send) {
    if (verdict.note) console.log(`[feed] no picture on a post: ${verdict.note}`)
    return null
  }
  return { tier: verdict.tier, scene }
}

/** The name the post's picture will land under, settled before the post is filed. */
async function reservePostPhotoName(charId: string): Promise<string | null> {
  const game = photoGame()
  const character = game.characters[charId]
  if (!character || !game.playthroughId) return null
  const result = await photoInvoke('reserveName', [
    game.playthroughId,
    character,
    photoNamesInSave(charId)
  ])
  if (result.ok) return result.data
  console.warn(`[feed] no name for a post's picture: ${result.error.code}`, result.error.message)
  return null
}

/** What a picture of two may show past everyday clothes. */
const SWIMWEAR = /\b(swim\w*|bikini\w*)/gi

/**
 * Whether words stay within a feed picture of others: everyday clothes, or swimwear and nothing
 * else past them. Swimwear named beside something more revealing does not excuse it.
 */
function withinFeedLimit(text: string, gender: ReturnType<typeof genderOf>): boolean {
  const tier = describedPhotoTier(text, gender)
  if (tier === 'everyday') return true
  if (tier === 'explicit' || !text.match(SWIMWEAR)) return false
  return describedPhotoTier(text.replace(SWIMWEAR, ''), gender) === 'everyday'
}

/** A picture a post has settled on and reserved a name for, waiting on the post it belongs to. */
export interface PreparedPostPhoto {
  shot: { tier: PhotoTier; scene: string }
  file: string
  companions?: string[]
  sceneShot?: ScenePhotoShot
}

/**
 * The picture one post will carry, or `null` for a post that carries none.
 *
 * Every post whose caption settles gets its picture. Two in one slot are two renders, drawn one
 * after the other by {@link startHeldPostPhoto}; capping a slot at one filed the second post as
 * text under replies the model wrote for its picture.
 *
 * The name is reserved here, and the caller awaits it before filing anything: the slot save is
 * written the moment the posts are filed, and a post that goes into it without the name of the
 * picture it is waiting for can never be told what landed.
 */
export async function preparePostPhoto(
  charId: string,
  image: string | undefined,
  companionIds: readonly string[] = []
): Promise<PreparedPostPhoto | null> {
  const shot = settlePostPhoto(image, charId, photoPeople(companionIds, id => photoGame().characters[id]))
  if (!shot) return null
  const game = photoGame()
  const poster = game.characters[charId]
  const companions = companionIds.filter(id => game.characters[id])
  if (poster && companions.length) {
    // The poster may be suggestive; a friend is shown only in everyday clothes or swimwear. Her
    // part of the words is everything but the poster's own, and words that show her past that
    // go up without a picture rather than drawn without her against their own description.
    const people = [poster, ...companions.map(id => game.characters[id])]
    const [own, ...others] = photoPersonLabels(people)
    const rest = withoutPersonParts(shot.scene, own, others)
    const friends = people.slice(1).map(genderOf)
    if (friends.some(gender => !withinFeedLimit(rest, gender))) {
      console.log('[photo] a picture showing a friend past everyday clothes goes up as words')
      return null
    }
  }
  const file = await reservePostPhotoName(charId)
  if (!file) return null
  return { shot, file, ...(companions.length ? { companions } : {}) }
}

/** A scene answer is all or nothing when its public picture cannot be made. */
export async function prepareScenePostPhoto(
  poster: Character, sceneShot: ScenePhotoShot
): Promise<PreparedPostPhoto | null> {
  // Everyone in it but the poster, who may have taken it of the others.
  const companions = sceneShot.people.map(person => person.key).filter(id => id !== poster.charId)
  const game = photoGame()
  const people = photoPeople(companions, id => id === SCENE_READER_KEY && sceneShot.reader
    ? sceneReaderPerson(sceneShot.reader) : game.characters[id])
  if (people.length !== companions.length) return null
  const pictured = sceneShot.people.some(person => person.key === poster.charId) ? [poster, ...people] : people
  const scene = scenePhotoText(sceneShot, pictured)
  // Each action is held to the feed's limit too: an SDXL half draws its own action, which the
  // shared words below may not carry.
  if (sceneShot.people.some(({ key, description }) =>
    !withinFeedLimit(description, genderOf(pictured.find(person => person.charId === key)))
  )) return null
  // The reader is no character, so the people already read stand in for the keys.
  const shot = settlePostPhoto(scene, poster.charId, people)
  if (!shot || (shot.tier !== 'everyday' && !withinFeedLimit(scene, genderOf(poster)))) return null
  const file = await reservePostPhotoName(poster.charId)
  return file ? { shot, file, companions, sceneShot } : null
}

export { RENDER_PATIENCE_MS } from './photoRedraw'

/**
 * What tells BunnyBot a contact posted, handed in by the feed with each post it holds. Kept from
 * the last one, since a post held over a reload comes out with nobody left to hand it in.
 */
let nudgeOf: ((charId: string) => void) | null = null

/**
 * Files the post held: in her feed and in the save from now on, and on nobody's screen until
 * {@link startHeldPostPhoto} has drawn its picture — whenever the reader next commits to
 * something, in this slot or a later one.
 */
export function holdPostPhoto(
  _charId: string,
  written: SocialPost,
  prepared: PreparedPostPhoto,
  nudge: (charId: string) => void
): SocialPost {
  nudgeOf = nudge
  const { tier, scene } = prepared.shot
  return postPhoto.with(written, {
    tier,
    scene,
    file: prepared.file,
    held: true,
    ...(prepared.sceneShot ? { sceneShot: prepared.sceneShot } : {}),
    ...(prepared.companions ? { companions: prepared.companions } : {})
  })
}

/**
 * The posts whose picture is being drawn right now, by playthrough and post. A post stays in it
 * until its render answers, however late — a timed-out post is out, but its picture may still
 * be on its way, and a second render of the same name would race it.
 */
const drawing = new Set<string>()

/**
 * The renders already started, as one chain: each waits for the one before it (or for its
 * patience to run out), so two pictures are never asked for at once.
 */
let chain: Promise<void> = Promise.resolve()

/** The posts queued behind the render in progress, so a second call does not queue them twice. */
const queued = new Set<string>()

function keyOf(playthroughId: string, postId: string): string {
  return `${playthroughId}:${postId}`
}

/** One post's picture as it stands, or null where the post or its picture has gone. */
function photoOf(charId: string, postId: string): ChatPhoto | null {
  const post = photoGame().charInfo[charId]?.feed?.find((one) => one.id === postId)
  return post ? postPhoto.read(post) : null
}

/**
 * Sets the picture on a post, and brings the post out if it was held. A post coming out is the
 * moment BunnyBot may say so — there was nothing to be notified about until now.
 */
function settle(charId: string, postId: string, photo: ChatPhoto): void {
  const before = photoOf(charId, postId)
  if (!before) return
  const changed = setFeedPostPhoto(
    charId,
    postId,
    before.held ? { ...photo, outAt: Date.now() } : photo
  )
  if (!changed.ok) return
  if (before.held) {
    const flags = photoGame().charInfo[charId]?.flags
    if (flags?.gaveContactInfo && !flags.blocked) nudgeOf?.(charId)
  }
  // The post changed after the slot save was written, so it goes to disk on its own.
  savePhotoState()
}

/**
 * Draws one post's picture, and answers when it is done or has run out of patience — whichever
 * comes first, so one render that never answers does not hold up every post behind it.
 *
 * Nothing is dropped here. A picture that lands fills the frame; one that fails, or does not
 * answer in time, leaves the post out with a frame that says so and a reroll on it. The name was
 * reserved when the post was written, so a picture that lands after its post gave up on it
 * still finds its frame.
 */
async function drawPostPhoto(charId: string, postId: string): Promise<void> {
  const game = photoGame()
  const playthroughId = game.playthroughId
  const character = game.characters[charId]
  const photo = photoOf(charId, postId)
  if (!playthroughId || !character || !photo?.file || !photo.scene) return
  const key = keyOf(playthroughId, postId)
  if (drawing.has(key)) return
  const { tier, scene, file, sceneShot, pending: _pending, held: _held, failed: _failed, ...rest } = photo
  const drawn: ChatPhoto = { ...rest, tier, scene, file, ...(sceneShot ? { sceneShot } : {}) }
  const companions = photoPeople(photoCompanionIds(photo), id => photoCompanion(photo, id, key => game.characters[key]))
  const live = (): boolean =>
    photoGame().playthroughId === playthroughId && photoGame().run === game.run

  // A render can finish after the save that was waiting on it was written: the picture is on disk
  // and the save still says held. Found, it only has to be let out.
  const landed = await photoInvoke('landed', [playthroughId, charId, file])
  if (!live()) return
  if (landed.ok && landed.data) {
    settle(charId, postId, drawn)
    console.log(`[feed] ${character.firstName}'s picture was already drawn: ${file}`)
    return
  }

  drawing.add(key)
  const render = renderPhoto(playthroughId, character, tier, scene, file, companions, undefined, sceneShot)
    .catch((error: unknown) => ({
      ok: false as const,
      error: { code: 'PHOTO_THREW', message: String(error) }
    }))
    .then((result) => {
      drawing.delete(key)
      // The save may have moved on under a render: a picture from a playthrough the player has
      // left belongs to nothing.
      if (!live()) return
      if (result.ok) {
        settle(charId, postId, drawn)
        console.log(`[feed] ${character.firstName} posted ${file}`)
        return
      }
      console.warn(
        `[feed] a post's picture failed, so the post goes up without it: ${result.error.code}`,
        result.error.message
      )
      settle(charId, postId, { ...drawn, failed: true })
    })

  let timer: ReturnType<typeof setTimeout> | undefined
  const patience = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      // Only a post still waiting: one the render has answered for already is left as it is.
      const now = photoOf(charId, postId)
      if (live() && (now?.held || now?.pending)) {
        console.warn(`[feed] a post's picture has not answered in time, so it goes up without it`)
        settle(charId, postId, { ...drawn, failed: true })
      }
      resolve()
    }, RENDER_PATIENCE_MS)
  })
  await Promise.race([render, patience])
  clearTimeout(timer)
}

/** Queues one post's picture behind every render already asked for. */
function enqueue(charId: string, postId: string): void {
  chain = chain.then(async () => {
    try {
      await drawPostPhoto(charId, postId)
    } catch (error) {
      // One post, not the queue: the renders behind it still get drawn.
      console.warn("[feed] a post's picture threw:", error)
    }
  })
}

/**
 * Starts every held post's picture, oldest first. Called as the reader commits to an action,
 * which is every turn of a scene as well as the first, and so as often as he likes: a post
 * already queued or being drawn is not queued again.
 *
 * Why they wait for that rather than starting as the slot opens: a render is half a minute of the
 * machine, and the reader spends the start of a slot on the map deciding where to go. Held until
 * he commits to something, they run underneath the scene he committed to — and the posts are on
 * the feed by the time he is free to look at them. Read off the save rather than a list kept
 * here, so a post held over a reload or into the next slot is picked up the same way.
 */
export function startHeldPostPhoto(): void {
  const game = photoGame()
  const playthroughId = game.playthroughId
  if (!playthroughId) return
  // Photos switched off: every held post stays held, in the save and off the feed, and is drawn
  // the first time the reader commits to something after they are switched back on.
  if (!canSendPhotos()) return
  const held = Object.entries(game.charInfo).flatMap(([charId, info]) =>
    (info?.feed ?? [])
      .filter(post => {
        const photo = postPhoto.read(post)
        return photo?.held
      })
      .map((post) => ({ charId, post }))
  )
  held.sort((a, b) => a.post.date - b.post.date || a.post.time - b.post.time)
  for (const { charId, post } of held) {
    const key = keyOf(playthroughId, post.id)
    if (drawing.has(key) || queued.has(key)) continue
    queued.add(key)
    enqueue(charId, post.id)
    chain = chain.finally(() => queued.delete(key))
  }
}

/**
 * Draws a failed post's picture again, from the scene and the name it already has: no model call,
 * and the post keeps every word it had. The frame waits while it draws. Where the first render
 * is in fact still going, the frame only waits for it rather than asking for a second.
 */
export function rerollPostPhoto(charId: string, postId: string): void {
  const game = photoGame()
  const photo = photoOf(charId, postId)
  if (!game.playthroughId || !photo?.file || !photo.scene || !canSendPhotos()) return
  const { failed: _failed, outAt, ...retry } = photo
  setFeedPostPhoto(charId, postId, { ...retry, pending: true, ...(photo.sceneShot && outAt ? { outAt } : {}) })
  if (drawing.has(keyOf(game.playthroughId, postId))) return
  enqueue(charId, postId)
}

/** Gives one landed photo's redraw access to its post and save. */
export async function redrawPostPhoto(
  charId: string,
  postId: string,
  options: PhotoRenderOptions
): Promise<void> {
  const game = photoGame()
  const playthroughId = game.playthroughId
  const character = game.characters[charId]
  if (!playthroughId || !character || !canSendPhotos()) return
  const photo = photoOf(charId, postId)
  await redrawPhoto(
    {
      playthroughId,
      character,
      companions: photoPeople(photoCompanionIds(photo), id => photoCompanion(photo, id, key => game.characters[key])),
      read: () => photoOf(charId, postId),
      live: () => {
        const now = photoGame()
        return now.playthroughId === playthroughId && now.run === game.run
      },
      inSave: () => photoNamesInSave(charId)
    },
    options
  )
}
