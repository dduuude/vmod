import { globSync, readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it, vi } from 'vitest'
import * as sharedKit from '@vx/modkit/shared'
import * as mainKit from '@vx/modkit/main'
import * as hostShared from '@vx/modkit/host/shared'
import { HOOKS, KIT_APIS, KIT_VERSION, type HookRow, type StructuredRequest } from '@vx/modkit/shared'
import type { ModHooks, PromptSpot, RequestSpots } from '@vx/modkit/renderer'
import { stubApi } from '../fixtures'
import { stripComments } from './boundaryScan'

/**
 * The kit's contract: each entry point exports exactly what `KIT_APIS` lists; every hook in the
 * table fires, registered through the kit and asked through core's own path, for a mod that is
 * on and not for one that is off; and every hook is asked somewhere in the game, so none is left
 * present but inert.
 */

stubApi({ jobs: { onProgress: () => () => {} } })
// The window's entries load the stores, which read the bridge stubbed above, so they load after it.
const rendererKit = await import('@vx/modkit/renderer')
const hostRenderer = await import('@vx/modkit/host/renderer')
const hooksShim = await import('../../src/renderer/mods/hooks')
const slotShim = await import('../../src/renderer/mods/ModSlot')
const saveFieldKit = await import('../../packages/modkit/src/renderer/saveField')
const modStateKit = await import('../../packages/modkit/src/renderer/modState')
const sceneFieldKit = await import('../../packages/modkit/src/renderer/sceneField')

const ROOT = resolve(__dirname, '../..')

const runtime = (module: object): string[] => Object.keys(module).filter((name) => name !== 'default').sort()
const listed = (side: string): string[] =>
  KIT_APIS.filter((api) => api.startsWith(`${side}:`)).map((api) => api.slice(side.length + 1)).sort()

describe('the entry points', () => {
  it('re-exports read-only game readers as the native functions', async () => {
    const native = await import('../../src/renderer/mods/gameReaders')
    for (const name of [
      'character',
      'useCharacter',
      'subscribeCharacter',
      'characterInfo',
      'useCharacterInfo',
      'subscribeCharacterInfo',
      'rosterIds',
      'subscribeRosterIds',
      'useRosterIds',
      'conversation',
      'useConversation',
      'subscribeConversation',
      'feed',
      'useFeed',
      'subscribeFeed',
      'npcRelationships',
      'useNpcRelationships',
      'subscribeNpcRelationships',
      'clock',
      'useClock',
      'subscribeClock',
      'playerStats',
      'usePlayerStats',
      'subscribePlayerStats',
      'playerProfilePicture',
      'usePlayerProfilePicture',
      'subscribePlayerProfilePicture',
      'feedReadThrough',
      'useFeedReadThrough',
      'subscribeFeedReadThrough',
      'sceneActive',
      'useSceneActive',
      'subscribeSceneActive',
      'readerPromptText',
      'useReaderPromptText',
      'subscribeReaderPromptText',
      'useProfileImageUrl',
      'profileImageUrl',
      'subscribeProfileImageUrl',
      'chatClock',
      'readerCommitment'
    ] as const) {
      expect(rendererKit[name], name).toBe(native[name])
    }
  })

  it('re-exports narrow native readers and feed draws without wrapping stores', async () => {
    const readers = await import('../../src/renderer/mods/readers')
    const mods = await import('../../src/renderer/stores/modsStore')
    for (const name of ['noNsfwImages', 'subscribeNoNsfwImages', 'useNoNsfwImages',
      'imageApiConfigured', 'subscribeImageApiConfigured', 'useImageApiConfigured',
      'localImageSource', 'subscribeLocalImageSource', 'useLocalImageSource',
      'canRenderLocalImages', 'subscribeCanRenderLocalImages', 'phoneOpen', 'viewingThread',
      'subscribePhoneView', 'useViewingThread', 'drawFeedHandles', 'drawFeedEmoji'] as const) {
      expect(rendererKit[name], name).toBe(readers[name])
    }
    expect(rendererKit.modOptionOn).toBe(mods.modOptionOn)
  })

  it('re-exports the held-night and phone readers as the native values', async () => {
    const interlude = await import('../../src/renderer/mods/interlude')
    const emotions = await import('../../src/shared/emotions')
    const thread = await import('../../src/shared/textingThread')
    const visibility = await import('../../src/shared/chatVisibility')
    expect(rendererKit.interludeNow).toBe(interlude.interludeNow)
    expect(sharedKit.EMOTIONS).toBe(emotions.EMOTIONS)
    expect(sharedKit.threadStartedBy).toBe(thread.threadStartedBy)
    expect(sharedKit.messageShown).toBe(visibility.messageShown)
    expect(sharedKit.shownMessages).toBe(visibility.shownMessages)
  })

  it('re-exports the scene view and the turn hold as the native functions', async () => {
    const native = await import('../../src/renderer/mods/sceneView')
    for (const name of ['scene', 'useScene', 'subscribeScene', 'holdTurn'] as const) {
      expect(rendererKit[name], name).toBe(native[name])
    }
  })

  it('re-exports the native lightbox and prompt helpers without wrappers', async () => {
    const characters = await import('../../src/renderer/stores/characterStore')
    expect(rendererKit.spriteUrl).toBe(characters.spriteUrl)
    expect(rendererKit.profileUrl).toBe(characters.profileUrl)
    expect(rendererKit.useSpriteVersion).toBe(characters.useSpriteVersion)
    const lightbox = await import('../../src/renderer/components/Lightbox')
    const relationship = await import('../../src/renderer/prompts/relationship')
    const scene = await import('../../src/renderer/prompts/scenePrompt')
    const image = await import('../../src/shared/imagePromptDrafts')
    expect(rendererKit.Lightbox).toBe(lightbox.Lightbox)
    expect(rendererKit.relationshipLines).toBe(relationship.relationshipLines)
    for (const name of ['memoryLines', 'profileLines', 'spaced'] as const) {
      expect(rendererKit[name]).toBe(scene[name])
    }
    expect(sharedKit.registerImagePromptDraft).toBe(image.registerImagePromptDraft)
  })

  it('export exactly what KIT_APIS lists, side by side', () => {
    expect(runtime(sharedKit)).toEqual(listed('shared'))
    expect(runtime(rendererKit)).toEqual(listed('renderer'))
    expect(runtime(mainKit)).toEqual(listed('main'))
  })

  it('keep the host side to themselves', () => {
    expect(runtime(hostShared).filter((name) => name in sharedKit)).toEqual([])
    expect(runtime(hostRenderer).filter((name) => name in rendererKit)).toEqual([])
  })

  it('shares the native modal dismissal stack instead of creating a second one for mods', async () => {
    const native = await import('../../src/renderer/components/useModalShell')
    expect(rendererKit.useModalShell).toBe(native.useModalShell)
    expect(rendererKit.useDismissLayer).toBe(native.useDismissLayer)
  })

  it('hands a mod panel the scene input core reads, rather than a store of its own', async () => {
    const native = await import('../../src/renderer/components/useSceneInput')
    expect(rendererKit.useSceneInput).toBe(native.useSceneInput)
  })

  it("hands mods the game's own motion presets, so a mod panel moves as a native one does", async () => {
    const native = await import('../../src/renderer/views/motion')
    for (const name of ['bunnyHop', 'dealt', 'fadeIn', 'gestures', 'lift', 'noteIn', 'panelUnderTab', 'press', 'quietLift', 'quietPress', 'rowLift', 'rowPress', 'slideInQuick', 'toggleLift', 'typingDot', 'veilIn'] as const) {
      expect(rendererKit[name], name).toBe(native[name])
    }
  })

  it("hands mods the game's own panel controls, so a mod panel's fields and title are the native ones", async () => {
    const dialogue = await import('../../src/renderer/views/Dialogue')
    const chrome = await import('../../src/renderer/views/SceneChrome')
    const tab = await import('../../src/renderer/components/TitleTab')
    const text = await import('../../src/renderer/components/TextField')
    const select = await import('../../src/renderer/components/SelectField')
    expect(rendererKit.TurnField).toBe(dialogue.TurnField)
    expect(rendererKit.SceneDivider).toBe(chrome.SceneDivider)
    expect(rendererKit.TitleTab).toBe(tab.TitleTab)
    expect(rendererKit.TextField).toBe(text.TextField)
    expect(rendererKit.SelectField).toBe(select.SelectField)
  })

  it("hands mods the game's own readers of the run, the slot, the settings and the build", async () => {
    const state = await import('../../src/renderer/stores/loop/state')
    const intro = await import('../../src/renderer/prompts/introScript')
    const graduation = await import('../../src/renderer/prompts/graduation')
    const readers = await import('../../src/renderer/mods/readers')
    const types = await import('../../src/shared/types')
    expect(rendererKit.currentRun).toBe(state.currentRun)
    expect(rendererKit.runStale).toBe(state.runStale)
    expect(rendererKit.isOrientationSlot).toBe(intro.isOrientationSlot)
    expect(rendererKit.isGraduationSlot).toBe(graduation.isGraduationSlot)
    for (const name of ['buildLabel', 'lessNsfwText', 'useLessNsfwText', 'useSfxGain', 'modsOnLine'] as const) {
      expect(rendererKit[name], name).toBe(readers[name])
    }
    expect(sharedKit.charKeyOf).toBe(types.charKeyOf)
    expect(sharedKit.READER_SPEAKER).toBe(types.READER_SPEAKER)
  })

  it("hands mods the game's own slot id, error message and silent resend decision", async () => {
    const jobs = await import('../../src/shared/jobs')
    const errors = await import('../../src/shared/errors')
    const retry = await import('../../src/renderer/stores/silentRetry')
    expect(sharedKit.globalSlotOf).toBe(jobs.globalSlotOf)
    expect(sharedKit.messageOf).toBe(errors.messageOf)
    expect(rendererKit.retrySilently).toBe(retry.retrySilently)
  })

  it("sends a mod's own model call through the game's, on the one channel every mod shares", async () => {
    const native = await import('../../src/renderer/mods/llm')
    const schema = await import('../../src/renderer/prompts/schema')
    expect(rendererKit.completeStructured).toBe(native.completeStructured)
    expect(rendererKit.cancelCalls).toBe(native.cancelCalls)
    expect(rendererKit.objectSchema).toBe(schema.objectSchema)
  })

  it('split every runtime export of hooks.ts, ModSlot, saveField.ts, sceneField.ts and modState.ts between the host and the mod', () => {
    const moved = [...runtime(hooksShim), ...runtime(slotShim), ...runtime(saveFieldKit), ...runtime(sceneFieldKit), ...runtime(modStateKit)].sort()
    const host = runtime(hostRenderer)
    const mod = runtime(rendererKit).filter((name) => moved.includes(name))
    expect([...host, ...mod].sort()).toEqual(moved)
  })

  it("hands mods the game's own world, relationship, photo and feed readers and small UI pieces", async () => {
    const characterRules = await import('../../src/shared/characterRules')
    expect(sharedKit.SAFE_CHAR_ID).toBe(characterRules.SAFE_CHAR_ID)
    expect(sharedKit.assertSafeCharId).toBe(characterRules.assertSafeCharId)
    const saveRules = await import('../../src/shared/saveRules')
    expect(sharedKit.SAFE_NUMERIC_ID).toBe(saveRules.SAFE_NUMERIC_ID)
    expect(sharedKit.assertSafePlaythroughId).toBe(saveRules.assertSafePlaythroughId)
    const errors = await import('../../src/shared/errors')
    expect(sharedKit.appError).toBe(errors.appError)
    const imageBytes = await import('../../src/shared/imageBytes')
    expect(sharedKit.imageTypeOf).toBe(imageBytes.imageTypeOf)
    const comfyModels = await import('../../src/shared/comfyModels')
    expect(sharedKit.characterLoraOf).toBe(comfyModels.characterLoraOf)
    const dorms = await import('../../src/shared/dorms')
    expect(sharedKit.DORM_IDS).toBe(dorms.DORM_IDS)
    expect(sharedKit.dormLabel).toBe(dorms.dormLabel)
    const locations = await import('../../src/shared/locations')
    expect(sharedKit.LOCATIONS).toBe(locations.LOCATIONS)
    expect(sharedKit.NARRATIVE_LOCATIONS).toBe(locations.NARRATIVE_LOCATIONS)
    const outfits = await import('../../src/shared/outfits')
    expect(sharedKit.customOutfitSlotsIn).toBe(outfits.customOutfitSlotsIn)
    expect(sharedKit.outfitTagsFor).toBe(outfits.outfitTagsFor)
    const relationship = await import('../../src/shared/relationship')
    expect(sharedKit.affectionFor).toBe(relationship.affectionFor)
    expect(sharedKit.dispositionOf).toBe(relationship.dispositionOf)
    expect(sharedKit.dedupedMemoriesFor).toBe(relationship.dedupedMemoriesFor)
    expect(sharedKit.emptyFlags).toBe(relationship.emptyFlags)
    expect(sharedKit.relationshipTagOf).toBe(relationship.relationshipTagOf)
    const npcRelationships = await import('../../src/shared/npcRelationships')
    expect(sharedKit.areNpcFriends).toBe(npcRelationships.areNpcFriends)
    expect(sharedKit.npcFriendsOf).toBe(npcRelationships.npcFriendsOf)
    expect(sharedKit.npcPairOf).toBe(npcRelationships.npcPairOf)
    expect(sharedKit.zoneOf).toBe(npcRelationships.zoneOf)
    const hash = await import('../../src/shared/hash')
    expect(sharedKit.hashString).toBe(hash.hashString)
    expect(sharedKit.seededRand).toBe(hash.seededRand)
    const types = await import('../../src/shared/types')
    expect(sharedKit.fullNameOf).toBe(types.fullNameOf)
    const jobs = await import('../../src/shared/jobs')
    expect(sharedKit.slotFromId).toBe(jobs.slotFromId)
    const postComments = await import('../../src/shared/postComments')
    expect(sharedKit.shownComments).toBe(postComments.shownComments)
    const feed = await import('../../src/shared/feed')
    expect(sharedKit.fallbackHandleOf).toBe(feed.fallbackHandleOf)
    expect(sharedKit.rollPostLikes).toBe(feed.rollPostLikes)
    const backup = await import('../../src/shared/backup')
    expect(sharedKit.BACKUP_ZIP_LIMITS).toBe(backup.BACKUP_ZIP_LIMITS)
    const readerVoice = await import('../../src/shared/readerVoice')
    expect(sharedKit.readerize).toBe(readerVoice.readerize)
    const gender = await import('../../src/shared/gender')
    expect(sharedKit.fillPronouns).toBe(gender.fillPronouns)
    expect(sharedKit.genderOf).toBe(gender.genderOf)
    expect(sharedKit.PRONOUNS).toBe(gender.PRONOUNS)
    expect(sharedKit.pronounsOf).toBe(gender.pronounsOf)
    expect(sharedKit.pronounTag).toBe(gender.pronounTag)
    expect(sharedKit.readerGenderOf).toBe(gender.readerGenderOf)
    expect(sharedKit.readerWordsOf).toBe(gender.readerWords)
    const playerStats = await import('../../src/shared/playerStats')
    expect(sharedKit.DEFAULT_PLAYER_STATS).toBe(playerStats.DEFAULT_PLAYER_STATS)
    const icons = await import('../../src/renderer/views/screenIcons')
    expect(rendererKit.CloseIcon).toBe(icons.CloseIcon)
    expect(rendererKit.HeartIcon).toBe(icons.HeartIcon)
    expect(rendererKit.BunnyMark).toBe(icons.BunnyMark)
    expect(rendererKit.EyeIcon).toBe(icons.EyeIcon)
    expect(rendererKit.EyeOffIcon).toBe(icons.EyeOffIcon)
    const dates = await import('../../src/renderer/prompts/gameDate')
    expect(rendererKit.formatNumericGameDate).toBe(dates.formatNumericGameDate)
    expect(rendererKit.formatShortGameDate).toBe(dates.formatShortGameDate)
    expect(rendererKit.slotHalf).toBe(dates.slotHalf)
    const setting = await import('../../src/renderer/prompts/setting')
    expect(rendererKit.SETTING).toBe(setting.SETTING)
    const texting = await import('../../src/renderer/prompts/textingPrompt')
    expect(rendererKit.hasTexted).toBe(texting.hasTexted)
    const feedView = await import('../../src/renderer/stores/feedView')
    expect(rendererKit.isFeedContact).toBe(feedView.isFeedContact)
    expect(rendererKit.FEED_PAGE).toBe(feedView.FEED_PAGE)
    const feedRolls = await import('../../src/renderer/stores/feedRolls')
    expect(rendererKit.newestFirst).toBe(feedRolls.newestFirst)
    const feedRandoms = await import('../../src/renderer/prompts/feedRandoms')
    expect(rendererKit.FEED_EMOJI).toBe(feedRandoms.FEED_EMOJI)
    expect(rendererKit.FEED_EMOJI_BAG).toBe(feedRandoms.FEED_EMOJI_BAG)
    expect(rendererKit.FEED_HANDLE_BAG).toBe(feedRandoms.FEED_HANDLE_BAG)
    expect(rendererKit.FEED_HANDLE_POOL).toBe(feedRandoms.FEED_HANDLE_POOL)
  })

  it("hands mods the game's BunnyBot delivery hook", async () => {
    const native = await import('../../src/renderer/mods/bunnybot')
    expect(rendererKit.bunnybotSays).toBe(native.bunnybotSays)
  })

  it('hands mods the native quiet thread note writer', async () => {
    const native = await import('../../src/renderer/mods/readers')
    expect(rendererKit.noteInThread).toBe(native.noteInThread)
  })

  it("hands mods the game's own scene lines and turn, so a mod's line is the scene's", async () => {
    const native = await import('../../src/renderer/stores/sceneLines')
    for (const name of ['boxParts', 'dropTransientLines', 'reachTurn', 'readerSaysInScene', 'sayInScene'] as const) {
      expect(rendererKit[name], name).toBe(native[name])
    }
  })

  it("hands mods the game's own record writes and save, so a mod's change is the game's", async () => {
    const records = await import('../../src/renderer/mods/records')
    const saves = await import('../../src/renderer/stores/loop/saves')
    for (const name of ['addMemory', 'addPostComments', 'toggleFeedLike'] as const) {
      expect(rendererKit[name], name).toBe(records[name])
    }
    expect(rendererKit.saveChanges).toBe(saves.saveChanges)
  })

  it("hands main the game's guarded archive, image sniffer and live option reader", async () => {
    const archive = await import('../../src/main/services/archiveService')
    const images = await import('../../src/main/services/imageFiles')
    const mods = await import('../../src/main/services/modsService')
    expect(mainKit.extractZip).toBe(archive.extractZip)
    expect(mainKit.sniffImageFile).toBe(images.sniffImageFile)
    expect(mainKit.modOptionOn).toBe(mods.modOptionOn)
    expect(mainKit.modIsOn).toBe(mods.modIsOn)
  })

  it('hands the window the native main-call binding', async () => {
    const native = await import('../../src/renderer/mods/invoke')
    expect(rendererKit.invoke).toBe(native.invoke)
  })

  it('offers the main-only byte render with its request and cancellation types', () => {
    const render: (id: string, request: mainKit.ComfyRenderRequest,
      options: Pick<mainKit.InvokeContext, 'signal'>) => Promise<Uint8Array> = mainKit.renderComfyImage
    expect(typeof render).toBe('function')
  })

  it('record the version package.json says', () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'packages/modkit/package.json'), 'utf8')) as { version: string }
    expect(KIT_VERSION).toBe(pkg.version)
  })
})

type Host = typeof hooksShim
type RendererHook = Extract<(typeof HOOKS)[number], { side: 'renderer' }>['name']

/** One mod's registration of one hook, and the way the game asks it. */
interface Probe {
  hooks: ModHooks
  /** Asks through core's path; true where the probe was asked (or answered). */
  ask: (host: Host) => boolean | Promise<boolean>
}

/** A flag the probe raises when asked, read and lowered by the ask. */
function flag(): { hit: () => void; take: () => boolean } {
  let asked = false
  return {
    hit: () => void (asked = true),
    take: () => {
      const was = asked
      asked = false
      return was
    }
  }
}

const Comp = (): null => null
const never = {} as never
const post = { id: 'p1', text: 'hi', date: 1, time: 0 as const, likes: 0 }
const offer = (owner: string) => ({ owner, id: 'game', label: 'Train', location: 'gym', stat: 'body' as const })

/** A hook that is a function: the probe raises its flag and answers `value`. */
function fn<K extends keyof ModHooks>(key: K, value: unknown, ask: (host: Host) => unknown | Promise<unknown>) {
  return (): Probe => {
    const f = flag()
    return {
      hooks: { [key]: () => (f.hit(), value) } as ModHooks,
      ask: async (host) => {
        await ask(host)
        return f.take()
      }
    }
  }
}

/** A hook that is a thing the game picks up: asked where the dispatcher hands it back under the probe's id. */
function thing<K extends keyof ModHooks>(key: K, value: ModHooks[K], ask: (host: Host, id: string) => boolean) {
  return (id: string): Probe => ({ hooks: { [key]: value } as ModHooks, ask: (host) => ask(host, id) })
}

const prompt = (spot: PromptSpot) => (): Probe => {
  const f = flag()
  return {
    hooks: { prompts: { [spot]: { lines: () => (f.hit(), ['probe']), fields: () => ({ probe: {} }), required: () => ['probe'] } } },
    ask: (host) => {
      const lines = host.promptLines(spot, never)
      const fields = host.promptFields(spot)
      const required = host.promptRequired(spot)
      return f.take() && lines.includes('probe') && 'probe' in fields && required.includes('probe')
    }
  }
}

const request = (spot: keyof RequestSpots) => (): Probe => {
  const f = flag()
  return {
    hooks: { requests: { [spot]: (req: StructuredRequest) => (f.hit(), req) } },
    ask: (host) => {
      host.modRequest(spot, never, never)
      return f.take()
    }
  }
}

const slot = (name: keyof ModHooks) => thing(name, Comp as never, (host, id) => host.screenSlot(name as never).some((one) => one.modId === id))

const PROBES: Record<RendererHook, (id: string) => Probe> = {
  'promptState.scene': id => ({
    hooks: { promptState: { scene: () => 'captured' } },
    ask: host => host.promptStateParts('scene')[id] === 'captured'
  }),
  'prompts.scene': prompt('scene'),
  'prompts.dm': prompt('dm'),
  'prompts.slot-posts': prompt('slot-posts'),
  'prompts.slot-poster': prompt('slot-poster'),
  'prompts.slot-reach-outs': prompt('slot-reach-outs'),
  'prompts.text-ledger': prompt('text-ledger'),
  'prompts.character': prompt('character'),
  'requests.scene': request('scene'),
  'requests.dm': request('dm'),
  'requests.ledger': request('ledger'),
  'requests.slot-intro': request('slot-intro'),
  dmHistoryNote: fn('dmHistoryNote', ' note', (host) => host.dmHistoryNotes(never)),
  promptText: () => {
    const f = flag()
    return {
      hooks: { promptText: { edits: () => (f.hit(), {}), classCatalog: () => ({}) } },
      // One mod owns the text at a time, so the probe is the only one asked.
      ask: (host) => {
        const edits = host.promptTextEdits()
        const catalog = host.classCatalogEdits()
        return f.take() && edits !== undefined && catalog !== undefined
      }
    }
  },
  sceneCall: (id) => {
    const f = flag()
    return {
      hooks: { sceneCall: () => (f.hit(), { tagged: true }) },
      ask: (host) => {
        const tags = host.sceneCallTags({ request: never, spot: { spot: 'opening', cast: [] }, playthroughId: null, readerName: 'R' })
        return f.take() && JSON.stringify(tags[id]) === '{"tagged":true}'
      }
    }
  },
  characterFromDraft: fn('characterFromDraft', {}, (host) => host.characterFromDraft({}, { baseAppearance: [] }, {})),
  dmReplyLead: fn('dmReplyLead', undefined, (host) => host.dmReplyLead({ charId: 'c', character: never, lead: {}, signal: new AbortController().signal })),
  afterDmReply: fn('afterDmReply', undefined, (host) => host.afterDmReply({ charId: 'c', character: never, reply: never })),
  sceneReplyLanded: fn('sceneReplyLanded', undefined, (host) => host.sceneReplyLanded({ reply: {}, modReply: {}, spot: { spot: 'opening', cast: [] }, at: 0 })),
  textWhileBusy: fn('textWhileBusy', true, host => host.textWhileBusy({ charId: 'c', commitment: { kind: 'class', name: 'Math' } })),
  ownMeetupAsks: fn('ownMeetupAsks', true, host => host.ownMeetupAsks({ charId: 'c', description: 'Meet' })),
  asleepNow: fn('asleepNow', true, host => host.asleepNow({ charId: 'test', date: 5, time: 0 })),
  readReceipts: fn('readReceipts', true, host => host.readReceipts()),
  statusWords: fn('statusWords', true, host => host.statusWords()),
  chatListLights: fn('chatListLights', true, host => host.chatListLights()),
  warnBeforeMeetup: fn('warnBeforeMeetup', true, host => host.warnBeforeMeetup()),
  hangoutCheck: fn('hangoutCheck', false, host => host.hangoutCheck({ charId: 'c', startedBy: 'her', date: 0, time: 0 })),
  readerBooked: fn('readerBooked', true, host => host.readerBooked({ date: 0, time: 0 })),
  slotInterlude: fn('slotInterlude', { lines: [], rows: [] }, host => host.slotInterlude({ from: { date: 0, time: 1 }, to: { date: 1, time: 0 }, semesterIndex: 0, ledger: null })),
  relaxRows: fn('relaxRows', [], host => host.relaxRows({ date: 0, time: 0 })),
  relaxLabel: fn('relaxLabel', 'Rest', host => host.relaxLabel({ date: 0, time: 0 })),
  acceptLine: fn('acceptLine', 'omw!', host => host.acceptLine({ charId: 'c', mine: false })),
  relaxLine: fn('relaxLine', 'A quiet hour.', host => host.relaxLine({ date: 0, time: 0 })),
  openingLook: fn('openingLook', { room: { kind: 'herRoom', charId: 'c' } }, host => host.openingLook({ date: 0, time: 0, reply: {} })),
  interludePreview: fn('interludePreview', { at: 'from' }, host => host.interludePreview({ from: { date: 0, time: 1 }, to: { date: 1, time: 0 }, semesterIndex: 0, ledger: null })),
  sceneCut: fn('sceneCut', undefined, (host) => host.sceneCut({ length: 0 })),
  switchedOn: fn('switchedOn', undefined, (host) => host.startSwitchedOn()),
  afterSceneReply: fn('afterSceneReply', undefined, (host) => host.afterSceneReply({ reply: {}, cast: [], solo: true, ending: false })),
  afterReachOut: fn('afterReachOut', undefined, (host) => host.afterReachOut({ charId: 'c', character: never, reply: {} })),
  playerActs: fn('playerActs', undefined, (host) => host.playerActs()),
  gameEntered: fn('gameEntered', undefined, (host) => host.gameEntered()),
  keepSceneLedgerEntry: fn('keepSceneLedgerEntry', true, host => host.filterSceneLedger({memories:[{charKey:'test',type:'liked',desc:'test'}]})),
  slotSettled: fn('slotSettled', undefined, (host) => host.slotSettled(never)),
  slotStatusLines: fn('slotStatusLines', [], (host) => host.slotStatusLines({ nextSlot: 1 })),
  projectSlotMemories: fn('projectSlotMemories', {}, (host) => host.projectSlotMemories(never, {})),
  exercisedStats: fn('exercisedStats', undefined, (host) => host.exercisedStats(undefined, never)),
  settleSceneStats: fn('settleSceneStats', { deltas: never, lines: [] }, (host) => host.settleSceneStats({ deltas: never, lines: [] }, never)),
  statFloor: fn('statFloor', 1, (host) => host.statFloor('body')),
  statActivities: (id) => {
    const f = flag()
    return {
      hooks: { statActivities: (stat) => (f.hit(), [{ ...offer(id), stat }]), slotActivityAvailable: () => true },
      ask: (host) => host.statActivities('body').some((one) => one.owner === id) && f.take()
    }
  },
  slotActivityAvailable: (id) => {
    const f = flag()
    return {
      hooks: { slotActivityAvailable: () => (f.hit(), true) },
      ask: (host) => host.slotActivityAvailable(offer(id)) && f.take()
    }
  },
  saveNote: fn('saveNote', 'kept', (host) => host.saveNotes({})),
  fileFeedPost: fn('fileFeedPost', undefined, (host) => host.fileFeedPost({ charId: 'c', post, reply: {}, held: false, featured: false }, { nudge: () => {} })),
  postLikes: fn('postLikes', 3, (host) => host.postLikes({ kind: 'stranger', author: 'a', friends: 0 }, () => 0)),
  postVisible: fn('postVisible', true, (host) => host.postVisible(post)),
  postOutAt: fn('postOutAt', 5, (host) => host.postOutAt(post)),
  postComments: () => {
    const f = flag()
    return {
      hooks: { postComments: { View: Comp, claims: () => (f.hit(), false) } },
      // `claims` is asked of every mod that draws comments, on or off, so another mod leaves its comments out.
      ask: (host) => {
        host.ownedComments([{ id: 'c1', author: 'a', text: 't', date: 1 } as never], 'someone-else')
        return f.take()
      }
    }
  },
  postPicture: thing('postPicture', Comp, (host) => host.postPicture() === Comp),
  emojiTool: thing('emojiTool', Comp, (host) => host.emojiTool() === Comp),
  sentText: thing('sentText', { Text: Comp }, (host) => host.sentText()?.Text === Comp),
  endingChoice: fn('endingChoice', { label: 'On', prepare: async () => null }, (host) => host.endingChoice({ reason: never, playthroughId: null })),
  saveChoice: fn('saveChoice', { title: 'T', message: 'M', label: 'L', prepare: async () => null }, (host) => host.saveChoice({ playthroughId: 'p', save: never })),
  modDetail: fn('modDetail', Comp, (host) => host.modDetail(never)),
  // Asked by the mod's own id, on or off, so a player sees the preview before switching the mod on.
  optionPreviews: thing('optionPreviews', { group: Comp }, (host, id) => host.optionPreview(id, 'group') === Comp),
  optionControls: thing('optionControls', { option: Comp }, (host, id) => host.optionControl(id, 'option') === Comp),
  bunnyboardPage: (id) => thing('bunnyboardPage', { id, word: 'W', Mark: Comp, Page: Comp }, (host) => host.bunnyboardPages().some((page) => page.id === id))(id),
  updatesTab: (id) => thing('updatesTab', { id, word: 'W', Page: Comp }, (host) => host.updatesTabs().some((tab) => tab.id === id))(id),
  scenePlay: thing('scenePlay', { Seat: Comp, Panel: Comp }, (host, id) => host.scenePlays().some((one) => one.modId === id)),
  gameModals: (id) => thing('gameModals', { [id]: Comp }, (host) => host.gameModal(id) === Comp)(id),
  readerPictureAction: (id) => thing('readerPictureAction', Comp, (host) => host.readerPictureActions().some((one) => one.modId === id))(id),
  contactTab: (id) => thing('contactTab', { id, label: 'L', Panel: Comp }, (host) => host.contactTabs({ charId: 'c', isContact: true }).some((one) => one.modId === id))(id),
  editorField: thing('editorField', { read: () => null, write: () => ({}), Field: Comp }, (host, id) => host.editorFields().some((one) => one.modId === id)),
  settingsSection: slot('settingsSection'),
  portraitOverlay: slot('portraitOverlay'),
  phoneOverlay: slot('phoneOverlay'),
  conversationFoot: slot('conversationFoot'),
  chatsHeader: slot('chatsHeader'),
  mapOverlay: slot('mapOverlay'),
  photosPageSection: slot('photosPageSection'),
  editCharacterImages: slot('editCharacterImages'),
  stageLayer: slot('stageLayer'),
  panelLayer: slot('panelLayer'),
  messageAttachment: slot('messageAttachment'),
  contactPostExtra: slot('contactPostExtra'),
  railButton: slot('railButton'),
  landingTool: slot('landingTool'),
  gameMenuEntry: slot('gameMenuEntry'),
  advancedSettingsEntry: slot('advancedSettingsEntry')
}

describe('every hook in the table', () => {
  // One mod per row, on only while its row is asked; the registrations stay, as in the game.
  let on = ''
  hooksShim.setHookRules({ isOn: (id) => id === on, order: () => 0 })

  it('checks hangouts by default, logs a failed hook and lets any enabled veto skip the check', () => {
    const ids = ['probe:check-yes', 'probe:check-failed', 'probe:check-no']
    rendererKit.registerHooks(ids[0], { hangoutCheck: () => true })
    rendererKit.registerHooks(ids[1], { hangoutCheck: () => { throw Error('failed') } })
    rendererKit.registerHooks(ids[2], { hangoutCheck: () => false })
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ctx = { charId: 'c', startedBy: 'reader' as const, date: 0, time: 0 as const }
    try {
      hooksShim.setHookRules({ isOn: () => false, order: () => 0 })
      expect(hooksShim.hangoutCheck(ctx)).toBe(true)
      hooksShim.setHookRules({ isOn: id => ids.slice(0, 2).includes(id), order: id => ids.indexOf(id) })
      expect(hooksShim.hangoutCheck(ctx)).toBe(true)
      expect(warning).toHaveBeenCalled()
      hooksShim.setHookRules({ isOn: id => ids.includes(id), order: id => ids.indexOf(id) })
      expect(hooksShim.hangoutCheck(ctx)).toBe(false)
    } finally {
      warning.mockRestore()
      hooksShim.setHookRules({ isOn: id => id === on, order: () => 0 })
    }
  })

  it('collects enabled Relax rows in mod order and skips a failed hook', () => {
    const first = { label: 'First', onPick: () => undefined }
    const second = { label: 'Second', onPick: () => undefined }
    const ids = ['probe:relax-later', 'probe:relax-failed', 'probe:relax-first', 'probe:relax-off']
    rendererKit.registerHooks(ids[0], { relaxRows: () => [second] })
    rendererKit.registerHooks(ids[1], { relaxRows: () => { throw new Error('failed') } })
    rendererKit.registerHooks(ids[2], { relaxRows: () => [first] })
    rendererKit.registerHooks(ids[3], { relaxRows: () => [second] })
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    hooksShim.setHookRules({ isOn: id => ids.slice(0, 3).includes(id), order: id => -ids.indexOf(id) })
    try {
      expect(hooksShim.relaxRows({ date: 1, time: 1 })).toEqual([first, second])
    } finally {
      warning.mockRestore()
      hooksShim.setHookRules({ isOn: id => id === on, order: () => 0 })
    }
  })

  for (const row of HOOKS) {
    if (row.side !== 'renderer') continue
    const id = `probe:${row.name}`
    const askedWhenOff = (row as HookRow).askedWhenOff === true
    it(`${row.name}: registered through the kit, asked through the game's path${askedWhenOff ? ', on or off' : ' while on'}`, async () => {
      const probe = PROBES[row.name](id)
      rendererKit.registerHooks(id, probe.hooks)
      on = id
      expect(await probe.ask(hooksShim)).toBe(true)
      on = ''
      expect(await probe.ask(hooksShim)).toBe(askedWhenOff)
    })
  }

  it('is asked somewhere in the game, outside the kit', () => {
    const shims = ['src/renderer/mods/hooks.ts', 'src/renderer/mods/ModSlot.tsx']
    const sources = globSync(['src/**/*.ts', 'src/**/*.tsx'], { cwd: ROOT })
      .map((file) => file.split('\\').join('/'))
      .filter((file) => !shims.includes(file))
      .map((file) => readFileSync(resolve(ROOT, file), 'utf8'))
      .filter((source) => /from\s*['"][^'"]*(mods\/hooks|mods\/ModSlot|@vx\/modkit\/host\/renderer)['"]/.test(source))
      // The import statements go, so a dispatcher counts only where the file uses it: called, or handed on.
      .map((source) => stripComments(source).replace(/^import\s[\s\S]*?from\s*['"][^'"]+['"]/gm, ''))
    const silent = HOOKS.filter((row) => row.side === 'renderer').filter((row) => {
      // A place on screen is asked by name where a screen mounts the slot; anything else by its dispatchers.
      if (row.kind === 'slot') return !sources.some((source) => new RegExp(`['"]${row.name}['"]`).test(source))
      return !row.dispatch.every((name) => sources.some((source) => new RegExp(`\\b${name}\\b`).test(source)))
    })
    expect(silent.map((row) => row.name)).toEqual([])
  })
})
