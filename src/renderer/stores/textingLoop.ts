import { currentStorySnapshot } from './storyMemory'
import { BREAKTHROUGH_MOD } from '@shared/breakthrough'
import { chatClockOf, heldReplyShown, messageShown, shownConversation, shownMessages, unreadAfterOpening, type ChatClock } from '@shared/chatVisibility'
import { textingClockOf } from '@shared/textingClock'
/**
 * The Bunnyboard texting loop (the game loop's little sibling): sends the player's texts, streams
 * the character's replies into the conversation, evaluates friend requests at slot boundaries, and
 * turns an agreed hangout into a real scene.
 */

import { formatDateBanner, idleReplyUntil, nextSlot, prevSlot, shiftWeekdayOf, weekendSaturdayOf } from '../prompts/gameDate'
import { TEXT_REGENERATION_MOD, latestTextReply, beforeTextReply, textReplyFingerprint, checkedTextReplacement, replaceTextReply } from '@shared/textRegeneration'
import { OUTGOING_PHOTO_DESCRIPTION_LIMIT, type Result, type OutgoingPhoto } from '@shared/types'
import { currentRun, invoke, saveChanges } from '@vx/modkit/renderer'
import { bytesToBase64 } from '@shared/base64'
import { isWebBuild } from '../platform'
import { modIsOn } from './modsStore'
import type {
  CalendarEvent,
  CharInfo,
  EventCancellation,
  EverydayAsk,
  InviteKind,
  Occasion
} from '@shared/types'
import { gpaOf, gradedCourses, kindOf } from '@shared/academics'
import {
  HOTEL_LOCATION,
  isLocationOpen,
  LOCATIONS,
  LOWRISE_LOCATION,
  NARRATIVE_LOCATIONS
} from '@shared/locations'
import { hasTrait } from '@shared/traits'
import { isRainedOut, weatherAt } from '@shared/weather'
import { genderOf, pronounsOf } from '@shared/gender'
import {
  affectionFor,
  contactInfoLine,
  dispositionOf,
  emptyFlags,
  ghostedDesc,
  ignoredTextDesc,
  ignoredVentDesc,
  isPositive,
  isTrusted,
  turnedDownDesc
} from '@shared/relationship'
import { requestAcceptChance } from '@shared/feed'
import {
  crushAskedOf,
  isFreeToDate,
  npcCrushesOf,
  npcFriendsOf,
  npcPairOf,
  withCrushAsked,
  type NpcAdviceOutcome,
  type NpcCouple,
  type NpcRelationshipMap,
  type NpcSlotOverlay
} from '@shared/npcRelationships'
import { readerBlockOf } from '../prompts/setting'
import { classRostersOf, courseStandingOf, examDateOf } from '../prompts/classProgress'
import { memoryBudgetsOf, secretBudgetOf } from '@shared/settingsRules'
import { useSettingsStore } from './settingsStore'
import {
  bossChatIdOf,
  globalSlotOf,
  isBossChat,
  bossMessageOf,
  jobDefOf,
  shiftSlotOf,
  slotFromId,
  type JobMessageKind
} from '@shared/jobs'
import {
  isVenusChat,
  venusColdTipTexts,
  venusGradeReport,
  venusJobIntroTexts,
  venusMessagesDue,
  VENUS_CHAT_ID,
  VENUS_GRADES_ASK,
  type VenusMessage
} from '../prompts/venus'
import {
  bunnybotAlsoDue,
  bunnybotContactTexts,
  bunnybotHauntRevealTexts,
  bunnybotInvitationText,
  bunnybotMessagesDue,
  bunnybotTwoTimingText,
  BUNNYBOT_ALSO_TEXT,
  BUNNYBOT_CHAT_ID,
  FRIENDS_INTRO_SLOT,
  isBunnybotChat,
  SHOP_UNLOCK_ID,
  type BunnybotMessage
} from '../prompts/bunnybot'
import { isGraduationSlot } from '../prompts/graduation'
import { isTutorialSlot } from '../prompts/introScript'
import { coldStageAt, isSymptomatic } from '@shared/colds'
import {
  buildHangoutClassifierPrompt,
  normalizeHangout,
  type HangoutClassifierState,
  type HangoutVerdict
} from '../prompts/hangoutClassifierPrompt'
import { buildTextingPrompt, unansweredReachOuts } from '../prompts/textingPrompt'
import { upcomingPlanLines } from '../prompts/upcomingPlans'
import {
  charKeyOf,
  READER_SPEAKER,
  type Character,
  type ChatMessage,
  type ChatSender,
  type Conversation,
  type ConversationAdvice,
  type LoveText,
  type OwedReply,
  type SlotOpening,
  type SlotIntroResponse,
  type TextingResponse,
  type TimeSlot
} from '@shared/types'
import { useBunnyboardStore } from './bunnyboardStore'
import { knownWhereabouts } from './whereabouts'
import { useGameStore } from './gameStore'
import { dropHeldReply, heldMeetupAtLanding, heldMeetupOf, heldReplyDueAt, owedTexts, rollsOwedReply } from '@shared/heldReplies'
import { threadStartedBy, waitingText } from '@shared/textingThread'
import { acceptLine, afterDmReply, afterReachOut, asleepNow, dmReplyLead, hangoutCheck, ownMeetupAsks, readerBooked, textWhileBusy, promptTextEdits } from '../mods/hooks'
import { INCOMING_TEXTS, OUTGOING_IMAGE_STORAGE_MOD } from '@shared/modEntries/incoming-texts'
import { lorebookNow } from './lorebookStore'
import { prefetchHangoutScene, startHangoutScene } from './loop/hooks'
import { runStale } from './loop/state'
import { createRetryGate } from './retryGate'
import { createDmLeadReader, createTextExtractor } from './textingStream'
import { BOT_REPLY_MS, createTypingPacer, typingDelayFor, type TypingPacer } from './textingPace'
import {
  agesNow,
  charAwayNow,
  charBusyNow,
  charCommitmentAt,
  charHiddenLocationNow,
  charJobNow,
  charOverlayGroupNow,
  charStandingHauntAt,
  charStandingHauntNow,
  charUnavailableNow,
  homecomingVisitorNow,
  isHomebound,
  playerClassNow,
  shiftNow
} from './timetable'
import { isMoodLustful } from '../prompts/moods'
import { sendsSpringBreakNotice } from '../prompts/springBreak'
import { outingOccasionAt, placeClosedOn } from '../prompts/occasions'
import type { HangoutInvite } from '../prompts/slotIntroPrompt'
import {
  askChanceOf,
  askCooldownOver,
  declineCooldownSlots,
  drawOccasionAsker,
  everydayRoundOf,
  lastInviteSlotOf,
  lastReachOutSlotOf,
  lastTextSlotOf,
  reachOutChanceOf,
  reachOutGapSlots,
  rollHangoutInvite,
  rollLoveText,
  rollSlotAskers,
  rollSlotReachOut,
  slotAskMultiplier,
  ASK_QUIET_SLOTS,
  REACH_OUT_QUIET_SLOTS,
  STUDY_LEAD_DAYS,
  type LoveTextCandidate,
  type OccasionAskCandidate,
  type SlotAskCandidate,
  type StudyExam
} from './slotAskers'
import { isFeedContact } from './feedView'
import type { NpcCompanions } from '../prompts/npcRelationship'

/** Who is with `charId` this slot, as the sentence naming them reads. */
function companionsOf(charId: string, at: ChatClock): NpcCompanions {
  const game = useGameStore.getState()
  const group = charOverlayGroupNow(charId, at.date, at.time)
  const knownNames: string[] = []
  let unknown = 0
  for (const member of group?.members ?? []) {
    if (member === charId) continue
    const character = game.characters[member]
    if (!character) continue
    if (game.charInfo[member]?.nameKnown) knownNames.push(character.firstName)
    else unknown++
  }
  return { knownNames, unknown }
}

/** One in-flight texting turn per conversation, keyed by charId. */
type TextFlight = { held?: ChatClock; abandoned: boolean; pacer: TypingPacer; abortLead: () => void }
const inFlight = new Map<string, TextFlight>()

/**
 * One failed reply turn per conversation, parked on the thread's Retry: the identical
 * request to re-send, the pre-send snapshot the classifier reads, the texts landed, the error
 * bubble the failure posted, which every resend takes back down, and the failure's code.
 */
const failedTurns = new Map<
  string,
  {
    request: Parameters<typeof window.api.llm.completeTexting>[0]
    sent: ChatMessage | null
    conversation: Conversation | undefined
    released: number
    invited: Conversation['pendingHangout'] | null
    bubbleId: string
    code: string
    held?: ChatClock
  }
>()

/**
 * True when a scene owns the screen — the one test for "not free roam".
 * Pure, not a `getState()` reader, so the Bunnyboard can subscribe to it as a selector.
 */
export function sceneActiveOf(state: {
  busy: boolean
  sceneEnding?: boolean
  currentSceneTranscript: readonly unknown[]
  sceneSummary: string | null
  interlude?: unknown
}): boolean {
  return state.busy || Boolean(state.interlude && state.sceneEnding) || state.currentSceneTranscript.length > 0 || state.sceneSummary !== null
}

/**
 * True on the graduation epilogue, where the phone is read and never written. Pure, so the
 * Bunnyboard can subscribe to it.
 */
export function epilogueOf(state: { date: number; time: TimeSlot }): boolean {
  return !('interlude' in state && state.interlude) && isGraduationSlot(state.date, state.time)
}

/**
 * True once the scene has *said* something on screen — a step later than {@link sceneActiveOf},
 * which also counts the player's own logged action; an exam counts its summary instead of lines.
 */
export function sceneOnScreenOf(state: {
  currentSceneTranscript: readonly { speaker: string }[]
  sceneSummary: string | null
}): boolean {
  return (
    state.sceneSummary !== null ||
    state.currentSceneTranscript.some((line) => line.speaker !== READER_SPEAKER)
  )
}

/** Whether a blocked girl's thread has dropped off the Chats list. */
export function blockedThreadHidden(
  conversation: Conversation | undefined,
  blocked: boolean,
  date: number,
  time: TimeSlot,
  sceneActive: boolean
): boolean {
  if (!blocked) return false
  if (sceneActive) return true
  const last = conversation?.messages[conversation.messages.length - 1]
  if (!last) return true
  return last.date !== date || last.time !== time
}

/** A fresh message stamped with the in-game clock. */
function chatMessage(sender: ChatSender, text: string, error = false): ChatMessage {
  const game = useGameStore.getState()
  const message: ChatMessage = {
    id: crypto.randomUUID(),
    sender,
    text,
    date: game.date,
    time: game.time,
    ...(game.interlude?.now.clock === 'late-night' ? { late: true as const } : {})
  }
  if (error) message.error = true
  return message
}

/**
 * Whether the player is already looking at this conversation — the Chats list
 * or the thread itself. A message landing there needs no notification.
 */
function isViewing(charId: string): boolean {
  const ui = useBunnyboardStore.getState()
  if (!ui.open || ui.tab !== 'chats') return false
  // A contact page covers the whole stage, list and thread both.
  if (ui.pageCharId !== null) return false
  return ui.viewingCharId === null || ui.viewingCharId === charId
}

/** Appends an incoming message, lighting the badge unless the player is watching. */
function deliver(charId: string, message: ChatMessage): void {
  useGameStore.getState().appendChatMessage(charId, message, isViewing(charId) ? 0 : 1)
}

/**
 * The text a boss sends for `kind`, or null when this employer has no such text
 * — `holiday`, on everyone who does not close with the university.
 */
function bossText(jobId: string, kind: JobMessageKind): string | null {
  return bossMessageOf(jobDefOf(jobId), kind, useGameStore.getState().playerPronouns)
}

/** Posts one of the boss's canned texts into his thread. */
export function deliverBossMessage(jobId: string, kind: JobMessageKind): void {
  const text = bossText(jobId, kind)
  if (!text) return
  deliver(bossChatIdOf(jobId), chatMessage('contact', text))
}

/** Posts the player's side of a boss thread: the text a button sends. */
export function sendBossMessage(jobId: string, text: string): void {
  deliver(bossChatIdOf(jobId), chatMessage('player', text))
}

/** The boss answering something the player just sent him. */
export async function replyFromBoss(jobId: string, kind: JobMessageKind): Promise<void> {
  const text = bossText(jobId, kind)
  if (!text) return
  await typedBotReply(bossChatIdOf(jobId), text)
}

/** A bot's canned answer: a beat, the typing bubble for as long as the text would take, the text. */
async function typedBotReply(chatId: string, text: string): Promise<void> {
  const playthroughId = useGameStore.getState().playthroughId

  // Busy for the whole reply, its beat before the typing included, as her own turn is.
  useBunnyboardStore.getState().setTextBusy(chatId, true)
  try {
    await wait(BOT_REPLY_MS)
    if (useGameStore.getState().playthroughId !== playthroughId) return

    useBunnyboardStore.getState().setTyping(chatId, true)
    await wait(typingDelayFor(text))
    useBunnyboardStore.getState().setTyping(chatId, false)
    if (useGameStore.getState().playthroughId !== playthroughId) return

    deliver(chatId, chatMessage('contact', text))
  } finally {
    useBunnyboardStore.getState().setTextBusy(chatId, false)
  }
}

/**
 * Whether any thread is still settling — a reply out or typing, or a failed one parked on its
 * Retry. Read off the Bunnyboard store, so a view subscribed to it re-renders as one settles.
 */
export function textingUnsettled(): boolean {
  const { busyCharIds, typingCharIds, failedCharIds } = useBunnyboardStore.getState()
  return busyCharIds.some(id => !inFlight.get(id)?.held) || typingCharIds.length > 0 || failedCharIds.length > 0
}

/** One timer, awaited. */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Posts a bot's due messages: one bubble per authored text, all stamped with the slot the
 * announcement was owed in, with `onMessage` run before each message's texts.
 */
function deliverDue(
  chatId: string,
  due: readonly (VenusMessage | BunnybotMessage)[],
  onMessage?: (message: VenusMessage | BunnybotMessage) => void
): void {
  for (const message of due) {
    onMessage?.(message)
    for (const text of message.texts) {
      deliver(chatId, {
        id: crypto.randomUUID(),
        sender: 'contact',
        text,
        ...slotFromId(message.triggerSlot)
      })
    }
  }
}

/**
 * Posts every VenusBot announcement the clock has reached, at the slot boundary beside
 * the other notifications.
 */
export function deliverVenusMessages(): void {
  const game = useGameStore.getState()
  const currentSlot = globalSlotOf(game.date, game.time)
  const due = venusMessagesDue(
    game.playerFirstName,
    game.venusThrough,
    currentSlot,
    game.calendar.season,
    game.semesterIndex
  )

  deliverDue(VENUS_CHAT_ID, due)

  useGameStore.getState().advanceVenusThrough(currentSlot)
}

/**
 * Venus answering a schedule change the player just made — the one message it sends that
 * is not on the calendar.
 */
export function replyFromVenus(texts: readonly string[]): void {
  for (const text of texts) deliver(VENUS_CHAT_ID, chatMessage('contact', text))
}

/** The reader asking Venus for his grades, and her report typed back as of the moment he asked. */
export async function askVenusForGrades(): Promise<void> {
  const game = useGameStore.getState()
  const courses = gradedCourses(game.playerSchedule, game.classes)
  const report = venusGradeReport(
    gpaOf(game.classRecords, courses, game.transcript?.gradePoints),
    courses.map((entry) => ({
      name: entry.name,
      standing: courseStandingOf(
        entry,
        game.date,
        game.classRecords[entry.code],
        game.stats.brain,
        game.calendar
      )
    })),
    game.calendar.season
  )
  deliver(VENUS_CHAT_ID, chatMessage('player', VENUS_GRADES_ASK))
  await typedBotReply(VENUS_CHAT_ID, report)
}

/**
 * Venus pitching a part-time job, the first time the player opens a slot with nothing
 * timetabled in it.
 */
export function deliverVenusJobIntro(): void {
  const game = useGameStore.getState()
  if (game.venusJobIntroSent) return
  if (game.job !== null) return
  if (isTutorialSlot(game.date, game.time, game.semesterIndex)) return
  if (playerClassNow(game.date, game.time) !== null) return

  useGameStore.getState().markVenusJobIntroSent()
  for (const text of venusJobIntroTexts(game.playerFirstName)) {
    deliver(VENUS_CHAT_ID, chatMessage('contact', text))
  }
}

/**
 * Venus's health notice: sent once a playthrough, the first slot anybody on the roster or the
 * reader shows a cold, once the shop selling the medicine it points to is open. What it has
 * already said is the record of whether it has said this.
 */
export function deliverVenusColdTip(): void {
  const game = useGameStore.getState()
  if (!game.bunnyshopUnlocked) return

  const slot = globalSlotOf(game.date, game.time)
  const colds = [
    game.readerCold ?? undefined,
    ...game.chars.map((charId) => game.charInfo[charId]?.cold)
  ]
  if (!colds.some((cold) => isSymptomatic(coldStageAt(cold, slot)))) return

  const texts = venusColdTipTexts(game.playerFirstName)
  const spoken = game.bunnyboard.conversations[VENUS_CHAT_ID]?.messages ?? []
  if (spoken.some((message) => texts.includes(message.text))) return
  for (const text of texts) deliver(VENUS_CHAT_ID, chatMessage('contact', text))
}

/**
 * Posts every BunnyBot message the clock has reached — the twin of {@link
 * deliverVenusMessages}, watermark and stamping included.
 */
export function deliverBunnybotMessages(): void {
  const game = useGameStore.getState()
  const currentSlot = globalSlotOf(game.date, game.time)
  const due = bunnybotMessagesDue(
    game.playerFirstName,
    game.bunnybotThrough,
    currentSlot,
    game.stats
  )

  deliverDue(BUNNYBOT_CHAT_ID, due, (message) => {
    if (message.id === SHOP_UNLOCK_ID) useGameStore.getState().unlockBunnyshop()
  })

  useGameStore.getState().advanceBunnybotThrough(currentSlot)
  drainBunnybotDeferred()
}

/**
 * Posts the BunnyMap handovers that fired before BunnyBot introduced itself, once the
 * intro has been delivered.
 */
function drainBunnybotDeferred(): void {
  const game = useGameStore.getState()
  if (game.bunnybotThrough < FRIENDS_INTRO_SLOT || game.bunnybotDeferred.length === 0) return

  for (const handover of game.bunnybotDeferred) {
    const live = useGameStore.getState()
    if (handover === 'haunt') {
      if (live.bunnymapUnlocked) continue
      live.unlockBunnymap()
      deliverBunnybotNow(bunnybotHauntRevealTexts())
    } else {
      const granting = !live.bunnymapUnlocked
      if (granting) live.unlockBunnymap()
      deliverBunnybotNow(bunnybotContactTexts(granting))
    }
  }

  useGameStore.getState().clearBunnybotDeferred()
}

/**
 * BunnyBot saying something it was not owed to the calendar — the contact congratulation, the
 * haunt handover, a rumor's two edges, the two-timing tip.
 */
export function deliverBunnybotNow(texts: readonly string[]): void {
  const game = useGameStore.getState()
  const spoken = game.bunnyboard.conversations[BUNNYBOT_CHAT_ID]?.messages ?? []
  if (bunnybotAlsoDue(spoken[spoken.length - 1], game.date, game.time)) {
    deliver(BUNNYBOT_CHAT_ID, chatMessage('contact', BUNNYBOT_ALSO_TEXT))
  }
  for (const text of texts) deliver(BUNNYBOT_CHAT_ID, chatMessage('contact', text))
}

/**
 * BunnyBot's two-timing tip: sent once, the first time two characters have both kissed or
 * slept with him and neither has broken up with him.
 */
export function deliverBunnybotTwoTimingTip(): void {
  const game = useGameStore.getState()
  if (game.bunnybotTwoTimingTipSent) return

  const involved = game.chars.filter((charId) => {
    const flags = game.charInfo[charId]?.flags
    if (!flags) return false
    // A relationship that ended is not one of the two he is juggling.
    if (flags.brokenUp > 0) return false
    return flags.hasKissed || flags.hadSex
  })
  if (involved.length < 2) return

  useGameStore.getState().markBunnybotTwoTimingTipSent()
  deliverBunnybotNow([bunnybotTwoTimingText()])
}

/**
 * BunnyBot's invitation tip: sent once a playthrough, the first time somebody asks the reader
 * out by text. What it has already said is the record of whether it has said this.
 */
function deliverBunnybotInvitationTip(): void {
  const text = bunnybotInvitationText()
  const spoken = useGameStore.getState().bunnyboard.conversations[BUNNYBOT_CHAT_ID]?.messages ?? []
  if (spoken.some((message) => message.text === text)) return
  deliverBunnybotNow([text])
}

/** Sends one player text and requests the character's reply. */
export async function sendMessage(charId: string, text: string): Promise<void> {
  return sendText(charId, text, false)
}

/** A writing direction requests her texts without adding a player message. */
export async function sendIncomingMessage(charId: string, direction: string): Promise<void> {
  const game = useGameStore.getState()
  const ui = useBunnyboardStore.getState()
  const held = game.bunnyboard.conversations[charId]?.heldReply
  if (
    // Her written reply is still waiting, and anything she sends now would wait with it.
    (held && !held.opened) ||
    !modIsOn(INCOMING_TEXTS) || sceneActiveOf(game) || epilogueOf(game) ||
    charBusyNow(charId) || game.charInfo[charId]?.flags.blocked ||
    !game.bunnyboard.conversations[charId] || ui.armedHangout ||
    ui.busyCharIds.includes(charId) || failedTurns.has(charId)
  ) return
  return sendText(charId, direction, true)
}

/** Whether her class or shift shuts the composer; a mod can keep it open, and her answer then waits. */
function busyShut(charId: string): boolean {
  if (useGameStore.getState().interlude?.now.clock === 'late-night' || !charBusyNow(charId)) return false
  const commitment = charCommitmentAt(charId)
  return !(commitment && textWhileBusy({ charId, commitment }))
}

/** Checks the current thread before adding a reader-supplied photo. */
function photoThreadOpen(charId: string): boolean {
  const game = useGameStore.getState()
  const ui = useBunnyboardStore.getState()
  return modIsOn(INCOMING_TEXTS) && Boolean(game.playthroughId && game.characters[charId]) &&
    Boolean(game.bunnyboard.conversations[charId]) && !sceneActiveOf(game) && !epilogueOf(game) &&
    !busyShut(charId) && !game.charInfo[charId]?.flags.blocked && !ui.armedHangout &&
    !ui.busyCharIds.includes(charId) && !failedTurns.has(charId) && !inFlight.has(charId)
}

/** Sends a photo description or stores a local image and includes it in the first reply request. */
export async function sendOutgoingPhoto(
  charId: string, caption: string, attachment: string | File
): Promise<void> {
  const game = useGameStore.getState()
  if (!game.playthroughId || !photoThreadOpen(charId)) throw Error('This conversation is unavailable.')
  if (typeof attachment === 'string') {
    const description = attachment.trim()
    if (!description || description.length > OUTGOING_PHOTO_DESCRIPTION_LIMIT) {
      throw Error('Enter a photo description of up to 4,000 characters.')
    }
    void sendText(charId, caption, false, { kind: 'description', description })
    return
  }
  if (isWebBuild() || !modIsOn(OUTGOING_IMAGE_STORAGE_MOD)) throw Error('Image attachments require the desktop Photo mod.')
  const bytes = new Uint8Array(await attachment.arrayBuffer())
  const current = (): boolean => {
    const live = useGameStore.getState()
    return live.playthroughId === game.playthroughId && live.loads === game.loads &&
      live.date === game.date && live.time === game.time && photoThreadOpen(charId)
  }
  if (!current()) throw Error('The conversation changed. Try sending the image again.')
  const result = await invoke<{ file: string; data: string }>(
    OUTGOING_IMAGE_STORAGE_MOD, 'import-chat-photo', [game.playthroughId, charId, bytes]
  )
  if (!result.ok) throw Error(result.error.message)
  const { file, data } = result.data
  if (!current()) {
    await invoke(OUTGOING_IMAGE_STORAGE_MOD, 'drop', [game.playthroughId, charId, file])
    throw Error('The conversation changed. Try sending the image again.')
  }
  void sendText(charId, caption, false, { kind: 'image', file }, data)
}

/** Whether a mod has the contact away from the phone. */
export function contactIdle(charId: string): boolean {
  const game = useGameStore.getState()
  const { date, time } = textingClockOf(game)
  return asleepNow({ charId, date, time })
}

/** Supplies the opening's settled home contacts before any contact deliveries. */
export function prepareContactIdle(openingEvents: readonly CalendarEvent[]): void {
  const { date, time, events } = useGameStore.getState()
  const plans = [...events, ...openingEvents]
  const homeContacts = Object.freeze(knownWhereabouts(date, time).filter(({ charId, source, kind }) => {
    if (source !== 'told' || kind !== 'room' || charJobNow(charId, date, time) !== null) return false
    const host = charOverlayGroupNow(charId, date, time)?.host
    return (!host || host === charId) && !plannedWith(charId, date, time, plans)
  }).map(({ charId }) => charId))
  const opening = Object.freeze({ weekend: weekendSaturdayOf(date) !== null, homeContacts })
  for (const charId of homeContacts) asleepNow({ charId, date, time, opening })
}

/** Adds the player's message, if any, and starts the reply turn. */
async function sendText(
  charId: string, text: string, incoming: boolean, outgoingPhoto?: OutgoingPhoto, imageData?: string
): Promise<void> {
  const trimmed = text.trim()
  if ((!trimmed && !outgoingPhoto) || inFlight.has(charId)) return
  // No bot can be written for: their composers are buttons or nothing at all.
  if (isBossChat(charId) || isVenusChat(charId) || isBunnybotChat(charId)) return

  let game = useGameStore.getState()
  // Texting her anything settles an ignored invitation and answers one put away with No.
  const pending = game.bunnyboard.conversations[charId]?.pendingHangout
  if (!incoming) {
    game.setIgnoredInvitation(charId, false)
    // Keep the reader's dismissed offer for the boundary, with the follow-up recorded.
    game.setPendingHangout(charId, pending?.mine && pending.dismissed
      ? { ...pending, followedUp: true } : null)
  }

  // The thread as it stood *before* this message; the new one rides separately in the prompt.
  let conversation = game.bunnyboard.conversations[charId]
  // The ask-out she had standing, so this exchange is his answer to it — and to whatever
  // occasion it was about.
  const invited = pending?.mine ? null : pending ?? null
  const character = game.characters[charId]
  if (!character) return
  if (conversation?.owedReply) {
    clearOwedReply(charId, conversation.owedReply.lastPlayerId)
    game = useGameStore.getState()
    conversation = game.bunnyboard.conversations[charId]
  }

  const previousHold = conversation?.heldReply
  const pendingHold = previousHold?.opened ? undefined : previousHold
  const night = game.interlude?.now.clock === 'late-night' ? game.interlude.now : null
  const idleNow = contactIdle(charId)
  const asleep = pendingHold?.asleep === true || (idleNow && night !== null)
  const away = asleep ? undefined : pendingHold?.away ?? (idleNow ? game.time : undefined)
  const idle = asleep || away !== undefined
  const firstText = previousHold && !previousHold.opened
    ? conversation?.messages.find(message => message.id === previousHold.firstPlayerId) : undefined
  const sentAt = firstText?.late ? prevSlot(firstText.date, firstText.time) : firstText
  const commitment = idle ? null : sentAt ? charCommitmentAt(charId, sentAt.date, sentAt.time)
    : game.interlude?.now.clock === 'late-night' ? null : charCommitmentAt(charId)
  // A text the reader writes for the contact is not a reply the contact can hold.
  const held = incoming ? undefined : idle
    ? idleReplyUntil(game.date, game.time, night?.to ??
      (pendingHold?.asleep || pendingHold?.away !== undefined ? pendingHold.until : undefined))
    : pendingHold?.until ?? (commitment && textWhileBusy({ charId, commitment }) ? nextSlot(game.date, game.time) : undefined)
  const heldPlan = held && plannedWith(charId, held.date, held.time)
  if (held && previousHold) {
    const ids = new Set(previousHold.messageIds)
    useGameStore.setState(state => ({ bunnyboard: { ...state.bunnyboard, conversations: {
      ...state.bunnyboard.conversations,
      [charId]: { ...state.bunnyboard.conversations[charId], messages: state.bunnyboard.conversations[charId].messages.filter(message => !ids.has(message.id)) }
    } } }))
    conversation = useGameStore.getState().bunnyboard.conversations[charId]
  }
  const sent = incoming ? null : {
    ...chatMessage('player', trimmed),
    ...(held ? { awaitingReply: true as const } : {}),
    ...(outgoingPhoto ? { outgoingPhoto } : {})
  }
  if (sent) game.appendChatMessage(charId, sent, 0)
  if (held && sent) {
    useGameStore.setState(state => ({ bunnyboard: { ...state.bunnyboard, conversations: {
      ...state.bunnyboard.conversations,
      [charId]: { ...state.bunnyboard.conversations[charId], heldReply: {
        until: held, firstPlayerId: previousHold?.firstPlayerId ?? sent.id, messageIds: [],
        ...(asleep ? { asleep: true } : {}),
        ...(away === undefined ? {} : { away })
      } }
    } } }))
    game = useGameStore.getState()
    conversation = { ...game.bunnyboard.conversations[charId], messages: game.bunnyboard.conversations[charId].messages.filter(message => message.id !== sent.id) }
  }
  if (conversation) conversation = { ...conversation, messages: [...shownMessages(conversation.messages, chatClockOf(game))] }

  // The composer stays locked from here until the hangout verdict is in.
  useBunnyboardStore.getState().setTextBusy(charId, true)

  let owned: TextFlight | undefined
  try {
    // Everyone else on the roster and every graduate, for the lorebook's character entries,
    // gathered with the rest of her state in `textingState`.
    const request = buildTextingPrompt(
      character,
      game.charInfo[charId],
      conversation,
      incoming ? '' : trimmed,
      {
        ...textingState(game, charId),
        ...(held ? { heldUntil: held } : {}),
        ...(heldPlan ? { heldPlan: heldPlan.description } : {}),
        ...(commitment && held ? { commitment } : {}),
        ...(asleep ? { asleep: true } : {}),
        ...(away === undefined ? {} : { away })
      },
      // The same reader block a scene gets, grades and all.
      readerBlockOf({ ...game, ...textingClockOf(game) }),
      incoming ? trimmed : undefined,
      outgoingPhoto,
      imageData
    )

    const reply = runReply(charId, character, conversation, sent, request, 0, invited, held)
    owned = inFlight.get(charId)
    await reply
  } finally {
    if (owned ? inFlight.get(charId) === owned : useGameStore.getState().loads === game.loads && !inFlight.has(charId)) {
      inFlight.delete(charId)
      useBunnyboardStore.getState().setTextBusy(charId, false)
    }
  }
}

/**
 * Paces an ordinary reply before classification, or banks a held reply with a later meet-up.
 */
async function runReply(
  charId: string,
  character: Character,
  conversation: Conversation | undefined,
  sent: ChatMessage | null,
  request: Parameters<typeof window.api.llm.completeTexting>[0],
  skip: number,
  invited: Conversation['pendingHangout'] | null,
  held?: ChatClock
): Promise<void> {
  if (sent && skip === 0 && modIsOn(TEXT_REGENERATION_MOD)) {
    useGameStore.setState(s => ({ bunnyboard: { ...s.bunnyboard, conversations: {
      ...s.bunnyboard.conversations,
      [charId]: { ...s.bunnyboard.conversations[charId], exTextBase: {
        replyTo: sent.id, summary: conversation?.summary ?? null, regenerable: !invited
      } }
    } } }))
  }
  // Every text goes through the pacer, one at a time at typing speed.
  // `released` counts what actually landed, which a retry must not repeat.
  let released = skip
  const pacer = createTypingPacer(charId, (text) => {
    released += 1
    const message = chatMessage('contact', text)
    // Keep this boundary even with regeneration off: it may be enabled after a reload.
    if (!sent) message.exReplyTo = 'incoming-texts:incoming'
    else if (modIsOn(TEXT_REGENERATION_MOD)) message.exReplyTo = sent.id
    deliver(charId, message)
  })
  const leadController = new AbortController()
  let landed = false
  const abortLead = (): void => { if (!landed) leadController.abort() }
  const entry = { abandoned: false, pacer, abortLead, held }
  inFlight.set(charId, entry)

  try {

    // Streamed texts are queued as their JSON string closes; the resolved reply
    // stays authoritative for anything the preview missed.
    const extractor = createTextExtractor()
    const leadReader = createDmLeadReader()
    let seen = 0
    // Every in-flight reply hears every other one's deltas: only this turn's group feeds the
    // extractor, or a foreign chunk splices two JSON documents into one buffer.
    const group = `texting:${charId}`
    const unsubscribe = window.api.llm.onTextingDelta((deltaGroup, delta) => {
      if (deltaGroup !== group) return
      if (entry.abandoned) return
      // The stream coming back proves the model has the request.
      if (!held && !useBunnyboardStore.getState().replyStage[charId]) {
        useBunnyboardStore.getState().setReplyStage(charId, 'delivered')
      }
      const lead = leadReader.feed(delta)
      if (lead) dmReplyLead({ charId, character, lead, signal: leadController.signal })
      if (held) return
      for (const message of extractor.feed(delta)) {
        const clean = message.trim()
        if (!clean) continue
        seen += 1
        // Its first text is written: the contact has read the thread and knows what to say.
        useBunnyboardStore.getState().setReplyStage(charId, 'read')
        if (seen > skip) pacer.push(clean)
      }
    })

    let result: Awaited<ReturnType<typeof window.api.llm.completeTexting>>
    try {
      result = await window.api.llm.completeTexting(request, group)
    } finally {
      unsubscribe()
    }

    // Abandoned: a scene with her started while this was out, so the reply never happened.
    if (entry.abandoned) return

    if (!result.ok) {
      if (result.error.code === 'CANCELLED') return
      console.warn('[texting] the reply failed:', result.error)
      // Whatever the stream queued is dropped; anything already released stays.
      pacer.cancel()
      // The failure is said in the thread at once, under whatever did land.
      const bubble = chatMessage('system', `Failed to receive ${character.firstName}'s message.`, true)
      deliver(charId, bubble)
      // The turn parks on the thread's Retry, which re-sends this identical request.
      failedTurns.set(charId, {
        request,
        sent,
        conversation,
        released,
        invited,
        bubbleId: bubble.id,
        code: result.error.code,
        ...(held ? { held } : {})
      })
      useBunnyboardStore.getState().setTextFailed(charId, true)
      return
    }

    const data: TextingResponse = result.data
    const photo = sent?.outgoingPhoto
    const description = typeof data.outgoingPhotoDescription === 'string'
      ? data.outgoingPhotoDescription.trim().slice(0, OUTGOING_PHOTO_DESCRIPTION_LIMIT)
      : ''
    if (sent && photo?.kind === 'image' && description) {
      const outgoingPhoto = { ...photo, description }
      useGameStore.setState(state => {
        const thread = state.bunnyboard.conversations[charId]
        if (!thread) return state
        return { bunnyboard: { ...state.bunnyboard, conversations: {
          ...state.bunnyboard.conversations,
          [charId]: { ...thread, messages: thread.messages.map(message =>
            message.id === sent.id ? { ...message, outgoingPhoto } : message
          ) }
        } } }
      })
    }
    const messages = (data.messages ?? []).map((text) => text.trim()).filter(Boolean)
    if (held) {
      const meetup = !sent || data.blocked === true ? null : await classifyHeldMeetup(character, conversation, sent, messages, held)
      if (entry.abandoned) return
      const written = messages.map(text => chatMessage('contact', text))
      for (const message of written) deliver(charId, message)
      useGameStore.setState(state => {
        const chat = state.bunnyboard.conversations[charId]
        return { bunnyboard: { ...state.bunnyboard, conversations: { ...state.bunnyboard.conversations,
          [charId]: { ...chat,
            messages: chat.messages.map(message => {
              if (!message.awaitingReply) return message
              const next = { ...message }; delete next.awaitingReply; return next
            }),
            ...(chat.heldReply ? { heldReply: { ...chat.heldReply,
              messageIds: [...new Set([...chat.heldReply.messageIds, ...written.map(message => message.id)])],
              ...(meetup ? { meetup } : {}),
              ...(data.blocked === true ? { blocked: true as const } : {}),
              ...(data.summary?.trim() ? { summary: data.summary.trim() } : {})
            } } : {})
          }
        } } }
      })
      landed = true
      afterDmReply({ charId, character, reply: data })
      releaseHeldReplies()
      return
    }
    // A reply that did not stream is delivered and read in one step, ahead of its typing.
    if (messages.length > 0) useBunnyboardStore.getState().setReplyStage(charId, 'read')
    // Anything the preview did not already queue — nor an earlier attempt release.
    for (const text of messages.slice(Math.max(seen, skip))) {
      pacer.push(text)
    }

    const summary = data.summary?.trim()
    if (summary) useGameStore.getState().setConversationSummary(charId, summary)

    const blocked = data.blocked === true

    // The verdict can arm a hangout and force the thread open, so it waits for her last text.
    await pacer.drain()
    if (entry.abandoned) return

    if (sent?.outgoingPhoto) {
      void saveChanges(INCOMING_TEXTS, { run: currentRun() }).then(result => {
        if (!result.ok) console.warn('[texting] could not save the photo turn:', result.error)
      })
    }

    // The block lands under her last text, ahead of the scene check: a scene with somebody
    // *else* does not unmake a reply that landed. Nothing is left to classify, so the turn ends.
    if (blocked) {
      blockContact(charId, isViewing(charId) ? 0 : 1)
      return
    }

    landed = true
    afterDmReply({ charId, character, reply: data })

    // A scene already owns the screen: the verdict could only be discarded.
    if (sceneActiveOf(useGameStore.getState())) return

    // An unsolicited text is not an answer to a standing invitation.
    if (!sent && invited) return
    const verdict = await classifyHangout(character, conversation, sent, messages)
    if (!useGameStore.getState().interlude) handleHangout(charId, verdict)
    if (sent && invited) settleAnsweredInvitation(charId, invited.occasionId)
  } finally {
    abortLead()
    if (inFlight.get(charId) === entry) useBunnyboardStore.getState().setReplyStage(charId, null)
  }
}

/** The game as a texting prompt reads it, whose late night may be the one a held text was sent on. */
type TextingGame = Omit<ReturnType<typeof useGameStore.getState>, 'interlude'> & {
  interlude: { now: { from: ChatClock; clock?: 'late-night' } } | null
}

/** Both delivery paths provide the same current continuity to every DM hook. */
function textingState(game: TextingGame, charId: string): Parameters<typeof buildTextingPrompt>[4] {
  const now = textingClockOf(game)
  // Everyone else on the roster and every graduate, for the lorebook's character entries.
  const others = [...game.chars, ...game.alumni]
    .filter((id) => id !== charId)
    .map((id) => game.characters[id])
    .filter((other): other is Character => Boolean(other))
  const visitor = homecomingVisitorNow(now.date)
  return {
    ...now,
    ...(game.interlude?.now.clock === 'late-night' ? { lateNight: game.interlude.now.from } : {}),
    storyMemory: currentStorySnapshot(),
    stats: game.stats,
    breakthrough: modIsOn(BREAKTHROUGH_MOD) ? game.exBreakthrough : undefined,
    roster: others,
    lorebook: lorebookNow(),
    charInfo: game.charInfo,
    exCharacterDynamics: game.exCharacterDynamics,
    npcRelationships: game.npcRelationships,
    classes: game.classes,
    playerSchedule: game.playerSchedule,
    classRosters: classRostersOf(
      game.classes,
      game.chars,
      game.characters,
      game.charInfo,
      game.classRecords
    ),
    playerJob: game.job,
    calendar: game.calendar,
    weather: game.weather,
    romance: game.romance,
    readerPronouns: game.playerPronouns,
    // Where she is texting from; never a class or shift, as the composer is shut then.
    charLocation: charHiddenLocationNow(charId, now.date, now.time),
    // Who is with her: the same group the location came from.
    charCompanions: companionsOf(charId, now),
    // What she is there for, on a slot she is standing at her own haunt.
    charHaunt: charStandingHauntNow(charId, now.date, now.time),
    // The one absence a thread survives, so her block has to say it.
    springBreakAway: game.springBreakAway,
    graduating: game.graduating,
    // The one day a graduate's thread is from somebody in town.
    ...(visitor ? { homecomingVisitor: visitor } : {}),
    ages: agesNow([charId]),
    // From this slot on: texting comes before the slot's scene, so its own plan is still ahead.
    upcomingPlans: upcomingPlanLines(
      game.events,
      game.characters,
      globalSlotOf(now.date, now.time),
      game.calendar.season
    ),
    memoryBudget: memoryBudgetsOf(useSettingsStore.getState().settings ?? {}).one,
    secretBudget: secretBudgetOf(useSettingsStore.getState().settings ?? {}),
    history: game.history,
    globalTextEdits: promptTextEdits()?.global
  }
}

/** The same availability rule is used by the button and the command. */
export function textRegenerationTarget(charId: string): ReturnType<typeof latestTextReply> {
  const game = useGameStore.getState()
  if (!modIsOn(TEXT_REGENERATION_MOD) || !game.playthroughId || !game.characters[charId] ||
      sceneActiveOf(game) || epilogueOf(game) || game.charInfo[charId]?.flags.blocked ||
      inFlight.has(charId) || failedTurns.has(charId) ||
      useBunnyboardStore.getState().armedHangout !== null) return null
  // A held answer stays hidden until it opens, so it cannot be replaced before then.
  const hold = game.bunnyboard.conversations[charId]?.heldReply
  if (hold && !hold.opened) return null
  return latestTextReply(game.bunnyboard.conversations[charId], game.date, game.time)
}

/** Generate privately, check for changed plans, then persist and replace the entire response. */
export async function regenerateTextReply(charId: string, commit: (
  charId: string, conversation: Conversation, isCurrent: () => boolean
) => Promise<Result<null>>): Promise<{ replaced: number; created: number }> {
  const game = useGameStore.getState(), target = textRegenerationTarget(charId)
  if (!target) throw Error('Regenerate a completed reply in this time slot, before a scene or hangout starts.')
  let fingerprint = textReplyFingerprint(target.conversation)
  const entry = { abandoned: false, pacer: {
    push: (_text: string): void => {}, drain: async (): Promise<void> => {},
    cancel: (): void => { entry.abandoned = true }
  }, abortLead: (): void => {} }
  inFlight.set(charId, entry)
  useBunnyboardStore.getState().setTextBusy(charId, true)
  const isCurrent = (): boolean => {
    const live = useGameStore.getState()
    return !entry.abandoned && inFlight.get(charId) === entry && modIsOn(TEXT_REGENERATION_MOD) &&
      live.playthroughId === game.playthroughId && live.loads === game.loads && live.date === game.date &&
      live.time === game.time && !sceneActiveOf(live) && !epilogueOf(live) &&
      !live.charInfo[charId]?.flags.blocked && useBunnyboardStore.getState().armedHangout === null &&
      textReplyFingerprint(live.bunnyboard.conversations[charId]) === fingerprint
  }
  const check = (): void => { if (!isCurrent()) throw Error('The game or conversation changed. Your original reply was kept.') }
  try {
    const prior = beforeTextReply(target), character = game.characters[charId]
    const request = buildTextingPrompt(character, game.charInfo[charId], prior, target.sent.text, {
      ...textingState(game, charId),
      historyLimit: prior.summary === null ? 160 : undefined
    }, readerBlockOf(game), undefined, target.sent.outgoingPhoto)
    const result = await window.api.llm.completeTexting(request, `texting:${charId}`)
    check()
    if (!result.ok) throw Error(result.error.message)
    const replacement = checkedTextReplacement(result.data)
    const verdict = await window.api.llm.classifyHangout(buildHangoutClassifierPrompt(
      character.firstName, prior.messages, target.sent,
      replacement.messages.map(text => chatMessage('contact', text)),
      { date: game.date, time: game.time, weather: game.weather, season: game.calendar.season }
    ))
    check()
    if (!verdict.ok) throw Error('The plan check failed. Your original reply was kept.')
    if (verdict.data.playerAsked !== false || verdict.data.characterOffered !== false) throw Error('The replacement would make a new hangout, or its plan check was unclear. Your original reply was kept; send a new message to make plans.')
    const next = replaceTextReply(target, replacement, () => crypto.randomUUID())
    const saved = await commit(charId, next, isCurrent)
    if (!saved.ok) throw Error(saved.error.message)
    // Commit installs the replacement; check that exact accepted thread before side effects.
    fingerprint = textReplyFingerprint(next)
    if (isCurrent()) afterDmReply({ charId, character, reply: result.data })
    return { replaced: target.replies.length, created: replacement.messages.length }
  } finally {
    if (inFlight.get(charId) === entry) {
      inFlight.delete(charId)
      useBunnyboardStore.getState().setTextBusy(charId, false)
    }
  }
}

/**
 * An ask-out he answered by text and nothing came of: her streak grows, the occasion she asked
 * him to is filed as turned down, and a lover carries the memory of it. Nothing is filed
 * against him for having replied at all.
 */
function settleAnsweredInvitation(charId: string, occasionId?: string): void {
  if (useBunnyboardStore.getState().armedHangout?.charId === charId) return
  const game = useGameStore.getState()
  // She asked again inside the same exchange, so there is nothing to have declined.
  if (game.bunnyboard.conversations[charId]?.pendingHangout) return

  game.bumpDeclined(charId)
  if (occasionId) game.markOccasionDeclined(occasionId)
  if (game.charInfo[charId]?.flags?.isLover) game.setTurnedDown(charId)
}

/**
 * The thread's Retry on a failed turn: re-sends the identical request — or, from the prompt
 * editor, one with a hand-edited `user` message, kept for every later retry — skipping
 * whatever the failed attempt already released. The failure's bubble comes down first, so a
 * thread retried many times holds only the latest one.
 */
export async function retryFailedMessage(charId: string, prompt?: string): Promise<void> {
  const failed = failedTurns.get(charId)
  if (!failed || inFlight.has(charId)) return
  const character = useGameStore.getState().characters[charId]
  if (!character) return

  failedTurns.delete(charId)
  useGameStore.getState().removeChatMessage(charId, failed.bubbleId)
  useBunnyboardStore.getState().setTextFailed(charId, false)
  useBunnyboardStore.getState().setTextBusy(charId, true)
  let owned: TextFlight | undefined
  try {
    const reply = runReply(
      charId,
      character,
      failed.conversation,
      failed.sent,
      prompt === undefined ? failed.request : { ...failed.request, user: prompt },
      failed.released,
      failed.invited,
      failed.held
    )
    owned = inFlight.get(charId)
    await reply
  } finally {
    if (owned && inFlight.get(charId) === owned) {
      inFlight.delete(charId)
      useBunnyboardStore.getState().setTextBusy(charId, false)
    }
  }
}

/** The `user` message of the parked failed turn — what the prompt editor opens on. */
export function failedTextingPrompt(charId: string): string | null {
  return failedTurns.get(charId)?.request.user ?? null
}

/** The code the parked failed turn failed with — what decides whether the editor is offered. */
export function failedTextingCode(charId: string): string | null {
  return failedTurns.get(charId)?.code ?? null
}

/**
 * The failure bar's way out: drops the parked turn. The sent message and the failure's
 * bubble both stay.
 */
export function dismissFailedMessage(charId: string): void {
  if (!failedTurns.delete(charId)) return
  useBunnyboardStore.getState().setTextFailed(charId, false)
}

/** What the hangout classifier's failure modal is waiting on, while a turn sits inside it. */
const hangoutGate = createRetryGate((error) => useGameStore.getState().setClassifierError(error))

/** The failure modal's Retry — re-sends the identical request. */
export function retryHangoutClassify(): void {
  hangoutGate.answer(true)
}

/** The failure modal's way out — drops the verdict so the view can leave. */
export function abandonHangoutClassify(): void {
  hangoutGate.answer(false)
}

/** The clock and weather every hangout classification reads, including a regenerated reply. */
function hangoutClockOf(game: ReturnType<typeof useGameStore.getState>): HangoutClassifierState {
  return {
    date: game.date,
    time: game.time,
    season: game.calendar.season,
    weather: game.weather
  }
}

/** Interludes suppress the check before any mod or classifier is asked. */
function shouldCheckHangout(charId: string): boolean {
  const game = useGameStore.getState()
  if (game.interlude) return false
  return hangoutCheck({
    charId,
    startedBy: threadStartedBy(shownMessages(game.bunnyboard.conversations[charId]?.messages ?? [], chatClockOf(game)), game.date, game.time),
    date: game.date,
    time: game.time
  })
}

/**
 * Asks the hangout classifier whether the exchange that just happened was somebody proposing to
 * meet up right now.
 */
async function classifyHangout(
  character: Character,
  conversation: Conversation | undefined,
  sent: ChatMessage | null,
  replies: readonly string[]
): Promise<HangoutVerdict | null> {
  if (replies.length === 0 || !shouldCheckHangout(character.charId)) return null

  const game = useGameStore.getState()
  // Built once, outside the loop: a retry re-sends the identical request.
  const request = buildHangoutClassifierPrompt(
    character.firstName,
    conversation?.messages ?? [],
    sent,
    replies.map((text) => chatMessage('contact', text)),
    hangoutClockOf(game)
  )

  for (;;) {
    const result = await window.api.llm.classifyHangout(request)
    if (result.ok) {
      const verdict = normalizeHangout(sent ? result.data : { ...result.data, playerAsked: false })
      console.log(
        `[hangout] = ${verdict ? `${verdict.initiatedBy}: ${verdict.description}` : 'no hangout'}`
      )
      return verdict
    }
    // The reply was abandoned by a scene starting; there is nothing to judge.
    if (result.error.code === 'CANCELLED') return null

    console.warn('[texting] hangout classifier failed, waiting on the player:', result.error)
    if (!(await hangoutGate.ask(result.error))) return null
  }
}

/** Judges a held reply without arming a scene under the current landing. */
async function classifyHeldMeetup(
  character: Character,
  conversation: Conversation | undefined,
  sent: ChatMessage,
  replies: readonly string[],
  delivery: ChatClock
) {
  if (replies.length === 0) return null
  const game = useGameStore.getState()
  const stamped = game.bunnyboard.conversations[character.charId]?.messages.find(message => message.id === sent.id) ?? sent
  const sending = stamped.late ? prevSlot(stamped.date, stamped.time) : { date: stamped.date, time: stamped.time }
  return classifyLaterMeetup(character, conversation?.messages ?? [], stamped, replies, sending, delivery)
}

/** Checks an opening's answer to an earlier exchange for a fresh proposal. */
export function classifyOwedMeetup(
  character: Character, messages: readonly ChatMessage[], reply: string, at: ChatClock
) {
  return classifyLaterMeetup(character, messages, null, [reply], at, at)
}

async function classifyLaterMeetup(
  character: Character,
  messages: readonly ChatMessage[],
  sent: ChatMessage | null,
  replies: readonly string[],
  sending: ChatClock,
  delivery: ChatClock
) {
  const game = useGameStore.getState()
  try {
    const request = buildHangoutClassifierPrompt(
      character.firstName, messages, sent,
      replies.map(text => ({ ...chatMessage('contact', text), date: delivery.date, time: delivery.time })),
      { ...hangoutClockOf(game), ...sending }, delivery
    )
    const result = await window.api.llm.classifyHangout(request)
    return result.ok ? heldMeetupOf(sent ? result.data : { ...result.data, playerAsked: false }, sending, delivery) : null
  } catch (error) {
    console.warn('[texting] could not classify a held meet-up', error)
    return null
  }
}

/** Files an agreed hangout: arm it, or raise her ask-out for a Yes/No. */
function handleHangout(charId: string, hangout: HangoutVerdict | null): void {
  if (!hangout) return

  // A scene may have started while the classifier was out; it cannot start a second one.
  const game = useGameStore.getState()
  if (sceneActiveOf(game)) return
  // A girl who has left campus cannot meet him this week, however the exchange read.
  if (charAwayNow(charId)) {
    deliverAwayNotice(charId)
    return
  }

  if (hangout.initiatedBy === 'contact') {
    game.setPendingHangout(charId, { description: hangout.description })
    // Her texts have all drained by now, so the newest in the thread is the ask itself.
    game.markInvitation(charId)
    deliverBunnybotInvitationTip()
    return
  }

  if (ownMeetupAsks({ charId, description: hangout.description })) {
    game.setPendingHangout(charId, { description: hangout.description, mine: true })
    return
  }
  armHangout(charId, hangout.description)
}

/**
 * Puts an agreed hangout behind a "Begin hangout" button and puts that button in front of
 * the player, whichever tab they wandered to.
 */
function armHangout(charId: string, description: string): void {
  // Both arm paths land here: an invitation raised before she left can be answered after.
  if (charAwayNow(charId)) return
  // He is coming, so whatever she was counting against him is spent.
  useGameStore.getState().resetDeclined(charId)
  const ui = useBunnyboardStore.getState()
  ui.setArmedHangout({ charId, description })
  ui.openApp()
  ui.viewChar(charId)
  // The scene starts being written now, behind the reply the player is reading.
  // Never awaited: Begin consumes it if it is there and does the work itself if it is not.
  void prefetchHangoutScene(charId, description)
}

/**
 * Turns the armed hangout into a scene: lock the screen, then hand her and the plan to
 * the scene loop, which classifies the plan and casts from it like any other action.
 */
export async function beginHangout(): Promise<void> {
  const armed = useBunnyboardStore.getState().armedHangout
  if (!armed) return
  useBunnyboardStore.getState().setArmedHangout(null)
  useBunnyboardStore.getState().setLocked(true)

  // The game view's own spinner is the loading state from here.
  useBunnyboardStore.getState().closeApp()
  useBunnyboardStore.getState().setLocked(false)
  await startHangoutScene(armed.charId, armed.description)
}

/** The line under a meet-up agreed with a girl who has left campus for spring break. */
function deliverAwayNotice(charId: string): void {
  const game = useGameStore.getState()
  const name = game.characters[charId]?.firstName ?? 'This contact'
  deliver(
    charId,
    chatMessage(
      'system',
      game.alumni.includes(charId)
        ? `${name} graduated and moved away from Veridan, so you can't meet up.`
        : `${name} is away for spring break and can't meet up.`
    )
  )
}

/** What a Yes says and settles: her ask answered with "Sure", and none of it held against him. */
function sayYes(charId: string, mine = false): void {
  const game = useGameStore.getState()
  game.setPendingHangout(charId, null)
  if (!mine) {
    game.setIgnoredInvitation(charId, false)
    game.resetDeclined(charId)
  }
  const line = acceptLine({ charId, mine })
  // A mod's Yes answers a plan the contact just made: it is read as it is sent.
  game.appendChatMessage(charId, { ...chatMessage('player', line ?? 'Sure'), ...(line ? { accepted: true as const } : {}) }, 0)
}

/** The Yes/No footer under her pending ask-out. */
export function answerHangout(charId: string, yes: boolean): void {
  const game = useGameStore.getState()
  const pending = game.bunnyboard.conversations[charId]?.pendingHangout
  if (!pending) return

  if (yes) {
    sayYes(charId, pending.mine)
    // An invitation raised before she left and accepted after it.
    if (charAwayNow(charId)) {
      deliverAwayNotice(charId)
      return
    }
    if (pending.at && (game.interlude || globalSlotOf(pending.at.date, pending.at.time) > globalSlotOf(game.date, game.time))) {
      if (!plannedWith(charId, pending.at.date, pending.at.time)) game.addEvents([{
        ...pending.at, id: crypto.randomUUID(), charIds: [charId],
        title: pending.description, description: pending.description,
        madeOn: { date: game.date, time: game.time }
      }])
      return
    }
    armHangout(charId, pending.description)
    return
  }

  // No writes nothing back: the footer comes down and the invitation stands underneath.
  game.setPendingHangout(charId, { ...pending, dismissed: true })
}

/**
 * The three answers under a vent and under a question about a crush, in the order they stand:
 * each the text it sends as his, its button's label where that differs from the text, and what
 * the slot's ending acts on, null for one it does not.
 */
export const ADVICE_ANSWERS: Record<
  ConversationAdvice['kind'],
  readonly { answer: ConversationAdvice['answer'] | null; text: string; label?: string }[]
> = {
  vent: [
    { answer: 'breakUp', text: 'You should break up' },
    { answer: 'talk', text: 'You should talk things out' },
    { answer: null, text: 'That really sucks...' }
  ],
  crush: [
    { answer: 'yes', label: 'Yes', text: 'I think you should go for it' },
    { answer: null, text: "I don't know..." },
    { answer: 'no', label: "Don't do it", text: "I don't think you should go for it" }
  ]
}

/**
 * One of the three answers under her vent or her question about a crush: the footer comes down,
 * what the ending acts on is kept on the thread, and his line goes out as an ordinary text.
 */
export function answerAdvice(charId: string, index: number): void {
  const game = useGameStore.getState()
  const advice = game.bunnyboard.conversations[charId]?.advice
  if (!advice || advice.answer || inFlight.has(charId) || sceneActiveOf(game)) return
  const choice = ADVICE_ANSWERS[advice.kind][index]
  if (!choice) return
  game.setAdvice(charId, choice.answer ? { ...advice, answer: choice.answer } : null)
  void sendMessage(charId, choice.text)
}

/**
 * A plan begun from the landing, answering the reminder each of `charIds` still has standing —
 * one put away with No too — as her Yes would, read and with no reply asked for. Returns whose
 * reminders it answered.
 */
export function answerPlanReminders(charIds: readonly string[]): string[] {
  const answered = charIds.filter(
    (charId) => {
      const pending = useGameStore.getState().bunnyboard.conversations[charId]?.pendingHangout
      return pending && !pending.mine
    }
  )
  for (const charId of answered) {
    sayYes(charId)
    useGameStore.getState().markConversationRead(charId)
  }
  return answered
}

/**
 * Moves a plan the reader cannot keep to a slot he can, and takes her reminder down with it.
 * The third answer to an invitation, beside {@link answerHangout}'s two.
 */
export function rescheduleHangout(
  charId: string,
  eventId: string,
  date: number,
  time: TimeSlot
): void {
  const game = useGameStore.getState()
  const event = game.events.find((entry) => entry.id === eventId)
  if (!event) return

  game.rescheduleEvent(eventId, date, time)
  game.setPendingHangout(charId, null)
  // Moving a date is engaging with her, exactly as a Yes is.
  game.setIgnoredInvitation(charId, false)
  game.resetDeclined(charId)
  // A `system` line: what the app owns is that the calendar moved.
  deliver(
    charId,
    chatMessage('system', `You rescheduled ${event.title} to ${formatDateBanner(date, time, game.calendar.season)}`)
  )
}

/** The player hits "Add Friend" on someone they know of. */
export function sendFriendRequest(charId: string): void {
  useGameStore.getState().markRequestSent(charId)
}

/** Puts her on the reader's Bunnyboard so she can text him at all. */
export function addContact(
  charId: string,
  unread = 0,
  messageOf: (name: string) => string = (name) => `${name} accepted your friend request.`
): void {
  const game = useGameStore.getState()
  // Also guards re-adding somebody who has him blocked: a block masks `gaveContactInfo`.
  if (game.charInfo[charId]?.flags?.gaveContactInfo) return

  const name = game.characters[charId]?.firstName ?? 'This contact'
  game.resolveRequest(charId)
  game.setGaveContactInfo(charId)
  useGameStore.getState().appendChatMessage(charId, chatMessage('system', messageOf(name)), unread)

  // The reader's first contact is what earns him BunnyMap.
  const live = useGameStore.getState()
  if (live.bunnybotContactIntroSent) return
  live.markBunnybotContactIntroSent()
  // A contact filed before BunnyBot's intro rides the queue; the one-shot is still spent.
  if (live.bunnybotThrough < FRIENDS_INTRO_SLOT) {
    live.queueBunnybotDeferred('contact')
    return
  }
  // The haunt handover may have got there first: then the third bubble notes the access.
  const granting = !live.bunnymapUnlocked
  if (granting) live.unlockBunnymap()
  deliverBunnybotNow(bunnybotContactTexts(granting))
}

/** She has the reader blocked, and whatever she had asked him to do, she is no longer asking. */
export function blockContact(charId: string, unread = 1): void {
  const game = useGameStore.getState()
  if (game.charInfo[charId]?.flags?.blocked) return

  const name = game.characters[charId]?.firstName ?? 'This contact'
  game.setBlocked(charId, true)
  game.setPendingHangout(charId, null)
  useGameStore
    .getState()
    .appendChatMessage(charId, chatMessage('system', `${name} blocked you.`), unread)
}

/**
 * She let the reader back in — the other half of {@link addContact}, and the only route
 * off a block.
 */
export function unblockContact(charId: string, unread = 1): void {
  const game = useGameStore.getState()
  if (!game.charInfo[charId]?.flags?.blocked) return

  const name = game.characters[charId]?.firstName ?? 'This contact'
  game.setBlocked(charId, false)
  useGameStore
    .getState()
    .appendChatMessage(charId, chatMessage('system', `${name} unblocked you.`), unread)
}

/** The player accepts her request: contact made, conversation opened. */
export function acceptFriendRequest(charId: string): void {
  if (!useGameStore.getState().bunnyboard.requestsReceived.includes(charId)) return

  // His own doing, and he is looking right at it: his wording, and no unread.
  addContact(charId, 0, (name) => `You accepted ${name}'s friend request.`)
}

/**
 * Resets texting-loop-local state, paired with `resetLoop()` on leaving a game: nothing in
 * flight is left holding the hangout classifier's failure modal open or a conversation marked
 * busy.
 */
export function resetTextingLoop(): void {
  for (const [charId, entry] of inFlight) {
    if (entry.held) void window.api.jobs.cancelGroup(`texting:${charId}`)
    entry.abandoned = true
    entry.abortLead()
    entry.pacer.cancel()
  }
  inFlight.clear()
  for (const charId of failedTurns.keys()) {
    useBunnyboardStore.getState().setTextFailed(charId, false)
  }
  failedTurns.clear()
  hangoutGate.reset()
}

/**
 * Cancels ordinary replies and failed turns on scene entry. Held replies keep running.
 */
export function cancelAllTexts(): void {
  for (const [charId, failed] of failedTurns) {
    if (failed.held) continue
    useBunnyboardStore.getState().setTextFailed(charId, false)
    failedTurns.delete(charId)
  }
  for (const [charId, entry] of inFlight) {
    if (entry.held) continue
    entry.abandoned = true
    entry.abortLead()
    entry.pacer.cancel()
    void window.api.jobs.cancelGroup(`texting:${charId}`)
  }
}

/** Collects player-owned footers at the boundary, then clears them all. */
export function expireOwnMeetups(castIds: readonly string[]): { charId: string; description: string }[] {
  const game = useGameStore.getState()
  const lapsed: { charId: string; description: string }[] = []
  for (const { charId, pendingHangout: pending } of Object.values(game.bunnyboard.conversations)) {
    if (!pending?.mine) continue
    if ((!pending.dismissed || !pending.followedUp) && !castIds.includes(charId)) {
      lapsed.push({ charId, description: pending.description })
    }
    game.setPendingHangout(charId, null)
  }
  return lapsed
}

/** Whether a ready scene must settle a held exchange before its request goes out. */
export function castHasHeldReplies(cast: readonly string[]): boolean {
  const conversations = useGameStore.getState().bunnyboard.conversations
  return cast.some(charId => conversations[charId]?.heldReply !== undefined)
}

/** Commits the phone glance once the scene's cast is fixed. */
export function dropHeldRepliesForCast(cast: readonly string[]): void {
  const game = useGameStore.getState()
  const { date, time } = textingClockOf(game)
  const threads = game.bunnyboard.conversations
  const changed = new Map<string, Conversation>()
  for (const charId of cast) {
    const chat = threads[charId]
    if (!chat?.heldReply) continue
    changed.set(charId, dropHeldReply(chat, { date, time }))

    const entry = inFlight.get(charId)
    if (entry?.held) {
      entry.abandoned = true
      entry.abortLead()
      entry.pacer.cancel()
      inFlight.delete(charId)
      useBunnyboardStore.getState().setTextBusy(charId, false)
      void window.api.jobs.cancelGroup(`texting:${charId}`)
    }
    if (failedTurns.get(charId)?.held) {
      failedTurns.delete(charId)
      useBunnyboardStore.getState().setTextFailed(charId, false)
    }
  }
  if (changed.size > 0) useGameStore.setState(state => ({
    bunnyboard: { ...state.bunnyboard, conversations: { ...state.bunnyboard.conversations, ...Object.fromEntries(changed) } }
  }))
}

/**
 * Every plan the reader is standing up, every invitation he never answered, every one he
 * turned down by text and every vent or question about a crush he left standing is settled, run
 * once the slot's scene is committed to. Returns the charIds left on read, the lovers owed a
 * turned-down memory and those whose vent he ignored — never the stood-up plans.
 */
export function expireHangoutInvitations(
  castIds: readonly string[]
): { ignored: string[]; turnedDown: string[]; ignoredVents: string[] } {
  const cast = new Set(castIds)
  const game = useGameStore.getState()
  const settled = new Set<string>()

  // The plans first: the invitation pass below must not reach one of these with `disliked`.
  for (const event of game.events) {
    if (event.date !== game.date || event.time !== game.time || event.noShow) continue
    const stood = event.charIds.filter((charId) => !cast.has(charId))

    for (const charId of stood) {
      const live = useGameStore.getState()
      settled.add(charId)
      const pending = live.bunnyboard.conversations[charId]?.pendingHangout
      if (pending && !pending.mine) {
        live.setPendingHangout(charId, null)
        live.setIgnoredInvitation(charId, true)
      }
      // In the reader's voice, completing "{Name} hated that ...".
      live.recordMemory(charId, {
        date: live.date,
        type: 'hated',
        desc: ghostedDesc(genderOf(live.characters[charId]), event.title)
      })
    }

    // Written even when empty: its presence is what stops a second pass re-filing the lot.
    useGameStore.getState().markEventNoShow(event.id, stood)
  }

  const ignored: string[] = []
  for (const conversation of Object.values(useGameStore.getState().bunnyboard.conversations)) {
    if (!conversation.pendingHangout || conversation.pendingHangout.mine) continue
    if (settled.has(conversation.charId)) continue
    const live = useGameStore.getState()
    live.setPendingHangout(conversation.charId, null)
    // She is in the room: the invitation is answered by his being here.
    if (cast.has(conversation.charId)) continue

    live.setIgnoredInvitation(conversation.charId, true)
    // The permanent record beside the flag, so a second expiry is a second memory.
    live.recordMemory(conversation.charId, {
      date: live.date,
      type: 'disliked',
      desc: ignoredTextDesc(genderOf(live.characters[conversation.charId]))
    })
    // Silence counts against her next ask exactly as a spoken no does.
    live.bumpDeclined(conversation.charId)
    // And an invitation to an occasion left standing is that occasion turned down.
    const occasionId = conversation.pendingHangout?.occasionId
    if (occasionId) live.markOccasionDeclined(occasionId)
    ignored.push(conversation.charId)
  }

  const turnedDown: string[] = []
  for (const conversation of Object.values(useGameStore.getState().bunnyboard.conversations)) {
    if (!conversation.turnedDown) continue
    const live = useGameStore.getState()
    // Spent as it is filed, so a replayed scene start cannot file it twice.
    live.clearTurnedDown(conversation.charId)
    live.recordMemory(conversation.charId, {
      date: live.date,
      type: 'disliked',
      desc: turnedDownDesc(genderOf(live.characters[conversation.charId]))
    })
    turnedDown.push(conversation.charId)
  }

  const ignoredVents: string[] = []
  for (const conversation of Object.values(useGameStore.getState().bunnyboard.conversations)) {
    const advice = conversation.advice
    // An answered one waits for the ending, which acts on the answer.
    if (!advice || advice.answer) continue
    const live = useGameStore.getState()
    // Spent as it is filed, so a replayed scene start cannot file it twice.
    live.setAdvice(conversation.charId, null)
    // A question about a crush left standing costs nothing, nor a vent she is here to finish.
    if (advice.kind !== 'vent' || cast.has(conversation.charId)) continue
    // The phone's one impression of her, which this replaces.
    live.setTextMemory(conversation.charId, {
      date: live.date,
      type: 'disliked',
      desc: ignoredVentDesc(genderOf(live.characters[conversation.charId]))
    })
    ignoredVents.push(conversation.charId)
  }
  return { ignored, turnedDown, ignoredVents }
}

/**
 * Friend requests resolve against today's disposition, run at the top of
 * `beginSlot`.
 */
export function resolveFriendRequests(): void {
  const game = useGameStore.getState()
  // The acquaintance roll is a *daily* one, so it rides the day slot alone.
  const rollsToday = game.time === 0

  for (const charId of game.chars) {
    const info = game.charInfo[charId]
    if (!info) continue

    const flags = info.flags ?? emptyFlags()
    if (flags.gaveContactInfo) continue

    const affection = affectionFor(info, game.date, game.characters[charId])
    const live = useGameStore.getState()

    if (live.bunnyboard.requestsSent.includes(charId)) {
      const accepts = isPositive(affection)
        ? true
        : rollsToday &&
          dispositionOf(affection) === 'neutral' &&
          Math.random() < requestAcceptChance(live.stats.heart, live.characters[charId])
      if (!accepts) continue
      // Before `addContact`, so the line it posts is about somebody the app can name.
      live.setNameKnown(charId)
      addContact(charId, 1)
      continue
    }

    if (!info.nameKnown) continue
    if (!isPositive(affection)) continue
    if (!live.bunnyboard.requestsReceived.includes(charId)) live.receiveRequest(charId)
  }
}

/**
 * What {@link pickSlotAskers} needs of the world it rolls against — the three fields a
 * finishing scene's ledger can still move.
 */
export interface SlotAskerView {
  events: readonly CalendarEvent[]
  charInfo: Readonly<Record<string, CharInfo | undefined>>
  npcRelationships: NpcRelationshipMap
}

/** Takes a debt only if it is still the same turn the opening read. */
function clearOwedReply(charId: string, lastPlayerId: string): boolean {
  const game = useGameStore.getState()
  const chat = game.bunnyboard.conversations[charId]
  if (chat?.owedReply?.lastPlayerId !== lastPlayerId) return false
  const { owedReply: _owed, ...rest } = chat
  useGameStore.setState({ bunnyboard: {
    ...game.bunnyboard, conversations: { ...game.bunnyboard.conversations, [charId]: rest }
  } })
  return true
}

/** Eligible debts are spent by the opening, whether the roll lands or misses. */
export function pickSlotOwedReplies(date: number, time: TimeSlot, view: SlotAskerView): Array<{
  charId: string; debt: OwedReply; messages: ChatMessage[]; send: boolean
}> {
  const game = useGameStore.getState()
  return Object.values(game.bunnyboard.conversations).flatMap(chat => {
    const { owedReply: debt, charId } = chat
    const info = view.charInfo[charId]
    const character = game.characters[charId]
    if (!debt || !info || !character || !isFeedContact(info) ||
      globalSlotOf(debt.seenAt.date, debt.seenAt.time) >= globalSlotOf(date, time) ||
      charUnavailableNow(charId, date, time)) return []
    const messages = owedTexts(chat.messages, debt)
    return [{ charId, debt, messages, send: messages.length > 0 &&
      rollsOwedReply(debt, dispositionOf(affectionFor(info, date, character)), info.flags?.isLover === true) }]
  })
}

/** Delivers only answers whose reader texts are still owed when the slot opens. */
export function deliverSlotOwedReplies(opening: Pick<SlotOpening, 'owedReplies' | 'owedReplyAttempts' | 'owedMeetups' | 'loveTexts'>): void {
  const sent = new Map(opening.owedReplies?.map(entry => [entry.char, entry]))
  for (const [charId, lastPlayerId] of Object.entries(opening.owedReplyAttempts ?? {})) {
    if (!clearOwedReply(charId, lastPlayerId)) continue
    const game = useGameStore.getState()
    const character = game.characters[charId]
    if (!character || !isFeedContact(game.charInfo[charId])) continue
    const key = charKeyOf(character.firstName, character.lastName)
    const entry = sent.get(key)
    if (!entry || game.bunnyboard.conversations[charId]?.pendingHangout) continue
    if (deliverContactTexts(charId, entry.texts, 1).length === 0) continue
    const meetup = opening.owedMeetups?.[key]
    if (meetup && globalSlotOf(meetup.date, meetup.time) > globalSlotOf(game.date, game.time)) {
      game.setPendingHangout(charId, {
        description: meetup.description, at: { date: meetup.date, time: meetup.time }
      })
      game.markInvitation(charId)
    }
    afterReachOut({ charId, character, reply: entry })
    deliverLoveTopic(charId, opening.loveTexts?.[key])
  }
}

/** Whether the reader's own timetable has already spoken for the slot. */
function readerBookedAt(day: number, half: TimeSlot): boolean {
  return playerClassNow(day, half) !== null || shiftNow(day, half) !== null || readerBooked({ date: day, time: half })
}

/** Whether the slot is the reader's to spend: nothing on his timetable and no plan on it. */
function readerFreeAt(day: number, half: TimeSlot, events: readonly CalendarEvent[]): boolean {
  if (readerBookedAt(day, half)) return false
  return !events.some((event) => event.date === day && event.time === half)
}

/**
 * The occasion somebody could ask the reader along to this slot: one is on, he is free to go,
 * and he has not already let an invitation to it go.
 */
export function askOccasionFor(day: number, half: TimeSlot, view: SlotAskerView): Occasion | null {
  const game = useGameStore.getState()
  if (!readerFreeAt(day, half, view.events)) return null
  const occasion = outingOccasionAt(day, half, game.calendar)
  if (!occasion || game.occasionsDeclined.includes(occasion.id)) return null
  return occasion
}

/**
 * Who asks him to the slot's occasion when the ordinary roll picked nobody, as a charKey: any
 * contact who would reach out at all and is free to, those the slot places nowhere first.
 */
export function pickOccasionAsker(
  day: number,
  half: TimeSlot,
  view: SlotAskerView,
  overlay: NpcSlotOverlay | null = null,
  reserved?: ReadonlySet<string>
): string | null {
  const game = useGameStore.getState()
  const conversations = Object.fromEntries(Object.entries(game.bunnyboard.conversations).map(([id, chat]) => [id, shownConversation(chat, chatClockOf(game))!]))
  const target = globalSlotOf(day, half)

  // Everybody the overlay for this slot has spending it with somebody.
  const grouped = new Set<string>()
  if (overlay && overlay.date === day && overlay.time === half) {
    for (const group of overlay.groups) for (const member of group.members) grouped.add(member)
  }

  const candidates: OccasionAskCandidate[] = []
  for (const charId of game.chars) {
    if (reserved?.has(charId) || heldReplyDueAt(game.bunnyboard.conversations[charId]?.heldReply, day, half)) continue
    if (askChanceFor(charId, day, half, view, 1) <= 0) continue
    if (charUnavailableNow(charId, day, half)) continue
    // She is already asking him something else.
    if (conversations[charId]?.pendingHangout) continue
    // Her own backoff still counts; the roster's spell of quiet does not.
    const declined = conversations[charId]?.declined ?? 0
    const gap = declineCooldownSlots(declined)
    if (declined > 0 && !askCooldownOver(lastInviteSlotOf(conversations[charId]), target, gap)) {
      continue
    }
    candidates.push({
      charId,
      loose: !grouped.has(charId) && charStandingHauntAt(charId, day, half) === null
    })
  }

  const picked = drawOccasionAsker(candidates)
  const character = picked ? game.characters[picked] : null
  return character ? charKeyOf(character.firstName, character.lastName) : null
}

/** Her odds this slot, or 0 if she would not reach out. */
function askChanceFor(
  charId: string,
  date: number,
  time: TimeSlot,
  view: SlotAskerView,
  slotMultiplier: number
): number {
  const game = useGameStore.getState()
  const info = view.charInfo[charId]
  const flags = info?.flags ?? emptyFlags()
  // Blocked settles this ahead of any disposition band.
  if (!info || !flags.gaveContactInfo || flags.blocked) return 0
  // One of the days she stays in, or the worst of a cold: a plan already made still stands, but
  // she starts nothing.
  if (isHomebound(game.characters[charId], info, date, time)) return 0

  return askChanceOf(
    {
      isLover: flags.isLover,
      disposition: dispositionOf(affectionFor(info, date, game.characters[charId])),
      lonely: npcFriendsOf(view.npcRelationships, charId, game.chars).length === 0
    },
    slotMultiplier
  )
}

/**
 * Who is texting the reader to ask him out this slot, as charKeys — that is how
 * the reply names them back, the same currency the classifier uses.
 */
export function pickSlotAskers(
  date?: number,
  time?: TimeSlot,
  view: SlotAskerView = useGameStore.getState(),
  reserved?: ReadonlySet<string>
): string[] {
  const game = useGameStore.getState()
  const day = date ?? game.date
  const half = time ?? game.time
  const booked = readerBookedAt(day, half)

  const picked: string[] = []
  const chosen = new Set<string>()
  const take = (charId: string): void => {
    const character = game.characters[charId]
    if (!character || chosen.has(charId)) return
    chosen.add(charId)
    picked.push(charKeyOf(character.firstName, character.lastName))
  }

  for (const event of view.events) {
    if (event.date !== day || event.time !== half) continue
    // Every attendee in the city not already asking about another plan. A plan overrides the
    // dice but not a block, so the block is tested here as well.
    const reachable = event.charIds.filter(
      (charId) =>
        !chosen.has(charId) &&
        game.characters[charId] &&
        !view.charInfo[charId]?.flags?.blocked &&
        !charAwayNow(charId, day)
    )
    const carrier = reachable.find(charId => heldReplyDueAt(game.bunnyboard.conversations[charId]?.heldReply, day, half))
    if (carrier) {
      chosen.add(carrier)
      continue
    }
    // A free one first; one with class or work texts anyway, to meet him before or after it.
    const messenger = reachable.find(charId => reserved?.has(charId) && !charBusyNow(charId, day, half))
      ?? reachable.find((charId) => !charBusyNow(charId, day, half)) ?? reachable[0]
    if (messenger) take(messenger)
  }

  // A booked slot rolls nobody; the plan branch above stays outside this.
  if (booked) return picked

  const target = globalSlotOf(day, half)
  const conversations = Object.fromEntries(Object.entries(game.bunnyboard.conversations).map(([id, chat]) => [id, shownConversation(chat, chatClockOf(game))!]))
  // One invitation, then a spell of quiet, whoever sent it.
  let newest: number | null = null
  for (const conversation of Object.values(conversations)) {
    const last = lastInviteSlotOf(conversation)
    if (last !== null && (newest === null || last > newest)) newest = last
  }
  if (!askCooldownOver(newest, target, ASK_QUIET_SLOTS)) return picked

  const modulation = slotAskMultiplier(day, half, game.calendar.season)
  const seenLastSlot = inSceneLastSlot(day, half)
  const candidates: SlotAskCandidate[] = []
  for (const charId of game.chars) {
    if (chosen.has(charId) || reserved?.has(charId) || heldReplyDueAt(game.bunnyboard.conversations[charId]?.heldReply, day, half)) continue
    // She just spent the hour with him: only the plan branch above lets her text.
    if (seenLastSlot.has(charId)) continue
    if (charUnavailableNow(charId, day, half)) continue
    // She does not ask twice in a row, and waits longer each time he does not come.
    const gap = declineCooldownSlots(conversations[charId]?.declined ?? 0)
    if (!askCooldownOver(lastInviteSlotOf(conversations[charId]), target, gap)) continue
    const chance = askChanceFor(charId, day, half, view, modulation)
    if (chance > 0) candidates.push({ charId, chance })
  }
  for (const charId of rollSlotAskers(candidates)) take(charId)
  return picked
}

/**
 * Who texts the reader just to talk this slot, as a charKey, or null: one contact at most, none in
 * `taken` (whoever the slot already has texting him) and none with a plan in it. A girl away for
 * spring break may; one in class or at work, whose thread is shut, may not.
 */
export function pickSlotReachOut(
  date: number,
  time: TimeSlot,
  view: SlotAskerView,
  taken: ReadonlySet<string>
): string | null {
  const game = useGameStore.getState()
  const conversations = Object.fromEntries(Object.entries(game.bunnyboard.conversations).map(([id, chat]) => [id, shownConversation(chat, chatClockOf(game))!]))
  const target = globalSlotOf(date, time)

  // One reach-out, then a spell of quiet, whoever sent it.
  let newest: number | null = null
  for (const conversation of Object.values(conversations)) {
    const last = lastReachOutSlotOf(conversation)
    if (last !== null && (newest === null || last > newest)) newest = last
  }
  if (!askCooldownOver(newest, target, REACH_OUT_QUIET_SLOTS)) return null

  const candidates: SlotAskCandidate[] = []
  for (const charId of game.chars) {
    if (taken.has(charId) || heldReplyDueAt(game.bunnyboard.conversations[charId]?.heldReply, date, time)) continue
    if (plannedWith(charId, date, time, view.events)) continue
    if (charBusyNow(charId, date, time)) continue
    const conversation = conversations[charId]
    if (conversation?.pendingHangout) continue
    const info = view.charInfo[charId]
    if (!info || !isFeedContact(info)) continue
    // Her thread has to have gone quiet, and longer for every reach-out of hers left unanswered.
    const gap = reachOutGapSlots(unansweredReachOuts(shownMessages(conversation?.messages ?? [], chatClockOf(game))).length)
    if (!askCooldownOver(lastTextSlotOf(conversation), target, gap)) continue
    const chance = reachOutChanceOf(
      info.flags?.isLover ?? false,
      dispositionOf(affectionFor(info, date, game.characters[charId]))
    )
    if (chance > 0) candidates.push({ charId, chance })
  }

  const picked = rollSlotReachOut(candidates)
  const character = picked ? game.characters[picked] : undefined
  return character ? charKeyOf(character.firstName, character.lastName) : null
}

/**
 * What a slot's love-life texts are drawn from: the couples the ending saw argue, and what his
 * advice came to.
 */
export interface LoveTextInput {
  argued: readonly Pick<NpcCouple, 'a' | 'b'>[]
  outcomes: readonly NpcAdviceOutcome[]
}

/**
 * Who texts the reader about her love life as `(date, time)` opens, each by charId with what it is
 * about: a girl saying how his advice went first, then at most one venting about her partner or
 * asking about her crush. None in `taken`, and each a contact of his on the roster. A turn-down
 * given because her crush is dating somebody else carries its outcome's `taken`, and a break-up
 * he advised at an earlier slot its `later`.
 */
export function pickSlotLoveTexts(
  date: number,
  time: TimeSlot,
  view: SlotAskerView,
  taken: ReadonlySet<string>,
  love: LoveTextInput,
  carriesLove?: ReadonlySet<string>
): Array<LoveText & Pick<NpcAdviceOutcome, 'charId' | 'taken' | 'later'>> {
  const game = useGameStore.getState()
  const conversations = game.bunnyboard.conversations
  const busy = new Set(taken)
  const picked: Array<LoveText & Pick<NpcAdviceOutcome, 'charId' | 'taken' | 'later'>> = []
  /** A contact on the roster nobody has texting him about anything else this slot. */
  const reachable = (charId: string): boolean =>
    !busy.has(charId) &&
    game.chars.includes(charId) &&
    isFeedContact(view.charInfo[charId]) &&
    !conversations[charId]?.pendingHangout

  /** She trusts him, as she must to tell him about her love life. */
  const trusting = (charId: string): boolean => {
    const info = view.charInfo[charId]
    return info !== undefined && isTrusted(affectionFor(info, date, game.characters[charId]))
  }

  for (const { charId, about, result, taken: seeing, later } of love.outcomes) {
    // A break-up he advised at an earlier slot is told him only while she still trusts him.
    if (!reachable(charId) || (later && !trusting(charId))) continue
    busy.add(charId)
    picked.push({
      charId,
      about,
      kind: result,
      ...(seeing ? { taken: seeing } : {}),
      ...(later ? { later } : {})
    })
  }

  /** Free to text him about this now: trusted, no plan with him this slot, not in class or at work. */
  const free = (charId: string): boolean => {
    if (!reachable(charId) || !trusting(charId)) return false
    return (carriesLove?.has(charId) || !plannedWith(charId, date, time, view.events)) && !charBusyNow(charId, date, time)
  }
  const map = view.npcRelationships
  const vents: LoveTextCandidate[] = []
  for (const { a, b } of love.argued) {
    if (npcPairOf(map, a, b)?.dating === undefined) continue
    if (free(a)) vents.push({ charId: a, about: b })
    if (free(b)) vents.push({ charId: b, about: a })
  }
  const freeToDate = (charId: string): boolean =>
    isFreeToDate(map, charId, game.characters[charId], view.charInfo[charId]?.flags)
  const advisers: LoveTextCandidate[] = []
  for (const charId of game.chars) {
    if (!free(charId) || !freeToDate(charId)) continue
    if (view.charInfo[charId]?.flags?.hasCrush) continue
    const crushes = npcCrushesOf(map, charId, game.chars).filter(
      (target) => !crushAskedOf(map, charId, target) && freeToDate(target)
    )
    if (crushes.length === 0) continue
    advisers.push({ charId, about: crushes[Math.floor(Math.random() * crushes.length)] })
  }
  const rolled = rollLoveText(vents, advisers)
  if (rolled) picked.push(rolled)
  return picked
}

/** Love-life news can wait for a free opening without being rolled again. */
export function deferredLoveAtOpening(date: number, time: TimeSlot, view: SlotAskerView):
  Array<NonNullable<Conversation['deferredLove']> & { charId: string }> {
  return Object.values(useGameStore.getState().bunnyboard.conversations).flatMap(({ charId, deferredLove, heldReply }) =>
    deferredLove && isFeedContact(view.charInfo[charId]) && !charUnavailableNow(charId, date, time) &&
    !heldReplyDueAt(heldReply, date, time) ? [{ charId, ...deferredLove }] : [])
}

/** Banks love-life news the opening could not deliver because a reply was already written. */
export function keepDeferredLove(entries: SlotOpening['deferredLoveTexts']): void {
  if (!entries) return
  useGameStore.setState(state => {
    const conversations = { ...state.bunnyboard.conversations }
    for (const [charId, deferredLove] of Object.entries(entries)) {
      const chat = conversations[charId]
      if (chat && !chat.deferredLove) conversations[charId] = { ...chat, deferredLove }
    }
    return { bunnyboard: { ...state.bunnyboard, conversations } }
  })
}

/** Files a love-life topic once its carrier text has been delivered. */
function deliverLoveTopic(charId: string, love: LoveText | undefined): void {
  if (!love) return
  const game = useGameStore.getState()
  const chat = game.bunnyboard.conversations[charId]
  if (chat?.deferredLove?.kind === love.kind && chat.deferredLove.about === love.about) {
    const { deferredLove: _deferred, ...rest } = chat
    useGameStore.setState({ bunnyboard: {
      ...game.bunnyboard, conversations: { ...game.bunnyboard.conversations, [charId]: rest }
    } })
  }
  if ((love.kind !== 'vent' && love.kind !== 'crush') || !loveTextStands(charId, love)) return
  game.setAdvice(charId, { kind: love.kind, about: love.about })
  if (love.kind === 'crush') {
    const live = useGameStore.getState()
    live.setNpcRelationships(withCrushAsked(live.npcRelationships, charId, love.about))
  }
}

/** Whether what a love-life text is about still stands as it is delivered. */
function loveTextStands(charId: string, love: LoveText): boolean {
  const pair = npcPairOf(useGameStore.getState().npcRelationships, charId, love.about)
  if (love.kind === 'vent') return pair?.dating !== undefined
  if (love.kind === 'crush') {
    return (
      pair?.dating === undefined &&
      pair?.crush?.includes(charId) === true &&
      !pair.crushAsked?.includes(charId)
    )
  }
  return true
}

/**
 * What `charId`'s invitation out of nowhere asks the reader to this slot — off what she is to him,
 * her day, the lectures they share and the map — or null for one she words as she likes. `round`
 * is the everyday asks already dealt.
 */
export function rollAskerInvite(
  charId: string,
  date: number,
  time: TimeSlot,
  view: SlotAskerView,
  round: ReadonlySet<EverydayAsk>
): HangoutInvite | null {
  const character = useGameStore.getState().characters[charId]
  const info = view.charInfo[charId]
  if (!character || !info) return null
  const flags = info.flags ?? emptyFlags()
  const intimate = flags.isLover || flags.benefits
  return rollHangoutInvite({
    lustful:
      hasTrait(character, 'Promiscuous') &&
      flags.hadSex &&
      isMoodLustful(character, date, info.moodCycleOffset ?? 0),
    intimate,
    friend: flags.isLover || flags.hasCrush || isPositive(affectionFor(info, date, character)),
    exam: sharedExamAhead(info, date, time),
    outings: outingsFor(info, date, time, intimate),
    round
  })
}

/**
 * The soonest midterm or final after this slot and at most {@link STUDY_LEAD_DAYS} out, in a
 * lecture she and the reader both take, or null.
 */
function sharedExamAhead(info: CharInfo, date: number, time: TimeSlot): StudyExam | null {
  const game = useGameStore.getState()
  const now = globalSlotOf(date, time)
  let soonest: { slot: number; exam: StudyExam } | null = null
  // In code order, so of two exams in one slot the lower code is kept.
  const classes = Object.values(game.classes).sort((a, b) =>
    a.code < b.code ? -1 : a.code > b.code ? 1 : 0
  )
  for (const entry of classes) {
    if (kindOf(entry) !== 'lecture') continue
    if (game.playerSchedule[entry.slot] !== entry.code) continue
    if (info.schedule?.[entry.slot] !== entry.code) continue
    // A class slot's low bit is its half of the day.
    const half = (entry.slot % 2) as TimeSlot
    for (const exam of ['midterm', 'final'] as const) {
      const on = examDateOf(entry, exam, game.calendar)
      if (on === null || on - date > STUDY_LEAD_DAYS) continue
      const slot = globalSlotOf(on, half)
      if (slot <= now || (soonest && slot >= soonest.slot)) continue
      soonest = { slot, exam: { className: entry.name, exam, date: on, time: half } }
    }
  }
  return soonest?.exam ?? null
}

/**
 * Where she could ask him along to this slot: any place the map shows but the dorms, open, and
 * not open-air under rain, none of her haunts nor her workplace, and the hotel only for a girl
 * who is `intimate` with him. In catalog order.
 */
function outingsFor(info: CharInfo, date: number, time: TimeSlot, intimate: boolean): string[] {
  const game = useGameStore.getState()
  const slot = shiftSlotOf(shiftWeekdayOf(date), time)
  const sky = weatherAt(game.weather, date, time)
  const haunts = new Set(Object.values(info.hiddenSchedule ?? {}).map(({ location }) => location))
  const workplace = info.job ? jobDefOf(info.job.jobId)?.locationId : undefined
  return [...LOCATIONS, ...NARRATIVE_LOCATIONS]
    .filter(
      (def) =>
        def.id !== LOWRISE_LOCATION &&
        def.id !== workplace &&
        !haunts.has(def.id) &&
        (intimate || def.id !== HOTEL_LOCATION) &&
        !isRainedOut(def.id, sky) &&
        isLocationOpen(def.id, slot) &&
        !placeClosedOn(def.id, date, game.calendar)
    )
    .map((def) => def.id)
}

/** The everyday asks dealt in the round still open, read off every invitation they marked. */
export function everydayRoundNow(): ReadonlySet<EverydayAsk> {
  const game = useGameStore.getState()
  const bySlot = new Map<number, EverydayAsk[]>()
  for (const conversation of Object.values(useGameStore.getState().bunnyboard.conversations)) {
    for (const message of shownMessages(conversation.messages, chatClockOf(game))) {
      if (message.sender !== 'contact' || !message.everydayAsk) continue
      const slot = globalSlotOf(message.date, message.time)
      bySlot.set(slot, [...(bySlot.get(slot) ?? []), message.everydayAsk])
    }
  }
  return everydayRoundOf(
    [...bySlot.entries()].sort(([a], [b]) => a - b).map(([, asks]) => asks)
  )
}

/**
 * The charIds who shared a scene with the reader in the slot before `(day, half)`.
 */
function inSceneLastSlot(day: number, half: TimeSlot): ReadonlySet<string> {
  const game = useGameStore.getState()
  const prev = prevSlot(day, half)
  if (game.date === prev.date && game.time === prev.time) return new Set(game.cast)
  const last = game.lastSlotCast
  if (last && last.date === prev.date && last.time === prev.time) return new Set(last.charIds)
  return new Set()
}

/**
 * The plan the reader has with this character this slot, if there is one — what turns her
 * invitation into a reminder.
 */
export function plannedWith(
  charId: string,
  date: number,
  time: TimeSlot,
  events: readonly CalendarEvent[] = useGameStore.getState().events
): CalendarEvent | null {
  return (
    events.find(
      (event) => event.date === date && event.time === time && event.charIds.includes(charId)
    ) ?? null
  )
}

/**
 * Files the invitations the slot opening wrote. `occasionId` is the occasion its askers were
 * asking him to, stamped onto every one of them that is not a reminder about a plan;
 * `everydayAsks` the everyday ask each charKey's invitation was rolled into, stamped onto hers,
 * and `inviteKinds` what each was rolled into asking.
 */
export function deliverSlotHangouts(
  hangouts: SlotIntroResponse['hangouts'],
  occasionId?: string,
  everydayAsks: Readonly<Record<string, EverydayAsk>> = {},
  inviteKinds: Readonly<Record<string, InviteKind>> = {},
  folded?: Pick<SlotOpening, 'foldedOwedReplies' | 'loveTexts'>
): void {
  for (const hangout of hangouts ?? []) {
    const game = useGameStore.getState()
    const charId = game.charKeyToId[hangout.char]
    if (!charId || contactIdle(charId)) continue

    const text = hangout.text?.trim()
    const description = hangout.description?.trim()
    if (!text || !description) continue
    // She would not ask twice: an invitation still waiting stands.
    if (game.bunnyboard.conversations[charId]?.pendingHangout) continue
    // Nor would somebody who has blocked him invite him anywhere.
    if (game.charInfo[charId]?.flags?.blocked) continue
    // Nor somebody who is not in the city this week.
    if (charAwayNow(charId)) continue

    // Two people who agreed to meet up have exchanged numbers.
    addContact(charId)
    const message = chatMessage('contact', text)
    // Marked only once it is delivered: what the round of everyday asks is read back off.
    const ask = everydayAsks[hangout.char]
    if (ask) message.everydayAsk = ask
    const kind = inviteKinds[hangout.char]
    if (kind) message.inviteKind = kind
    deliver(charId, message)
    // A reminder about a plan already on the calendar is not an invitation and starts no cooldown.
    const reminder = plannedWith(charId, game.date, game.time) !== null
    if (!reminder) useGameStore.getState().markInvitation(charId)
    useGameStore.getState().setPendingHangout(charId, {
      description,
      ...(occasionId && !reminder ? { occasionId } : {})
    })
    if (reminder) {
      const debt = folded?.foldedOwedReplies?.[charId]
      const character = game.characters[charId]
      if (debt && character && clearOwedReply(charId, debt)) {
        afterReachOut({ charId, character, reply: { ...hangout, texts: [text] } })
      }
      deliverLoveTopic(charId, folded?.loveTexts?.[hangout.char])
    }
    deliverBunnybotInvitationTip()
  }
}

/** Files the breakup texts the slot opening wrote for the lovers he left. */
export function deliverSlotBreakups(breakups: SlotIntroResponse['breakups']): void {
  for (const breakup of breakups ?? []) {
    const game = useGameStore.getState()
    const charId = game.charKeyToId[breakup.char]
    if (!charId) continue

    // She can only text a number he has, and not one she has blocked him on.
    const flags = game.charInfo[charId]?.flags
    if (!flags?.gaveContactInfo || flags.blocked) continue

    deliverContactTexts(charId, breakup.texts, 4)
  }
}

/** Files the texts the slot opening wrote for the girls leaving campus for spring break. */
export function deliverSpringBreakTexts(entries: SlotIntroResponse['springBreakTexts']): void {
  for (const entry of entries ?? []) {
    const game = useGameStore.getState()
    const charId = game.charKeyToId[entry.char]
    if (!charId) continue

    // Only a girl the pick sent away says she is going, and only one who would tell him.
    if (!game.springBreakAway?.includes(charId)) continue
    const info = game.charInfo[charId]
    const affection = affectionFor(info, game.date, game.characters[charId])
    if (!sendsSpringBreakNotice(info, affection)) continue

    deliverContactTexts(charId, entry.texts, 3)
  }
}

/** Files the texts the slot opening wrote for the graduate back in town for Homecoming. */
export function deliverHomecomingTexts(entries: SlotIntroResponse['homecomingTexts']): void {
  for (const entry of entries ?? []) {
    const game = useGameStore.getState()
    const charId = game.charKeyToId[entry.char]
    if (!charId) continue

    // Only the girl the boundary settled is back, and she can only text a number he has.
    if (homecomingVisitorNow() !== charId) continue
    const flags = game.charInfo[charId]?.flags
    if (!flags?.gaveContactInfo || flags.blocked) continue

    deliverContactTexts(charId, entry.texts, 3)
  }
}

/**
 * Files the texts of the girls the slot opening rolled to reach out, `loveTexts` saying which are
 * about somebody's love life: a vent or a question about a crush stands its answers under her
 * thread, and is dropped whole where what it was about no longer stands.
 */
export function deliverSlotReachOuts(
  reachOuts: SlotIntroResponse['reachOuts'],
  loveTexts: Readonly<Record<string, LoveText>> = {}
): void {
  for (const entry of reachOuts ?? []) {
    const game = useGameStore.getState()
    const charId = game.charKeyToId[entry.char]
    if (!charId || contactIdle(charId)) continue

    // She can only text a number he has, and not one she has blocked him on.
    if (!isFeedContact(game.charInfo[charId])) continue
    // An invitation of hers still standing outranks just talking.
    if (game.bunnyboard.conversations[charId]?.pendingHangout) continue
    const love = loveTexts[entry.char]
    if (love && !loveTextStands(charId, love)) {
      deliverLoveTopic(charId, love)
      continue
    }

    // Mods hang what they add on the texts she just sent, so only once there are some.
    const character = game.characters[charId]
    const deferred = game.bunnyboard.conversations[charId]?.deferredLove
    if (deliverContactTexts(charId, entry.texts, deferred && love ? 1 : 3, true).length > 0 && character) {
      afterReachOut({ charId, character, reply: entry })
    }
    deliverLoveTopic(charId, love)
  }
}

/**
 * Sends a run of texts a mod wrote for a contact as her reaching out: at most three, the first
 * marked as her reaching out, stamped with the slot or with `options.at`. Sends nothing where her
 * own reach-out would not land, or once `options.run` has gone stale. Answers the ids it filed,
 * in order. No mod hears it as a reach-out, and it saves nothing itself.
 */
export function sendLateText(
  charId: string,
  texts: readonly string[],
  options: { at?: { date: number; time: TimeSlot }; run?: object } = {}
): string[] {
  const game = useGameStore.getState()
  if (game.playthroughId === null) return []
  if (options.run && runStale(options.run)) return []
  if (!game.characters[charId]) return []
  // She can only text a number he has, and not one she has blocked him on.
  if (!isFeedContact(game.charInfo[charId])) return []
  // An invitation of hers still standing outranks just talking.
  if (game.bunnyboard.conversations[charId]?.pendingHangout) return []
  return deliverContactTexts(charId, texts, 3, true, options.at)
}

/**
 * Files a run of a contact's messages, blanks dropped and at most `cap` of them; `reachOut`
 * marks the first as her reaching out, and `at` stamps them with another slot than the clock's.
 * Answers the ids it filed, in order.
 */
function deliverContactTexts(
  charId: string,
  texts: readonly string[] | undefined,
  cap: number,
  reachOut = false,
  at?: { date: number; time: TimeSlot }
): string[] {
  // A custom endpoint's JSON is not held to the schema, so a lone string is not a run of texts.
  const kept = (Array.isArray(texts) ? texts : [])
    .map((text) => (typeof text === 'string' ? text.trim() : ''))
    .filter(Boolean)
    .slice(0, cap)
  return kept.map((text, index) => {
    const message = chatMessage('contact', text)
    if (at) {
      message.date = at.date
      message.time = at.time
    }
    if (reachOut && index === 0) message.reachOut = true
    deliver(charId, message)
    return message.id
  })
}

/**
 * A plan is coordinated by text, so whoever the reader has agreed one with is on his phone —
 * every name he has learned among the attendees, filed once each.
 */
export function addPlanContacts(events: readonly CalendarEvent[]): void {
  const seen = new Set<string>()
  for (const event of events) {
    for (const charId of event.charIds) {
      if (seen.has(charId)) continue
      seen.add(charId)
      if (!useGameStore.getState().charInfo[charId]?.nameKnown) continue
      addContact(
        charId,
        1,
        (name) => contactInfoLine(name, genderOf(useGameStore.getState().characters[charId]))
      )
    }
  }
}

/** Tells the reader which characters have backed out of a plan, and what took them. */
export function deliverEventCancellations(
  cancellations: readonly EventCancellation[]
): void {
  for (const { charId, reason, jobId } of cancellations) {
    const character = useGameStore.getState().characters[charId]
    if (!character) continue
    // A stranger dropped from a plan gets no text naming her.
    if (!useGameStore.getState().charInfo[charId]?.flags?.gaveContactInfo) continue
    const they = pronounsOf(character).they
    const employer = reason === 'shift' && jobId ? jobDefOf(jobId)?.employer : null
    const because =
      reason === 'away'
        ? `${they} is away for spring break`
        : reason === 'class'
          ? `${they} remembered ${they} had class`
          : employer
            ? `${they} has a shift at ${employer} then`
            : `${they} remembered ${they} had a shift`
    deliver(
      charId,
      chatMessage(
        'system',
        `${character.firstName} cancelled your scheduled event because ${because}.`
      )
    )
  }
}

/** Opens deliveries once their landing is available, including a deferred block. */
export function releaseHeldReplies(openingEvents: readonly CalendarEvent[] = []): void {
  const game = useGameStore.getState()
  const clock = chatClockOf(game)
  const events = openingEvents.length ? [...game.events, ...openingEvents] : game.events
  for (const chat of Object.values(game.bunnyboard.conversations)) {
    const held = chat.heldReply
    if (!held || !heldReplyShown(held, clock)) continue
    const pending = chat.messages.some(message => message.awaitingReply)
    const eligible = !chat.pendingHangout && !game.charInfo[chat.charId]?.flags.blocked && !charAwayNow(chat.charId)
    const meetup = eligible ? heldMeetupAtLanding(held, clock, pending) : null
    const plan = eligible && !pending && !held.blocked ? plannedWith(chat.charId, clock.date, clock.time, events) : null
    const invitation = plan ?? meetup
    const inviteId = meetup ? chat.messages.findLast(message =>
      held.messageIds.includes(message.id) && Boolean(message.text.trim()) && !message.error
    )?.id : undefined
    const { heldReply: _held, ...rest } = chat
    useGameStore.setState(state => ({ bunnyboard: { ...state.bunnyboard, conversations: {
      ...state.bunnyboard.conversations,
      [chat.charId]: { ...rest,
        unread: chat.unread + (held.opened ? 0 : chat.messages.filter(message => held.messageIds.includes(message.id) && messageShown(message, clock)).length),
        ...(invitation ? { pendingHangout: {
          description: invitation.description, at: { date: invitation.date, time: invitation.time }
        } } : {}),
        ...(plan && meetup && globalSlotOf(meetup.date, meetup.time) > globalSlotOf(clock.date, clock.time)
          ? { queuedMeetup: { ...meetup, from: { date: clock.date, time: clock.time } } } : {}),
        ...(inviteId ? { messages: chat.messages.map(message =>
          message.id === inviteId ? { ...message, invite: true as const } : message
        ) } : {}),
        ...(held.summary ? { summary: held.summary } : {}),
        ...(pending ? { heldReply: { ...held, opened: true as const } } : {})
      }
    } } }))
    if (held.blocked) blockContact(chat.charId, 0)
  }
}

/** A slot's messages become available at its landing, or at an interlude held before it. */
export function openChatSlot(openingEvents: readonly CalendarEvent[] = []): void {
  const game = useGameStore.getState()
  const clock: ChatClock = { date: game.date, time: game.time,
    ...(game.interlude?.now.clock === 'late-night' ? { night: true } : {}) }
  const before = chatClockOf(game)
  const conversations = Object.fromEntries(Object.entries(game.bunnyboard.conversations).map(([id, chat]) => {
    const unread = unreadAfterOpening(chat, before, clock)
    return [id, unread === chat.unread ? chat : { ...chat, unread }]
  }))
  useGameStore.setState({ chatShownThrough: clock, bunnyboard: { ...game.bunnyboard, conversations } })
  releaseHeldReplies(openingEvents)
  const after = useGameStore.getState()
  for (const chat of Object.values(after.bunnyboard.conversations)) {
    const queued = chat.queuedMeetup
    if (!queued || globalSlotOf(queued.from.date, queued.from.time) >= globalSlotOf(clock.date, clock.time)) continue
    const { queuedMeetup: _queued, ...rest } = chat
    const expired = globalSlotOf(queued.date, queued.time) < globalSlotOf(clock.date, clock.time)
    if (!expired && (chat.pendingHangout || chat.heldReply)) continue
    const available = !expired && !after.charInfo[chat.charId]?.flags.blocked && !charAwayNow(chat.charId)
    useGameStore.setState(state => ({ bunnyboard: { ...state.bunnyboard, conversations: {
      ...state.bunnyboard.conversations, [chat.charId]: {
        ...rest, ...(available ? { pendingHangout: {
          description: queued.description, at: { date: queued.date, time: queued.time }
        } } : {})
      }
    } } }))
  }
}

/** Restarts a saved player turn whose background reply did not finish before the save. */
export function resumeHeldReplies(): void {
  for (const chat of Object.values(useGameStore.getState().bunnyboard.conversations)) {
    void resumeHeldReply(chat)
  }
}

/** A reply restarted after a load answers a late-night text from that night, as it first did. */
function answeringGameOf(chat: Conversation): TextingGame {
  const game = useGameStore.getState()
  const last = waitingText(chat.messages)
  if (!last?.late || game.interlude?.now.clock === 'late-night') return game
  return { ...game, interlude: { now: { from: prevSlot(last.date, last.time), clock: 'late-night' } } }
}

function resumeHeldReply(chat: Conversation): Promise<void> | null {
  const game = answeringGameOf(chat)
  const last = waitingText(chat.messages)
  if (!last || inFlight.has(chat.charId)) return null
  const character = game.characters[chat.charId]
  if (!character) return null
  const asleep = chat.heldReply?.asleep
  const away = chat.heldReply?.away
  const waitingIndex = chat.messages.indexOf(last)
  const messages = chat.messages.filter((message, index) => index <= waitingIndex || !message.error || message.sender !== 'system')
  const source = messages.find(message => message.id === chat.heldReply?.firstPlayerId) ?? last
  const sentAt = source.late ? prevSlot(source.date, source.time) : source
  const due = chat.heldReply?.until ?? nextSlot(sentAt.date, sentAt.time)
  const held = messageShown(due, game) ? { date: game.date, time: game.time } : due
  useGameStore.setState(state => ({ bunnyboard: { ...state.bunnyboard, conversations: {
    ...state.bunnyboard.conversations,
    [chat.charId]: { ...chat,
      messages: messages.filter(message => !chat.heldReply?.messageIds.includes(message.id)),
      heldReply: { until: held, firstPlayerId: chat.heldReply?.firstPlayerId ?? last.id, messageIds: [],
        ...(asleep ? { asleep } : {}),
        ...(away === undefined ? {} : { away }),
        ...(messageShown({ ...held, afterNight: asleep }, chatClockOf(game)) ? { opened: true as const } : {})
      } }
  } } }))
  const conversation = { ...useGameStore.getState().bunnyboard.conversations[chat.charId], messages: [...shownMessages(messages.filter(message => message.id !== last.id && !chat.heldReply?.messageIds.includes(message.id)), chatClockOf(game))] }
  const heldPlan = plannedWith(chat.charId, held.date, held.time)
  const begin = (imageData?: string): Promise<void> => runReply(chat.charId, character, conversation, last,
    buildTextingPrompt(character, game.charInfo[chat.charId], conversation, last.text,
      { ...textingState(game, chat.charId), heldUntil: held,
        ...(heldPlan ? { heldPlan: heldPlan.description } : {}),
        commitment: asleep || away !== undefined ? undefined : charCommitmentAt(chat.charId, sentAt.date, sentAt.time) ?? undefined,
        ...(asleep ? { asleep } : {}), ...(away === undefined ? {} : { away }) }, readerBlockOf({ ...game, ...textingClockOf(game) }),
      undefined, last.outgoingPhoto, imageData), 0, null, held)
  // Clears the busy mark once this turn's reply settles, unless a newer turn owns the thread.
  const settle = (reply: Promise<void>): Promise<void> => {
    const owned = inFlight.get(chat.charId)
    return reply.finally(() => {
      if (inFlight.get(chat.charId) !== owned) return
      inFlight.delete(chat.charId)
      useBunnyboardStore.getState().setTextBusy(chat.charId, false)
    })
  }
  useBunnyboardStore.getState().setTextBusy(chat.charId, true)
  const photo = last.outgoingPhoto
  if (photo?.kind !== 'image' || photo.description || !game.playthroughId || !modIsOn(OUTGOING_IMAGE_STORAGE_MOD)) {
    return settle(begin()).catch(error => console.warn('[texting] could not resume reply', error))
  }
  // She has not described the image yet, so it is read back from disk and sent again.
  const claim: TextFlight = { held, abandoned: false, abortLead: () => {}, pacer: {
    push: () => {}, drain: async () => {}, cancel: () => { claim.abandoned = true }
  } }
  inFlight.set(chat.charId, claim)
  return settle(storedChatImage(game.playthroughId, chat.charId, photo.file).then(data => {
    if (claim.abandoned || inFlight.get(chat.charId) !== claim || useGameStore.getState().loads !== game.loads) return
    return settle(begin(data))
  })).catch(error => console.warn('[texting] could not resume reply', error))
}

/** A stored chat image as base64, or nothing when the Photo mod cannot read it back. */
async function storedChatImage(playthroughId: string, charId: string, file: string): Promise<string | undefined> {
  try {
    const result = await invoke<Uint8Array>(OUTGOING_IMAGE_STORAGE_MOD, 'read', [playthroughId, charId, file])
    return result.ok ? bytesToBase64(new Uint8Array(result.data)) : undefined
  } catch {
    return undefined
  }
}
