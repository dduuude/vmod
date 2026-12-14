import { heldReplyShown, type ChatClock } from './chatVisibility'
import { seededRand } from './hash'
import { OWED_REPLY_CHANCE } from './odds'
import type { Disposition } from './relationship'
import type { ChatMessage, Conversation, OwedReply, TimeSlot } from './types'

type Slot = { date: number; time: TimeSlot }

const slotNumber = ({ date, time }: Slot): number => date * 2 + time

/** Texts in the turn the contact read before the scene. */
export function owedTexts(messages: readonly ChatMessage[], debt: OwedReply): ChatMessage[] {
  const first = messages.findIndex(message => message.id === debt.firstPlayerId)
  const last = messages.findIndex(message => message.id === debt.lastPlayerId)
  if (first < 0 || last < first) return []
  return messages.slice(first, last + 1).filter(message => message.sender === 'player')
}

/** Which scene met the contact while this reply was held. */
export function sawOwedTextsAt(debt: OwedReply | undefined, slot: Slot): boolean {
  return debt !== undefined && slotNumber(debt.seenAt) === slotNumber(slot)
}

/** An owed turn uses the same roll if the opening is requested again. */
export function rollsOwedReply(debt: OwedReply, disposition: Disposition, lover: boolean): boolean {
  return seededRand(`owed-reply:${debt.lastPlayerId}`)() < OWED_REPLY_CHANCE[lover ? 'lover' : disposition]
}

/** The phone can display one opening exchange, even when it has several reasons to arrive. */
export function landingTextKind(
  plan: boolean, owed: boolean, held: boolean, love: boolean
): 'plan' | 'owed' | 'held' | 'love' | null {
  if (plan && (owed || !held)) return 'plan'
  if (owed) return 'owed'
  if (held) return 'held'
  return love ? 'love' : null
}

/** Drops the hidden turn and keeps its player texts for the scene and the later answer. */
export function dropHeldReply(chat: Conversation, seenAt: Slot): Conversation {
  const { heldReply, ...rest } = chat
  if (!heldReply) return chat
  const first = chat.messages.findIndex(message => message.id === heldReply.firstPlayerId)
  const player = first < 0 ? [] : chat.messages.slice(first).filter(message => message.sender === 'player')
  const last = player.at(-1)
  const readIds = new Set(player.map(message => message.id))
  const hidden = new Set(heldReply.opened ? [] : heldReply.messageIds)
  const messages = chat.messages.flatMap((message, index) => {
    if (hidden.has(message.id) || (first >= 0 && index > first && message.sender === 'system' && message.error)) return []
    if (!readIds.has(message.id)) return [message]
    const { awaitingReply: _waiting, ...read } = message
    return [{ ...read, readByContact: true as const }]
  })
  return {
    ...rest, messages,
    ...(last ? { owedReply: { firstPlayerId: heldReply.firstPlayerId, lastPlayerId: last.id, seenAt } } : {})
  }
}

/** A written or still-pending held reply owns her text at its due landing, including overdue recovery. */
export function heldReplyDueAt(held: Conversation['heldReply'], date: number, time: TimeSlot): boolean {
  return held !== undefined && held.until.date * 2 + held.until.time <= date * 2 + time
}

/** An invitation moves out of the hold only once it can actually be read. */
export function heldMeetupAtLanding(held: Conversation['heldReply'], clock: ChatClock, pending: boolean) {
  if (!held?.meetup || pending || held.blocked || !heldReplyShown(held, clock)) return null
  return slotNumber(held.meetup) >= slotNumber(clock) ? held.meetup : null
}

/** Accept a concrete time that is later than the message and still possible on delivery. */
export function heldMeetupOf(
  reply: { playerAsked?: boolean; characterOffered?: boolean; description?: string; date?: number; time?: number },
  sent: Slot,
  delivery: Slot
): NonNullable<NonNullable<Conversation['heldReply']>['meetup']> | null {
  const { date, time } = reply
  const description = typeof reply.description === 'string' ? reply.description.trim() : ''
  if (!(reply.playerAsked === true || reply.characterOffered === true) || !description ||
    typeof date !== 'number' || !Number.isSafeInteger(date) || date < 0 || (time !== 0 && time !== 1)) return null
  const meetup = { date, time, description } as const
  return slotNumber(meetup) > slotNumber(sent) && slotNumber(meetup) >= slotNumber(delivery) ? meetup : null
}
