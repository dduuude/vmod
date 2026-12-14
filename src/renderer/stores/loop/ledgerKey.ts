import { globalSlotOf } from '@shared/jobs'
import type { SchedulePromptInput } from '../../prompts/schedulePrompt'

/**
 * The fingerprint the texting-ledger prefetch is keyed on: the slot plus every message
 * id it would read, held replies included after `#`. Ids are never reused, so equal keys mean
 * byte-identical `THE MESSAGES` blocks.
 */
export function textLedgerKeyOf(schedule: SchedulePromptInput): string {
  return [
    globalSlotOf(schedule.date, schedule.time),
    ...schedule.threads.map((thread) => {
      const held = thread.heldReplies?.length ? `#${thread.heldReplies.map((m) => m.id).join(',')}` : ''
      return `${thread.charKey}:${thread.messages.map((m) => m.id).join(',')}${held}`
    })
  ].join('|')
}

/** The held-reply ids a texting-ledger key read, so a ledger restored off a save claims only those. */
export function heldIdsOfKey(key: string | undefined): ReadonlySet<string> {
  return new Set((key ?? '').split('|').slice(1).flatMap((thread) => {
    const held = thread.split('#')[1]
    return held ? held.split(',') : []
  }))
}

/** The held-reply ids each texting-ledger reply was asked with, by the reply itself. */
const heldRead = new WeakMap<object, ReadonlySet<string>>()

/** Resolves to `reply`, remembering the held replies its `key` says it read. */
export function readingHeld<T extends object | null>(reply: Promise<T>, key: string): Promise<T> {
  return reply.then((value) => {
    if (value) heldRead.set(value, heldIdsOfKey(key))
    return value
  })
}

/** The held replies a texting-ledger reply read; none for one this session never asked. */
export function heldReadBy(reply: object | null | undefined): ReadonlySet<string> {
  return (reply && heldRead.get(reply)) ?? new Set()
}
