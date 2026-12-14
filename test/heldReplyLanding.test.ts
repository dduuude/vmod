import { beforeEach, expect, it, vi } from 'vitest'
import { chatClockOf, shownConversation } from '@shared/chatVisibility'
import { claimLedgerMessages } from '@shared/textingThread'
import { charKeyOf, type ChatMessage, type TimeSlot } from '@shared/types'
import { character, charInfo, stubApi } from './fixtures'

// A component hook read outside React: the store contract is all it needs.
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: <T,>(fn: T): T => fn,
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read()
}))
stubApi({ jobs: { onProgress: () => () => {} } })
const { useGameStore } = await import('../src/renderer/stores/gameStore')
const { openChatSlot } = await import('../src/renderer/stores/textingLoop')
const { scheduleInput } = await import('../src/renderer/stores/loop/promptState')
const readers = await import('../src/renderer/mods/gameReaders')

const sarah = character({ charId: 'a' })
const key = charKeyOf(sarah.firstName, sarah.lastName)
const game = () => useGameStore.getState()
// What Photo Feature keeps on the message its picture rides on.
const photo = { 'photo-feature': { photo: { file: 'p1.webp', tier: 'casual', scene: 'a selfie' } } }

beforeEach(() => {
  game().reset()
  useGameStore.setState({
    playthroughId: '1', chars: ['a'], characters: { a: sarah }, charInfo: { a: charInfo({ nameKnown: true }) },
    bunnyboard: { ...game().bunnyboard, conversations: { a: { charId: 'a', messages: [], unread: 0 } } } as never
  })
})

/** The reader's text, a reply held to `until` with a picture on it, as the phone files them. */
function textAndHeldReply(until: { date: number; time: TimeSlot }, asleep = false): void {
  game().appendChatMessage('a', { id: 'q', sender: 'player', text: 'Free later?', date: game().date, time: game().time }, 0)
  useGameStore.setState(state => ({ bunnyboard: { ...state.bunnyboard, conversations: { a: {
    ...state.bunnyboard.conversations.a,
    heldReply: { until, firstPlayerId: 'q', messageIds: [], ...(asleep ? { asleep: true as const } : {}) }
  } } } }))
  game().appendChatMessage('a', { id: 'r', sender: 'contact', text: 'Later!', date: game().date, time: game().time, ex: photo } as unknown as ChatMessage, 1)
}

/** Ids as the phone draws the thread and its preview, and as a mod's component reads it. */
function shownIds(): { phone: string[]; component: string[]; whole: string[] } {
  return {
    phone: shownConversation(game().bunnyboard.conversations.a, chatClockOf(game()))!.messages.map(m => m.id),
    component: readers.useConversation('a')!.messages.map(m => m.id),
    whole: readers.conversation('a')!.messages.map(m => m.id)
  }
}

/** The texting ledger's input for the ending of `date`/`time`, then its claim, as the ending makes it. */
function settle(date: number, time: TimeSlot) {
  const input = scheduleInput(date, time)
  const thread = input.threads.find(one => one.charKey === key)
  const ids = new Set(input.threads.flatMap(one => [...one.messages, ...(one.heldReplies ?? [])].map(m => m.id)))
  useGameStore.setState(state => ({ bunnyboard: { ...state.bunnyboard, conversations: { a: {
    ...state.bunnyboard.conversations.a, messages: claimLedgerMessages(state.bunnyboard.conversations.a.messages, ids)
  } } } }))
  return { input, thread }
}

it('judges a busy contact\'s held reply at the ending of the slot she was texted in, and shows it with its picture only at the next landing', () => {
  useGameStore.setState({ date: 5, time: 0, chatShownThrough: { date: 5, time: 0 } })
  textAndHeldReply({ date: 5, time: 1 })

  // Written, kept whole for the mods that work on it, and shown nowhere yet.
  expect(readers.conversation('a')!.messages.find(m => m.id === 'r')).toMatchObject({ date: 5, time: 1, ex: photo })
  expect(shownIds()).toEqual({ phone: ['q'], component: ['q'], whole: ['q', 'r'] })
  expect(game().bunnyboard.conversations.a.unread).toBe(0)

  // This slot's ending reads the text and the reply already written: its status line is this slot's.
  const { thread } = settle(5, 0)
  expect(thread!.messages.map(m => m.id)).toEqual(['q'])
  expect(thread!.heldReplies!.map(m => m.id)).toEqual(['r'])
  expect(shownIds().component).toEqual(['q'])

  // The next landing shows the reply and its picture together, and its ending judges neither again.
  useGameStore.setState({ time: 1 })
  openChatSlot()
  expect(shownIds()).toEqual({ phone: ['q', 'r'], component: ['q', 'r'], whole: ['q', 'r'] })
  expect(readers.useConversation('a')!.messages[1].ex).toEqual(photo)
  expect(game().bunnyboard.conversations.a.heldReply).toBeUndefined()
  expect(game().bunnyboard.conversations.a.unread).toBe(1)
  expect(settle(5, 1).thread).toBeUndefined()
})

it('judges a text sent on a held night at the night\'s ending, and shows her reply and its picture only in the morning', () => {
  const now = { from: { date: 5, time: 1 as const }, to: { date: 6, time: 0 as const }, semesterIndex: 0, ledger: null, owner: 'night' }
  useGameStore.setState({ date: 6, time: 0, interlude: { now: { ...now, clock: 'late-night' }, interlude: { lines: [], rows: [] }, pick: () => {} } as never })
  openChatSlot()
  textAndHeldReply({ date: 6, time: 0 }, true)

  expect(shownIds()).toEqual({ phone: ['q'], component: ['q'], whole: ['q', 'r'] })
  expect(readers.clock()).toMatchObject({ date: 5, time: 1 })

  // The night's ending reads the text and the reply already written, as the evening it follows.
  const { input, thread } = settle(6, 0)
  expect(input).toMatchObject({ date: 5, time: 1, lateNight: true })
  expect(thread!.messages.map(m => m.id)).toEqual(['q'])
  expect(thread!.heldReplies!.map(m => m.id)).toEqual(['r'])
  expect(shownIds().component).toEqual(['q'])

  // The morning's landing shows them together; its own ending judges neither again.
  useGameStore.setState({ interlude: null })
  openChatSlot()
  expect(shownIds()).toEqual({ phone: ['q', 'r'], component: ['q', 'r'], whole: ['q', 'r'] })
  expect(readers.useConversation('a')!.messages[1].ex).toEqual(photo)
  expect(settle(6, 0).thread).toBeUndefined()
})
