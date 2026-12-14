import { expect, it } from 'vitest'
import type { ChatMessage } from '@shared/types'
import type { SchedulePromptInput } from '../src/renderer/prompts/schedulePrompt'
import { heldIdsOfKey, heldReadBy, readingHeld, textLedgerKeyOf } from '../src/renderer/stores/loop/ledgerKey'

const message = (id: string): ChatMessage => ({ id, sender: 'contact', text: '', date: 3, time: 1 }) as ChatMessage

function schedule(threads: Array<{ charKey: string; messages: string[]; heldReplies?: string[] }>): SchedulePromptInput {
  return {
    date: 3,
    time: 1,
    threads: threads.map(({ charKey, messages, heldReplies }) => ({
      charKey,
      firstName: charKey,
      messages: messages.map(message),
      ...(heldReplies ? { heldReplies: heldReplies.map(message) } : {})
    }))
  } as unknown as SchedulePromptInput
}

it('changes when a held reply lands, so a ledger asked before it is not reused', () => {
  const before = textLedgerKeyOf(schedule([{ charKey: 'Lia Moss', messages: ['q'] }]))
  const after = textLedgerKeyOf(schedule([{ charKey: 'Lia Moss', messages: ['q'], heldReplies: ['r'] }]))
  expect(after).not.toBe(before)
})

it('gives back exactly the held replies a ledger read, and none of the shown messages', () => {
  const key = textLedgerKeyOf(schedule([
    { charKey: 'Lia Moss', messages: ['q1', 'q2'], heldReplies: ['r1', 'r2'] },
    { charKey: 'Bea Park', messages: ['q3'] },
    { charKey: 'Ana Ruiz', messages: [], heldReplies: ['r3'] }
  ]))
  expect([...heldIdsOfKey(key)].sort()).toEqual(['r1', 'r2', 'r3'])
  expect(heldIdsOfKey(undefined).size).toBe(0)
})

it('hands any ending that applies a reply the held replies its key read, and none for another reply', async () => {
  const key = textLedgerKeyOf(schedule([{ charKey: 'Lia Moss', messages: ['q'], heldReplies: ['r'] }]))
  const reply = await readingHeld(Promise.resolve({}), key)
  expect([...heldReadBy(reply)]).toEqual(['r'])
  expect(heldReadBy({}).size).toBe(0)
  expect(heldReadBy(null).size).toBe(0)
})
