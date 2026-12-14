import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { character, charInfo, restoreApi, stubApi } from './fixtures'
import { useModsStore } from '../src/renderer/stores/modsStore'
import { useGameStore } from '../src/renderer/stores/gameStore'
import { useGrabBagStore } from '../src/renderer/stores/grabBagStore'
import { FEED_EMOJI_BAG, FEED_HANDLE_BAG } from '../src/renderer/prompts/feedRandoms'
import { planLateCrowds, planSlotCrowds, rollFeedComments } from '../src/renderer/stores/bunnyfeedsReplies'
import { useBunnyboardStore } from '../src/renderer/stores/bunnyboardStore'
import { markCommented, takeCommented } from '../src/renderer/stores/bunnyfeedsVisit'
import { commentData, visibleFeedComments } from '../src/renderer/stores/bunnyfeedsData'
import { globalSlotOf, type PostComment } from '@vx/modkit/shared'
import { feedNotesOf, markAllFeedNotesRead, unreadFeedNotesOf } from '../src/renderer/stores/bunnyfeedsNotes'
import { armFeedThreads } from '../src/renderer/stores/bunnyfeedsThreads'

vi.mock('../src/renderer/stores/jobStore', () => ({ useJobStore: {} }))

vi.mock('../src/renderer/stores/bunnyfeedsThreads', () => ({
  armFeedThreads: vi.fn(),
  leavePlayerComment: vi.fn()
}))

beforeEach(() => {
  stubApi({ jobs: { onProgress: () => () => {} } })
  useGameStore.getState().reset()
  useBunnyboardStore.setState({ open: false, viewingCharId: null })
  takeCommented()
  vi.clearAllMocks()
})

afterEach(() => {
  vi.restoreAllMocks()
  restoreApi()
})

describe('Bunnyfeeds through the kit readers', () => {
  it('draws only strangers, handles before faces, and keeps their order around a friend', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    useGameStore.setState({
      playthroughId: 'one',
      chars: ['friend'],
      characters: { friend: character({ charId: 'friend' }) },
      charInfo: { friend: charInfo({ handle: 'known' }) }
    })
    const draw = vi.spyOn(useGrabBagStore.getState(), 'drawMany')
    const comments = rollFeedComments('poster', [
      { text: 'first' },
      { charId: 'friend', text: 'friend' },
      { text: 'second' }
    ], true)
    const strangers = comments.filter(one => !commentData.read(one).charId)
    expect(draw.mock.calls.map(([bag, , count]) => [bag, count])).toEqual([
      [FEED_HANDLE_BAG, strangers.length],
      [FEED_EMOJI_BAG, strangers.length]
    ])
    const handles = draw.mock.results[0].value as { handle: string }[]
    expect(strangers.map(one => one.handle)).toEqual(handles.map(one => one.handle))
    expect(strangers.map(one => one.emoji)).toEqual(draw.mock.results[1].value)
    expect(comments.find(one => commentData.read(one).charId === 'friend')).toMatchObject({ handle: 'known', emoji: '' })
  })

  it.each(['scene post first', 'opening post first'] as const)(
    'keeps the crowd each post was told to draw, whichever files first: %s', order => {
      // Her own ids each time: the plans outlive a case.
      const a = `${order}-a`
      const b = `${order}-b`
      useGameStore.setState({ characters: { [a]: character({ charId: a }), [b]: character({ charId: b }) } })
      // Asked for at a scene's end, while the next opening is being written for her too.
      const scene = planLateCrowds([a]).get(a)!
      const opening = planSlotCrowds([a]).get(a)!
      // A second post asked for elsewhere leaves hers alone.
      planLateCrowds([b])
      expect(opening).toEqual(scene)
      const written = Array.from({ length: 40 }, (_, i) => ({ text: `reply ${i}` }))
      const kept = () => rollFeedComments(a, written, false).length
      const first = kept()
      const second = kept()
      expect([first, second]).toEqual(order === 'scene post first' ? [scene.words, opening.words] : [opening.words, scene.words])
      // Both claims spent, a third post is rolled afresh rather than told either crowd.
      expect(planLateCrowds([a]).get(a)).not.toBe(scene)
    }
  )

  it('lets a post nobody answered give up its crowd', () => {
    useGameStore.setState({ characters: { quiet: character({ charId: 'quiet' }) } })
    const asked = planLateCrowds(['quiet']).get('quiet')
    expect(rollFeedComments('quiet', [], false)).toEqual([])
    expect(planLateCrowds(['quiet']).get('quiet')).not.toBe(asked)
  })

  it('keeps a scene post\'s crowd through the next opening, whichever ask answers first', () => {
    useGameStore.setState({ characters: { late: character({ charId: 'late' }), old: character({ charId: 'old' }) } })
    const written = Array.from({ length: 40 }, (_, i) => ({ text: `reply ${i}` }))
    // Her opening post files while the post asked for after a scene is still out; a crowd rolled
    // afresh after that would be empty.
    const dice = vi.spyOn(Math, 'random').mockReturnValue(0.99)
    const asked = planSlotCrowds(['late']).get('late')!
    planLateCrowds(['late'])
    rollFeedComments('late', written, false)
    dice.mockReturnValue(0)
    planSlotCrowds([])
    expect(asked.words).toBeGreaterThan(0)
    expect(rollFeedComments('late', written, false)).toHaveLength(asked.words)
    dice.mockRestore()

    // Two asks either side of an opening, the older answering first: the newer keeps the crowd, until
    // the opening after next with nothing answering.
    const asked2 = planLateCrowds(['old']).get('old')!
    planSlotCrowds([])
    planLateCrowds(['old'])
    rollFeedComments('old', written, false)
    planSlotCrowds([])
    expect(planLateCrowds(['old']).get('old')).toBe(asked2)
    planSlotCrowds([])
    planSlotCrowds([])
    expect(planLateCrowds(['old']).get('old')).not.toBe(asked2)
  })

  it('sends one commented visit on closing the phone, never on navigation or a quiet visit', async () => {
    await import('../src/renderer/modEntries/bunnyfeeds')
    markCommented()
    useBunnyboardStore.setState({ viewingCharId: 'first' })
    useBunnyboardStore.setState({ open: true })
    useBunnyboardStore.setState({ viewingCharId: 'second' })
    expect(armFeedThreads).not.toHaveBeenCalled()
    useBunnyboardStore.setState({ open: false })
    await vi.dynamicImportSettled()
    expect(armFeedThreads).toHaveBeenCalledExactlyOnceWith('next')
    useBunnyboardStore.setState({ viewingCharId: null })
    useBunnyboardStore.setState({ open: true })
    useBunnyboardStore.setState({ open: false })
    await vi.dynamicImportSettled()
    expect(armFeedThreads).toHaveBeenCalledTimes(1)
  })
})

/** Post and slot triggers share the same thread caller as closing the phone. */
describe('the other reply triggers', () => {
  it('closes the post and consumes a commented visit once', async () => {
    const { closePostView, usePostView } = await import('../src/renderer/components/BunnyfeedsThread')
    usePostView.getState().show({ charId: 'poster', postId: 'post' })
    markCommented()
    closePostView()
    expect(usePostView.getState().open).toBeNull()
    expect(armFeedThreads).toHaveBeenCalledExactlyOnceWith('next')
    closePostView()
    expect(armFeedThreads).toHaveBeenCalledTimes(1)
  })

  it('asks for still-owed threads when the slot settles', async () => {
    useModsStore.setState({ switches: { on: { bunnyfeeds: true }, options: {} } })
    await import('../src/renderer/modEntries/bunnyfeeds')
    const host = await import('@vx/modkit/host/renderer')
    host.slotSettled({ before: useGameStore.getState(), ledger: null, closingCast: [] })
    await vi.dynamicImportSettled()
    expect(armFeedThreads).toHaveBeenCalledExactlyOnceWith('next')
  })
})


describe('feed reply visibility and unread across a held night', () => {
  it('shows evening answers at night and recomputes unread as the hold opens and closes', () => {
    const from = { date: 10, time: 1 as const }
    const to = { date: 11, time: 0 as const }
    const evening = globalSlotOf(from.date, from.time)
    const morning = globalSlotOf(to.date, to.time)
    const mine: PostComment = { id: 'mine', at: evening, handle: 'you', emoji: '', text: 'Hello' }
    const answer = { ...mine, id: 'evening-answer', at: morning }
    const night = commentData.with({ ...answer, id: 'night-answer' }, {
      charId: 'her', replyTo: mine.id, night: true
    })
    const comments = [
      { ...mine, player: true },
      { ...answer, charId: 'her', replyTo: mine.id },
      night
    ]
    useGameStore.setState({
      ...from,
      playthroughId: 'one',
      chars: ['her'],
      charInfo: { her: charInfo({
        feed: [{ ...from, id: 'post', text: 'Post', likes: 0, comments }]
      }) }
    })
    expect(commentData.read(comments[1]).night).toBeUndefined()
    expect(visibleFeedComments(comments, evening).map(one => one.id)).toEqual(['mine'])
    expect(feedNotesOf()).toEqual([])
    expect(unreadFeedNotesOf()).toBe(0)

    useGameStore.setState({
      ...to,
      interlude: {
        now: { from, to, clock: 'late-night', owner: 'test', semesterIndex: 0, ledger: null },
        interlude: { lines: [], rows: [] },
        pick: () => {}
      }
    })
    expect(visibleFeedComments(comments, evening, morning).map(one => one.id))
      .toEqual(['mine', 'evening-answer'])
    expect(feedNotesOf().map(one => one.comment.id)).toEqual(['evening-answer'])
    expect(unreadFeedNotesOf()).toBe(1)

    useGameStore.setState({ interlude: null })
    expect(feedNotesOf().map(one => one.comment.id)).toEqual(['evening-answer', 'night-answer'])
    expect(unreadFeedNotesOf()).toBe(2)
    expect(visibleFeedComments(comments, morning, morning + 1)).toEqual(comments)
  })
  it('marks every reply shown during a held night read, leaving a night answer still on its way', () => {
    const from = { date: 10, time: 1 as const }
    const to = { date: 11, time: 0 as const }
    const evening = globalSlotOf(from.date, from.time)
    const morning = globalSlotOf(to.date, to.time)
    const mine: PostComment = { id: 'mine', at: evening, handle: 'you', emoji: '', text: 'Hello' }
    const answer = { ...mine, id: 'evening-answer', at: morning }
    const night = commentData.with({ ...answer, id: 'night-answer' }, {
      charId: 'her', replyTo: mine.id, night: true
    })
    const comments = [
      { ...mine, player: true },
      { ...answer, charId: 'her', replyTo: mine.id },
      night
    ]
    useGameStore.setState({
      ...to,
      playthroughId: 'two',
      chars: ['her'],
      charInfo: { her: charInfo({
        feed: [{ ...from, id: 'post', text: 'Post', likes: 0, comments }]
      }) },
      interlude: {
        now: { from, to, clock: 'late-night', owner: 'test', semesterIndex: 0, ledger: null },
        interlude: { lines: [], rows: [] },
        pick: () => {}
      }
    })
    expect(unreadFeedNotesOf()).toBe(1)

    markAllFeedNotesRead()
    expect(unreadFeedNotesOf()).toBe(0)

    useGameStore.setState({ interlude: null })
    expect(feedNotesOf().map(one => one.comment.id)).toEqual(['evening-answer', 'night-answer'])
    expect(unreadFeedNotesOf()).toBe(1)
  })
})
