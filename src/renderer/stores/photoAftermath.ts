import {
  characterInfo, conversation, currentRun, isFeedContact, runStale, sendLateText, type SlotSettled
} from '@vx/modkit/renderer'
import { charKeyOf, readerGenderOf, type Character } from '@vx/modkit/shared'
import {
  aftermathCandidates, aftermathFramings, aftermathParting, checkAftermathPhoto, type AftermathPhotoCall,
  type AftermathStay
} from '../../shared/photoAftermath'
import { genderOf } from '../../shared/photoGender'
import { playerLookFilled } from '../../shared/photoPlayerLook'
import {
  SCENE_READER_KEY, scenePhotoReader, sceneReaderPerson, type ScenePhotoShot
} from '../../shared/photoScene'
import type { ChatPhoto } from '../../shared/photoTypes'
import { canSendPhotos, noExplicitPhotos, photoNamesInSave, savePhotoState, setMessagePhoto } from './localPhotoStore'
import { currentPhotoConfiguration } from './photoConfiguration'
import { photoGame } from './photoGame'
import { photoInvoke } from './photoInvoke'
import { loadPlayerLook } from './photoPortrait'
import { currentPhotoPpmState } from './photoPpm'
import { sceneRoster } from './photoScene'
import { tellAboutDmPhotos } from './photoTipDelivery'
import { renderPhoto } from './photoWebp'

const requested = new WeakMap<object, Set<string>>()

/**
 * Who stayed the night and where, as a mod that keeps stay-overs writes it on the ledger: the
 * girl he stayed with, any others, and his room or hers. Null where nobody stayed.
 */
function stayOf(ledger: SlotSettled['ledger'], cast: readonly Character[]): AftermathStay | null {
  const { stayedOverWith, alsoStayedOver, stayedOverIn } = (ledger ?? {}) as Record<string, unknown>
  if (stayedOverIn !== 'hisRoom' && stayedOverIn !== 'herRoom') return null
  const idOf = (key: unknown): string | undefined =>
    cast.find(person => charKeyOf(person.firstName, person.lastName) === key)?.charId
  const first = idOf(stayedOverWith)
  if (!first) return null
  const others = (Array.isArray(alsoStayedOver) ? alsoStayedOver : [alsoStayedOver])
    .map(idOf).filter((id): id is string => Boolean(id) && id !== first)
  return { stayed: [first, ...others], host: stayedOverIn === 'herRoom' ? first : null }
}

/**
 * After a night or time together, she texts him a picture of it. Asked once per slot, beside the
 * after-scene photo and independent of it. The picture is drawn before anything is sent: her
 * texts go out only once it has landed, so a failed draw sends nothing.
 */
export function requestAftermathPhoto({ before, ledger, closingCast }: SlotSettled): void {
  if (!closingCast.length || !before.playthroughId || !canSendPhotos()) return
  const summary = before.sceneSummary?.trim() || ledger?.summary?.trim()
  if (!summary) return
  const { date, time, playthroughId } = before
  const cast = closingCast.map(person => {
    const flags = characterInfo(person.charId)?.flags
    return {
      charId: person.charId,
      charKey: charKeyOf(person.firstName, person.lastName),
      partner: Boolean(flags?.isLover || flags?.benefits || flags?.hadSex)
    }
  })
  const charIds = aftermathCandidates({ acts: ledger?.acts, cast, night: time === 1 })
  // Only somebody who could text him is asked.
  const senders = closingCast.filter(person =>
    charIds.includes(person.charId) && isFeedContact(characterInfo(person.charId)))
  if (!senders.length) return
  const run = currentRun()
  const slot = `${date}:${time}`
  const slots = requested.get(run) ?? new Set<string>()
  if (slots.has(slot)) return
  slots.add(slot)
  requested.set(run, slots)

  const stay = stayOf(ledger, closingCast)
  const game = photoGame()
  const live = currentPhotoConfiguration()
  const config = live?.settings
  // The engine that draws, which falls back to SDXL when an Anima model is missing.
  const engine = live?.engine ?? 'sdxl'
  void (async () => {
    const lookResult = config?.[engine].readerInScenePhotos ? await loadPlayerLook(playthroughId) : null
    if (runStale(run) || !canSendPhotos()) return
    const look = lookResult?.ok ? lookResult.data : null
    const gender = readerGenderOf(game.readerPronouns) ?? look?.drawAs
    const readerDrawn = Boolean(look && gender && playerLookFilled(look))
    const call: AftermathPhotoCall = {
      engine,
      summary,
      candidates: sceneRoster(senders, game),
      reader: { names: ['the reader', game.readerName], ...(gender ? { gender } : {}) },
      readerDrawn,
      framings: aftermathFramings(engine, readerDrawn, currentPhotoPpmState() === 'installed'),
      ceiling: noExplicitPhotos() ? 'suggestive' : 'explicit',
      night: stay !== null,
      partings: Object.fromEntries(senders.map(person => [person.charId, aftermathParting(
        { charId: person.charId, firstName: person.firstName, gender: genderOf(person) },
        closingCast.map(one => ({ charId: one.charId, firstName: one.firstName, gender: genderOf(one) })),
        stay, time === 1
      )]))
    }
    const answer = await photoInvoke('aftermathPhoto', [call])
    if (!answer.ok || runStale(run) || !canSendPhotos()) return
    // What was allowed may have narrowed while the model answered.
    const picked = checkAftermathPhoto(answer.data, {
      ...call,
      ceiling: noExplicitPhotos() ? 'suggestive' : call.ceiling,
      framings: call.framings.filter(framing => engine === 'anima' || framing !== 'together' ||
        currentPhotoPpmState() === 'installed')
    })
    if (!picked) return
    const live = photoGame()
    const sender = live.characters[picked.sender]
    if (!sender || !isFeedContact(live.charInfo[picked.sender])) return
    // Her invitation still standing holds her texts back, so the picture they carry is not drawn.
    if (conversation(picked.sender)?.pendingHangout) return
    const together = picked.framing === 'together'
    const reader = together && look && gender
      ? scenePhotoReader(game.readerName, gender, look, engine, picked.readerClothes, picked.tier === 'explicit')
      : undefined
    if (together && !reader) return
    // Each person with their own action where the answer gave them, else the one moment for all.
    const people = picked.people?.map(person => ({
      key: person.key, description: person.action,
      ...(person.position ? { position: person.position } : {}),
      ...(person.lookingAt ? { lookingAt: person.lookingAt } : {})
    })) ?? [
      { key: sender.charId, description: picked.moment },
      ...(together ? [{ key: SCENE_READER_KEY, description: picked.moment }] : [])
    ]
    // Everyone else in it, in the answer's order: the reader, or a character who shared the night.
    const others = people.filter(person => person.key !== sender.charId).map(person => person.key)
    const companions = others.map(key => key === SCENE_READER_KEY ? reader && sceneReaderPerson(reader) : live.characters[key])
    if (companions.some(person => !person)) return
    const shot: ScenePhotoShot = {
      engine,
      framing: picked.framing,
      people: [people.find(person => person.key === sender.charId)!, ...people.filter(person => person.key !== sender.charId)],
      ...(reader ? { reader } : {}),
      ...(picked.people ? { place: picked.moment, poster: sender.charId } : {}),
      ...(picked.frame ? { frame: picked.frame } : {}),
      ...(picked.shot ? { shot: picked.shot } : {})
    }

    const named = await photoInvoke('reserveName', [playthroughId, sender, photoNamesInSave(sender.charId)])
    if (!named.ok) {
      console.warn(`[photo] no name for an aftermath photo: ${named.error.code}`, named.error.message)
      return
    }
    const file = named.data
    let attached = false
    try {
      if (runStale(run) || !canSendPhotos()) return
      const drawn = await renderPhoto(playthroughId, sender, picked.tier, picked.moment, file,
        companions.filter(person => person !== undefined), undefined, shot)
      if (!drawn.ok) {
        console.warn(`[photo] an aftermath photo failed, so nothing is sent: ${drawn.error.code}`, drawn.error.message)
        return
      }
      if (runStale(run) || !canSendPhotos()) return
      // The texts belong to the slot that followed the night; a render that outlasts it is dropped.
      const now = photoGame()
      if (now.date !== game.date || now.time !== game.time) {
        console.warn(`[photo] ${sender.firstName}'s aftermath photo finished after its slot, so it is dropped: ${file}`)
        return
      }
      const last = sendLateText(sender.charId, picked.texts, { run }).at(-1)
      if (!last) {
        console.warn(`[photo] ${sender.firstName}'s aftermath photo could not be sent, so it is dropped: ${file}`)
        return
      }
      const photo: ChatPhoto = {
        tier: picked.tier,
        scene: picked.moment,
        file,
        ...(others.length ? { companions: others } : {}),
        sceneShot: shot
      }
      attached = setMessagePhoto(sender.charId, last, photo, { run }).ok
      if (!attached) return
      console.log(`[dm] ${sender.firstName} texted you a photo after ${time === 1 ? 'the night' : 'your time together'}: ${file}`)
      tellAboutDmPhotos(sender.firstName, genderOf(sender))
      savePhotoState()
    } finally {
      if (!attached) {
        void photoInvoke('drop', [playthroughId, sender.charId, file])
          .catch(error => console.warn('[photo] could not drop an unsent aftermath photo:', error))
      }
    }
  })().catch(error => console.warn('[photo] the aftermath photo failed:', error))
}
