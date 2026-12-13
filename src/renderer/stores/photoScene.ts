import {
  characterInfo, currentRun, fileLatePost, ownsPostComments, promptFields, promptLines, runStale, type SlotSettled
} from '@vx/modkit/renderer'
import {
  affectionFor, areNpcFriends, charKeyOf, dispositionOf, npcPairOf, readerGenderOf, relationshipTagOf, type Character, type TimeSlot
} from '@vx/modkit/shared'
import { ANIMA_GROUP_MAX } from '../../shared/photoSettings'
import { genderOf } from '../../shared/photoGender'
import {
  checkScenePhoto, sceneGroupKey, SCENE_READER_KEY, scenePhotoReader, sceneReaderHandle, sceneReaderPerson,
  type ScenePhotoCall, type ScenePhotoRosterPerson
} from '../../shared/photoScene'
import { photoGame } from './photoGame'
import { groupsOnCooldown } from './photoGroup'
import { canSendPhotos, savePhotoState } from './localPhotoStore'
import { prepareScenePostPhoto, startHeldPostPhoto, type PreparedPostPhoto } from './photoPost'
import { photoInvoke } from './photoInvoke'
import { currentPhotoConfiguration } from './photoConfiguration'
import { currentPhotoPpmState } from './photoPpm'
import { playerLookFilled } from '../../shared/photoPlayerLook'
import { loadPlayerLook } from './photoPortrait'
import { postPhoto } from './photoRecords'
import { PHOTO_FEATURE_ID } from '../../shared/photoDefinition'
import { POST_PHOTO_SCHEMA_FIELD, postCommentLines, postPhotoLines } from '../prompts/photoBrief'

type SceneFiling = { date: number; time: TimeSlot; prepared: PreparedPostPhoto }

/** Only a post passed to fileLatePost by this store carries a scene picture. */
export const sceneFilings = new WeakMap<object, SceneFiling>()
const requested = new WeakMap<object, Set<string>>()
const filingGroups = new WeakMap<object, Set<string>>()

/** Each person's roster entry: names, look, clothes and how they stand with the reader and each other. */
export function sceneRoster(cast: readonly Character[], game: ReturnType<typeof photoGame>): ScenePhotoCall['roster'] {
  return Object.fromEntries(cast.map(person => {
    const id = person.charId
    const info = characterInfo(id)
    const relationships = Object.fromEntries(cast.filter(other => other.charId !== id).map(other => {
      const pair = npcPairOf(game.npcRelationships, id, other.charId)
      const relation = pair?.dating !== undefined ? 'partners'
        : areNpcFriends(game.npcRelationships, id, other.charId) ? 'friends'
        : pair?.ended !== undefined ? 'exes'
        : (pair?.affinity ?? 0) < 0 ? 'rivals' : 'acquaintances or just met'
      return [other.charId, relation]
    }))
    const entry: ScenePhotoRosterPerson = {
      firstName: person.firstName,
      lastName: person.lastName,
      gender: genderOf(person),
      handle: info?.handle,
      look: person.baseAppearance,
      clothes: person.outfit,
      toReader: info?.flags.isLover ? 'partner'
        : info?.brokeUpOn !== undefined ? 'ex'
        : info ? relationshipTagOf(info.flags, affectionFor(info, game.date, person)) : undefined,
      relationships
    }
    return [id, entry]
  }))
}

/** Whether a character is at least friends with the reader: a partner, or friendly or closer and not an ex. */
function readerFriend(person: Character, game: ReturnType<typeof photoGame>): boolean {
  const info = characterInfo(person.charId)
  if (!info) return false
  if (info.flags.isLover) return true
  if (info.brokeUpOn !== undefined) return false
  return ['friendly', 'trusted', 'devoted'].includes(dispositionOf(affectionFor(info, game.date, person)))
}

/**
 * The replies the scene's post asks for, as the mod drawing comments asks the slot's posts for
 * them, told that anyone in the scene may write it; none when no mod draws comments. Photo's own
 * picture lines are about the slot's posts and are left out.
 */
function sceneComments(posters: readonly Character[]): ScenePhotoCall['comments'] {
  if (ownsPostComments(PHOTO_FEATURE_ID)) {
    return { lines: postCommentLines(true), field: POST_PHOTO_SCHEMA_FIELD.comments }
  }
  const field = promptFields('slot-posts').comments
  if (!field) return
  const own = new Set([...postPhotoLines(true), ...postPhotoLines(false), ...postCommentLines(true), ...postCommentLines(false)])
  return { lines: promptLines('slot-posts', { posters }).filter(line => !own.has(line)), field }
}

export function requestScenePhoto({ before, ledger, closingCast }: SlotSettled): void {
  if (!closingCast.length || !before.playthroughId || !canSendPhotos()) return
  const summary = before.sceneSummary?.trim() || ledger?.summary?.trim()
  if (!summary) return
  const run = currentRun()
  const game = photoGame()
  const { date, time, playthroughId } = before
  const slot = `${date}:${time}`
  const slots = requested.get(run) ?? new Set<string>()
  if (slots.has(slot)) return
  if (Object.values(game.charInfo).some(info => (info.feed ?? []).some(post =>
    post.date === date && post.time === time && postPhoto.read(post)?.sceneShot
  ))) return
  slots.add(slot)
  requested.set(run, slots)

  const live = currentPhotoConfiguration()
  const config = live?.settings
  // The engine that draws, which falls back to SDXL when an Anima model is missing.
  const engine = live?.engine ?? 'sdxl'
  const call: ScenePhotoCall = {
    engine,
    limit: engine === 'anima' ? ANIMA_GROUP_MAX : currentPhotoPpmState() === 'installed' ? 2 : 1,
    summary,
    roster: sceneRoster(closingCast, game),
    cooldown: groupsOnCooldown(game, date)
  }
  // A PE class has everyone in their PE kit, which the model is shown as their clothes.
  if (before.sceneClass && before.classes[before.sceneClass]?.category === 'pe') {
    call.classOutfit = 'pe'
    call.roster = Object.fromEntries(Object.entries(call.roster).map(([id, entry]) => {
      const kit = closingCast.find(person => person.charId === id)?.peOutfit
      return [id, kit?.length ? { ...entry, clothes: kit } : entry]
    }))
  }
  const readerPosters = closingCast.filter(person => readerFriend(person, game)).map(person => person.charId)
  const comments = sceneComments(closingCast)
  if (comments) call.comments = comments
  void (async () => {
    const lookResult = config?.[engine].readerInScenePhotos && readerPosters.length && (engine === 'anima' || call.limit === 2)
      ? await loadPlayerLook(playthroughId)
      : null
    if (runStale(run) || !canSendPhotos()) return
    // A look never filled in draws nobody in particular, so the reader stays out of the picture.
    const look = lookResult?.ok && lookResult.data && playerLookFilled(lookResult.data) ? lookResult.data : null
    const gender = readerGenderOf(game.readerPronouns) ?? look?.drawAs
    const reader = look && gender ? scenePhotoReader(game.readerName, gender, look, engine) : null
    if (reader) {
      const person = sceneReaderPerson(reader)
      call.roster = {
        ...call.roster,
        [SCENE_READER_KEY]: {
          firstName: reader.name, names: ['the reader', reader.name], reader: true,
          gender: reader.gender, handle: `@${sceneReaderHandle(reader.name)}`,
          look: person.baseAppearance, clothes: []
        }
      }
      call.readerPosters = readerPosters
    }
    const answer = await photoInvoke('scenePhoto', [call])
    if (!answer.ok || runStale(run) || !canSendPhotos()) return
    const live = photoGame()
    const picked = checkScenePhoto(answer.data, {
      ...call, cooldown: groupsOnCooldown(live, date),
      limit: call.engine === 'sdxl' && currentPhotoPpmState() !== 'installed' ? 1 : call.limit
    })
    if (!picked) return
    if (call.classOutfit) picked.shot.classOutfit = call.classOutfit
    if (reader && look && picked.shot.people.some(person => person.key === SCENE_READER_KEY)) {
      picked.shot.reader = scenePhotoReader(reader.name, reader.gender, look, engine, picked.readerClothes)
    }
    const poster = live.characters[picked.poster]
    if (!poster) return
    const pictured = picked.shot.people.map(person =>
      person.key === SCENE_READER_KEY ? 'you' : live.characters[person.key]?.firstName ?? person.key)
    console.log(`[photo] ${poster.firstName}'s scene photo this slot (${picked.shot.shot ?? 'candid'}): ${pictured.join(', ')}`)
    // The poster is of the group whether in the picture or taking it.
    const group = [...new Set([picked.poster, ...picked.shot.people.map(person => person.key)])]
    const key = sceneGroupKey(group)
    const groups = filingGroups.get(run) ?? new Set<string>()
    if (group.length > 1 && groups.has(key)) return
    filingGroups.set(run, groups)
    if (group.length > 1) groups.add(key)
    try {
      const prepared = await prepareScenePostPhoto(poster, picked.shot)
      if (!prepared || runStale(run) || !canSendPhotos()) return
      // The comments are filed by the mod drawing them; "image" tells it the post has a picture.
      const post = {
        char: charKeyOf(poster.firstName, poster.lastName),
        text: picked.caption,
        image: picked.shot.place || 'a photo from the scene',
        ...(picked.comments ? { comments: picked.comments } : {})
      }
      sceneFilings.set(post, { date, time, prepared })
      await fileLatePost(post)
      if (runStale(run)) return
      savePhotoState()
      startHeldPostPhoto()
    } finally {
      groups.delete(key)
    }
  })().catch(error => console.warn('[photo] the after-scene photo failed:', error))
}
