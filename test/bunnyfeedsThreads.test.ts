import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildFeedThreadsPrompt } from '../src/renderer/prompts/bunnyfeedsPrompt'
import { armFeedThreads } from '../src/renderer/stores/bunnyfeedsThreads'
import { useGameStore } from '../src/renderer/stores/gameStore'
import { useGrabBagStore } from '../src/renderer/stores/grabBagStore'
import { FEED_HANDLE_BAG, FEED_EMOJI_BAG } from '../src/renderer/prompts/feedRandoms'
import { useModsStore } from '../src/renderer/stores/modsStore'
import { writesSettled } from '../src/renderer/stores/loop/saves'
import { commentData } from '../src/renderer/stores/bunnyfeedsData'
import { charKeyOf } from '@vx/modkit/shared'
import { resetLoopState } from '../src/renderer/stores/loop/state'
import { character, restoreApi, stubApi } from './fixtures'
import { legacyCharInfo as charInfo } from './bunnyfeedsFixtures'

// Photo Feature is a separate mod, not part of this build: its switch alone stands for it being
// installed, so the picture it leaves on a post is read only while that switch is on.
vi.mock('@vx/modkit/renderer', async (original) => {
  const kit = await original<typeof import('@vx/modkit/renderer')>()
  const { useModsStore: mods } = await import('../src/renderer/stores/modsStore')
  return {
    ...kit,
    modIsOn: (id: string, record?: Parameters<typeof kit.modIsOn>[1]) =>
      id === 'photo-feature' ? mods.getState().switches.on[id] === true : kit.modIsOn(id, record)
  }
})

// The thread call needs no generation-job subscription.
vi.mock('../src/renderer/stores/jobStore', () => ({ useJobStore: {} }))
vi.mock('../src/renderer/prompts/bunnyfeedsPrompt', () => ({
  buildFeedThreadsPrompt: vi.fn(() => ({}))
}))
vi.mock('../src/renderer/stores/loop/promptState', () => ({
  lessNsfwTextNow: () => false,
  reader: () => ''
}))

beforeAll(async () => {
  await import('../src/renderer/modEntries/bunnyfeeds')
})

beforeEach(() => {
  useGameStore.getState().reset()
  resetLoopState()
  useGameStore.setState({ playthroughId: 'one' })
  useModsStore.setState({ switches: { on: { bunnyfeeds: true, 'photo-feature': true }, options: {} } })
  vi.clearAllMocks()
  stubApi({
    llm: { completeMod: async () => ({ ok: true, data: { replies: [], memories: [] } }) },
    saves: { autosave: async () => ({ ok: true, data: {} as never }) }
  })
})

afterEach(async () => {
  await writesSettled()
  vi.restoreAllMocks()
  useGameStore.getState().reset()
  resetLoopState()
  restoreApi()
})

/** The picture's companion reaches the thread call even when she is no friend of the poster. */
describe('feed thread picture context', () => {
  it.each([
    { with: 'other', present: true, name: 'Lia' },
    { with: undefined, present: true, name: undefined },
    { with: 'other', present: false, name: undefined }
  ])('passes the companion name for $with with character present: $present', async (test) => {
    useGameStore.setState({
      playthroughId: '1',
      date: 2,
      time: 0,
      chars: ['poster'],
      characters: {
        poster: character({ charId: 'poster' }),
        ...(test.present ? { other: character({ charId: 'other', firstName: 'Lia' }) } : {})
      },
      charInfo: {
        poster: charInfo({
          feed: [
            {
              id: 'post',
              text: 'At the stadium',
              date: 2,
              time: 0,
              likes: 0,
              ...{ photo: { tier: 'sfw', scene: 'her and her friend at the stadium', file: 'a.webp', with: test.with } },
              comments: [
                { id: 'mine', player: true, handle: 'you', emoji: '', text: 'Who is that?', at: 4 }
              ]
            }
          ]
        })
      }
    })

    await armFeedThreads()

    const prompt = vi.mocked(buildFeedThreadsPrompt)
    expect(prompt).toHaveBeenCalledOnce()
    const post = prompt.mock.calls[0][0].threads[0].post
    expect(post.picture).toBe('her and her friend at the stadium')
    if (test.name) expect(post.pictureWith).toBe(test.name)
    else expect(post).not.toHaveProperty('pictureWith')
  })

  it('gives old and sliced pictures the same prompt and kit companion lookup', async () => {
    const photo = { tier: 'everyday', scene: 'With her friend at the stadium', file: 'a.webp', with: 'other' }
    for (const present of [true, false]) {
      const results: unknown[] = []
      for (const attachment of [{ photo }, { ex: { 'photo-feature': { v: '1.7.1', data: photo } } }]) {
        vi.mocked(buildFeedThreadsPrompt).mockClear()
        useGameStore.setState({ playthroughId: '1', date: 2, time: 0, chars: ['poster'],
          characters: { poster: character({ charId: 'poster' }),
            ...(present ? { other: character({ charId: 'other', firstName: 'Lia' }) } : {}) },
          charInfo: { poster: charInfo({ feed: [{ id: 'post', text: 'At the stadium',
            date: 2, time: 0, likes: 0, ...attachment,
            comments: [{ id: 'mine', player: true, handle: 'you', emoji: '', text: 'Who?', at: 4 }] }] }) }
        })
        await armFeedThreads()
        const post = vi.mocked(buildFeedThreadsPrompt).mock.calls.at(-1)![0].threads[0].post
        results.push({ picture: post.picture, pictureWith: post.pictureWith })
      }
      expect(results[1]).toEqual(results[0])
      expect(results[0]).toEqual({ picture: photo.scene, pictureWith: present ? 'Lia' : undefined })
    }
  })

  it('leaves out a picture the feed is not showing', async () => {
    const shown = { tier: 'everyday', scene: 'At the stadium', file: 'a.webp' }
    const cases: [object, boolean][] = [
      [{ ...shown, pending: true }, true], [{ ...shown, failed: true }, true],
      [{ tier: 'everyday', scene: 'At the stadium' }, true], [shown, false]
    ]
    for (const [photo, photoOn] of cases) {
      vi.mocked(buildFeedThreadsPrompt).mockClear()
      useModsStore.setState({ switches: { on: { bunnyfeeds: true, 'photo-feature': photoOn }, options: {} } })
      useGameStore.setState({ playthroughId: '1', date: 2, time: 0, chars: ['poster'],
        characters: { poster: character({ charId: 'poster' }) },
        charInfo: { poster: charInfo({ feed: [{ id: 'post', text: 'At the stadium',
          date: 2, time: 0, likes: 0, ex: { 'photo-feature': { v: '1.7.1', data: photo } },
          comments: [{ id: 'mine', player: true, handle: 'you', emoji: '', text: 'Nice', at: 4 }] }] }) }
      })
      await armFeedThreads()
      const post = vi.mocked(buildFeedThreadsPrompt).mock.calls.at(-1)![0].threads[0].post
      expect(post).not.toHaveProperty('picture')
    }
  })

})

/** Filing a reply spends only the identity pieces it does not already have. */
describe('feed thread identity draws', () => {
  it.each([
    { from: 'poster', handle: 'known', bags: [] },
    { from: 'poster', handle: undefined, bags: [FEED_HANDLE_BAG] },
    { from: '@old', handle: 'known', bags: [] },
    { from: '', handle: 'known', bags: [FEED_HANDLE_BAG, FEED_EMOJI_BAG] },
    { from: 'poster', handle: 'known', bags: [], night: true }
  ])('keeps the existing identity for $from with poster handle $handle', async ({ from, handle, bags, night }) => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const draw = vi.spyOn(useGrabBagStore.getState(), 'drawMany')
    useGameStore.setState({
      date: 2,
      time: 0,
      chars: ['poster'],
      characters: { poster: character({ charId: 'poster' }) },
      charKeyToId: { poster: 'poster' },
      charInfo: {
        poster: charInfo({
          handle,
          feed: [{
            id: 'post', text: 'hi', date: 2, time: 0, likes: 0,
            comments: [
              { id: 'old', handle: 'old', emoji: '', text: 'hi', at: 3 },
              { id: 'mine', player: true, handle: 'you', emoji: '', text: 'hi', at: 4,
                replyTo: 'old' }
            ]
          }]
        })
      }
    })
    stubApi({ llm: { completeMod: async () => ({
      ok: true,
      data: { replies: [{ to: 'c2', from: from === 'poster'
        ? charKeyOf(character().firstName, character().lastName) : from, text: 'answer' }], memories: [] }
    }) }, saves: { autosave: async () => ({ ok: true, data: {} as never }) } })

    if (night) {
      useGameStore.setState({
        date: 3,
        time: 0,
        interlude: {
          now: { from: { date: 2, time: 1 }, to: { date: 3, time: 0 }, clock: 'late-night',
            owner: 'test', semesterIndex: 0, ledger: null },
          interlude: { lines: [], rows: [] },
          pick: () => {}
        }
      })
    }
    await armFeedThreads(night ? 'next' : 'now')

    expect(draw.mock.calls.map(([bag, , count]) => [bag, count]))
      .toEqual(bags.map(bag => [bag, 1]))
    const reply = useGameStore.getState().charInfo.poster.feed?.[0].comments?.at(-1)
    expect(reply?.text).toBe('answer')
    expect(commentData.read(reply!).night).toBe(night)
    if (night) expect(reply?.at).toBe(6)
    if (from === '@old') expect(reply).toMatchObject({ handle: 'old', emoji: '' })
  })
})

describe('feed threads across a held night', () => {
  const heldNight = {
    date: 3,
    time: 0 as const,
    interlude: {
      now: { from: { date: 2, time: 1 as const }, to: { date: 3, time: 0 as const }, clock: 'late-night' as const,
        owner: 'test', semesterIndex: 0, ledger: null },
      interlude: { lines: [], rows: [] },
      pick: () => {}
    }
  }

  function poster(comments: unknown[]): void {
    useGameStore.setState({
      date: 2,
      time: 1,
      chars: ['poster'],
      characters: { poster: character({ charId: 'poster' }) },
      charKeyToId: { poster: 'poster' },
      charInfo: { poster: charInfo({ handle: 'known', feed: [{ id: 'post', text: 'hi', date: 2, time: 0, likes: 0, comments }] as never }) }
    })
  }

  it('keeps an evening answer the evening\'s when the night opens before it is filed', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    poster([
      { id: 'old', handle: 'old', emoji: '', text: 'hi', at: 3 },
      { id: 'mine', player: true, handle: 'you', emoji: '', text: 'hi', at: 4, replyTo: 'old' }
    ])
    let answer: ((value: never) => void) | undefined
    stubApi({ llm: { completeMod: () => new Promise(resolve => { answer = resolve as (value: never) => void }) },
      saves: { autosave: async () => ({ ok: true, data: {} as never }) } })
    const armed = armFeedThreads('next')
    await vi.waitFor(() => expect(answer).not.toBe(undefined))
    useGameStore.setState(heldNight)
    answer!({ ok: true, data: { replies: [{ to: 'c2', from: '@old', text: 'answer' }], memories: [] } } as never)
    await armed

    const reply = useGameStore.getState().charInfo.poster.feed?.[0].comments?.at(-1)
    expect(reply?.text).toBe('answer')
    expect(commentData.read(reply!).night).toBeUndefined()
  })

  it('lets a follower whose answer the night shows reply to the reader', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    poster([
      { id: 'fan', handle: 'fan', emoji: '', text: 'cute', at: 6 },
      { id: 'mine', player: true, handle: 'you', emoji: '', text: 'thanks', at: 5, replyTo: 'fan' }
    ])
    useGameStore.setState(heldNight)
    stubApi({ llm: { completeMod: async () => ({
      ok: true, data: { replies: [{ to: 'c2', from: '@fan', text: 'anytime' }], memories: [] }
    }) }, saves: { autosave: async () => ({ ok: true, data: {} as never }) } })
    await armFeedThreads('next')

    const reply = useGameStore.getState().charInfo.poster.feed?.[0].comments?.at(-1)
    expect(reply).toMatchObject({ handle: 'fan', text: 'anytime' })
  })
})
