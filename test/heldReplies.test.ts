import { describe, expect, it } from 'vitest'
import { dropHeldReply, heldMeetupAtLanding, heldMeetupOf, heldReplyDueAt, landingTextKind, owedTexts, rollsOwedReply } from '@shared/heldReplies'
import type { Conversation } from '@shared/types'

describe('a contact reads the held exchange before the scene', () => {
  it('keeps the reader texts and removes the held text, photo, invitation and block once', () => {
    const at = { date: 7, time: 1 } as const
    const until = { date: 8, time: 0 } as const
    const chat: Conversation = {
      charId: 'contact', unread: 0, summary: 'previous exchange',
      heldReply: { firstPlayerId: 'first', messageIds: ['reply', 'photo'], until,
        blocked: true, meetup: { ...until, description: 'Meet for dinner' } },
      messages: [
        { ...at, id: 'older', sender: 'player', text: 'Earlier' },
        { ...at, id: 'first', sender: 'player', text: 'First', awaitingReply: true },
        { ...at, id: 'last', sender: 'player', text: 'Next' },
        { ...until, id: 'reply', sender: 'contact', text: 'Hidden reply' },
        { ...until, id: 'photo', sender: 'contact', text: '', ex: { example: { v: '1', data: 'picture' } } },
        { ...at, id: 'retry', sender: 'system', text: 'Retry', error: true }
      ]
    }
    const dropped = dropHeldReply(chat, at)
    expect(dropped.heldReply).toBeUndefined()
    expect(dropped.pendingHangout).toBeUndefined()
    expect(dropped.messages.map(message => message.id)).toEqual(['older', 'first', 'last'])
    expect(owedTexts(dropped.messages, dropped.owedReply!).map(message => message.readByContact)).toEqual([true, true])
    expect(dropped.messages.some(message => message.awaitingReply)).toBe(false)
    expect(dropHeldReply(dropped, until)).toBe(dropped)
  })
})

describe('a held reply takes her invitation or reach-out at its landing', () => {
  it('excludes written and unwritten replies only once they are due, including overdue recovery', () => {
    for (const messageIds of [[], ['reply']]) {
      const held: Conversation['heldReply'] = { until: { date: 8, time: 0 }, firstPlayerId: 'text', messageIds }
      expect(heldReplyDueAt(held, 7, 1)).toBe(false)
      expect(heldReplyDueAt(held, 8, 0)).toBe(true)
      expect(heldReplyDueAt(held, 8, 1)).toBe(true)
    }
    expect(heldReplyDueAt(undefined, 8, 0)).toBe(false)
  })
})
describe('meet-ups in held replies', () => {
  const sending = { date: 7, time: 1 } as const
  const landing = { date: 8, time: 0 } as const
  const offer = { characterOffered: true, description: 'Coffee' }

  it('reveals a later proposal with its reply and preserves an invitation already standing', () => {
    const meetup = heldMeetupOf({ ...offer, ...landing }, sending, landing)!
    const held = { meetup, firstPlayerId: 'text', messageIds: ['reply'], until: landing }
    expect(heldMeetupAtLanding(held, sending, false)).toBeNull()
    expect(heldMeetupAtLanding(held, landing, false)).toEqual({ ...landing, description: 'Coffee' })
    expect(heldMeetupAtLanding(held, landing, true)).toBeNull()
    expect(heldMeetupAtLanding(undefined, landing, false)).toBeNull()
  })

  it('keeps an immediate request and a missed delivery slot from turning into an invitation', () => {
    expect(heldMeetupOf({ ...offer, ...sending }, sending, landing)).toBeNull()
    expect(heldMeetupOf({ ...offer, ...landing }, sending, { ...landing, time: 1 })).toBeNull()
  })
})

describe('whether a contact answers the texts they read in person', () => {
  it('uses one seeded roll per debt with the lover and hostile endpoints', () => {
    const debt = { firstPlayerId: 'message', lastPlayerId: 'message', seenAt: { date: 7, time: 1 as const } }
    expect(rollsOwedReply(debt, 'hostile', true)).toBe(true)
    expect(rollsOwedReply(debt, 'hostile', false)).toBe(false)
    const take = () => Array.from({ length: 150 }, (_, index) =>
      rollsOwedReply({ ...debt, lastPlayerId: String(index) }, 'friendly', false))
    expect(take()).toEqual(take())
    expect(take().some(Boolean)).toBe(true)
    expect(take().every(Boolean)).toBe(false)
  })
})

describe('one carrier for opening texts', () => {
  it('prefers plan, owed, held and love news in order while letting a held reply carry the plan', () => {
    expect(landingTextKind(true, true, false, true)).toBe('plan')
    expect(landingTextKind(true, false, true, true)).toBe('held')
    expect(landingTextKind(false, true, true, true)).toBe('owed')
    expect(landingTextKind(false, false, true, true)).toBe('held')
    expect(landingTextKind(false, false, false, true)).toBe('love')
    expect(landingTextKind(false, false, false, false)).toBeNull()
  })
})
