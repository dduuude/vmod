import { describe, expect, it } from 'vitest'
import { checkScenePhoto, sceneDressed, scenePhotoReader, sceneReaderPerson, type ScenePhotoCall } from '../src/shared/photoScene'
import { buildAnimaPhotoPrompt, buildDuoPhotoPrompt, buildPhotoPrompt, duoOrder, sceneDuoParts, scenePhotoText, sceneShotTags, sceneWardrobeTexts } from '../src/shared/photoPrompt'
import { character } from './fixtures'
import { emptyPlayerLook, parsePlayerLook, rerollPlayerLook, SCENE_LOOK_FIELDS } from '../src/shared/photoPlayerLook'
import { normalizePhoto } from '../src/shared/photoTypes'
import { photoWardrobe } from '../src/shared/photoWardrobe'

const person = { firstName: 'Alex', gender: 'female', look: [], clothes: [] } as const
const anima: ScenePhotoCall = {
  engine: 'anima', limit: 4, summary: 'Alex played pool.', cooldown: [],
  roster: Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map(key => [key, person]))
}
const candidate = (...keys: string[]) => ({
  photo: true, shot: 'candid', poster: keys.find(key => key !== 'reader') ?? 'a', caption: 'what a night',
  place: 'the pool hall', frame: 'waist up', main_key: '', main_doing: '',
  people: keys.map(key => ({ key, action: 'She lines up a shot.', position: '', holding: '', looking_at: '' }))
})

describe('checking an after-scene photo', () => {
  it('drops unknown keys and duplicates and keeps the poster the answer names', () => {
    const answer = checkScenePhoto({ ...candidate('a', 'unknown', 'a', 'b'), poster: 'b' }, anima)
    expect(answer?.shot.people.map(person => person.key)).toEqual(['a', 'b'])
    expect(answer).toMatchObject({ poster: 'b', caption: 'what a night' })
    expect(checkScenePhoto({ ...candidate('a', 'b'), poster: 'c' }, anima)).toBeNull()
    expect(checkScenePhoto({ ...candidate('a', 'b'), poster: 'reader' }, anima)).toBeNull()
  })

  it('refuses a group over the engine limit, without ppm or on cooldown', () => {
    expect(checkScenePhoto(candidate('a', 'b', 'c', 'd', 'e'), anima)).toBeNull()
    expect(checkScenePhoto(candidate('a', 'b'), { ...anima, engine: 'sdxl', limit: 1 })).toBeNull()
    expect(checkScenePhoto(candidate('a', 'b'), { ...anima, cooldown: [['b', 'a']] })).toBeNull()
    expect(checkScenePhoto(candidate('a', 'b'), { ...anima, cooldown: [['a', 'b', 'c']] })).not.toBeNull()
    expect(checkScenePhoto(candidate('a', 'b'), { ...anima, engine: 'sdxl', limit: 2 })).not.toBeNull()
    expect(checkScenePhoto({ photo: false }, anima)).toBeNull()
  })

  it('takes a picture of the others without the poster, at most three on Anima and two on SDXL', () => {
    const byPoster = (...keys: string[]) => ({ ...candidate(...keys), shot: 'by_poster', poster: 'e' })
    expect(checkScenePhoto(byPoster('a', 'b', 'c'), anima)?.shot).toMatchObject({ shot: 'by_poster', poster: 'e' })
    expect(checkScenePhoto(byPoster('a', 'b', 'c', 'd'), anima)).toBeNull()
    expect(checkScenePhoto(byPoster('a', 'b'), { ...anima, engine: 'sdxl', limit: 2 })).not.toBeNull()
    // The poster said among the people of their own picture is left out of it.
    expect(checkScenePhoto(byPoster('e', 'a'), anima)?.shot.people.map(one => one.key)).toEqual(['a'])
    // Anyone else's photo has its poster in it.
    expect(checkScenePhoto({ ...candidate('a', 'b'), poster: 'e' }, anima)).toBeNull()
  })

  it('keeps shot, poster, people, frame and places through a save, and drops what is broken', () => {
    const placed = {
      ...candidate('a', 'b', 'c'), shot: 'selfie', poster: 'a', main_key: 'b', main_doing: 'taking a shot',
      people: candidate('a', 'b', 'c').people.map((one, index) => ({
        ...one, position: ['In front', 'behind', 'behind'][index], holding: index === 1 ? 'a pool cue' : '', looking_at: 'the viewer'
      }))
    }
    const shot = checkScenePhoto(placed, anima)?.shot
    expect(shot).toMatchObject({ shot: 'selfie', poster: 'a', frame: 'waist up', focus: { key: 'b', doing: 'taking a shot' } })
    expect(shot?.people.map(one => [one.position, one.holding, one.lookingAt])).toEqual([
      ['in front', undefined, 'the viewer'], ['behind', 'a pool cue', 'the viewer'], ['behind', undefined, 'the viewer']
    ])
    expect(normalizePhoto({ tier: 'everyday', sceneShot: shot }, {})).toEqual({ tier: 'everyday', sceneShot: shot })

    // A PE class's photo keeps it through a save and dresses its characters in their PE kit.
    const pe = { ...shot!, classOutfit: 'pe' as const }
    expect(normalizePhoto({ tier: 'everyday', sceneShot: pe }, {})?.sceneShot?.classOutfit).toBe('pe')
    expect(normalizePhoto({ tier: 'everyday', sceneShot: { ...shot!, classOutfit: 'swim' } }, {})?.sceneShot).not.toHaveProperty('classOutfit')
    const kit = { charId: 'a', outfit: ['blazer'], peOutfit: ['gym shorts'], swimOutfit: ['bikini'] } as unknown as Parameters<typeof sceneDressed>[0]
    const inPe = sceneDressed(kit, pe, 'everyday')
    expect(photoWardrobe(inPe, 'laughing at a joke', false, false)).toEqual(['gym shorts'])
    // A set the picture names, or the water, still wins over the kit.
    expect(photoWardrobe(inPe, 'laughing in her everyday clothes', false, false)).toEqual(['blazer'])
    expect(photoWardrobe(inPe, 'She swims a lap in the pool', false, false)).toEqual(['bikini'])
    expect(photoWardrobe(sceneDressed(kit, shot, 'everyday'), 'laughing at a joke', false, false)).toEqual(['blazer'])

    // Everyday clothes said of one person survive into their prompt, though the words are dropped.
    const sara = character({ charId: 'a', outfit: ['blazer'], peOutfit: ['striped_gym_shirt'] })
    const court = { ...pe, place: 'on a dry basketball court', people: [
      { ...pe.people[0], key: 'a', description: 'She waves in her everyday clothes' },
      { ...pe.people[1], key: 'b', description: 'She waves' }
    ] }
    const solo = buildPhotoPrompt(sceneDressed(sara, court, 'everyday'), 'everyday', scenePhotoText(court, [sara])).positive
    expect(solo).toContain('blazer')
    expect(solo).not.toContain('gym')
    expect(sceneDressed({ ...sara, charId: 'b' }, court, 'everyday')).not.toHaveProperty('sceneSet')

    // One person's swimsuit never dresses the other, on either engine.
    const mia = character({ charId: 'a', firstName: 'Mia', outfit: ['blazer'], peOutfit: ['red_gym_shirt'], swimOutfit: ['red_swimsuit'] })
    const ivy = character({ charId: 'b', firstName: 'Ivy', outfit: ['cardigan'], peOutfit: ['blue_gym_shirt'], swimOutfit: ['blue_swimsuit'] })
    const swim = { ...court, people: [
      { ...court.people[0], description: 'She waves in her swimsuit' },
      { ...court.people[1], description: 'She laughs' }
    ] }
    const pair = [sceneDressed(mia, swim, 'everyday'), sceneDressed(ivy, swim, 'everyday')] as const
    const group = buildAnimaPhotoPrompt(pair, 'everyday', scenePhotoText(swim, pair), undefined, true, undefined,
      sceneWardrobeTexts(swim, pair)).positive
    expect(group).toMatch(/red.swimsuit/)
    expect(group).toMatch(/blue.gym.shirt/)
    expect(group).not.toMatch(/blue.swimsuit/)
    const parts = sceneDuoParts(swim, pair[0], pair[1])!
    const duo = buildDuoPhotoPrompt(pair[0], pair[1], 'everyday', scenePhotoText(swim, pair), 'ppm', parts.individual,
      undefined, false, parts)
    expect(duo.right).toContain('blue_gym_shirt')
    expect(duo.right).not.toContain('blue_swimsuit')

    const broken = { ...shot!, shot: 'portrait', frame: 'knees', poster: 7, people: shot!.people.map((one, index) => index ? one : { ...one, position: 'behind the bar' }) }
    const loaded = normalizePhoto({ tier: 'everyday', sceneShot: broken }, {})?.sceneShot
    expect(loaded?.people.some(one => one.position)).toBe(false)
    expect(loaded).not.toHaveProperty('shot')
    expect(loaded).not.toHaveProperty('frame')
    expect(loaded).not.toHaveProperty('poster')
    // Two people can't both be in front, and an older photo without the new fields loads as it was.
    const twice = { ...placed, people: placed.people.map(one => ({ ...one, position: 'in front' })) }
    expect(checkScenePhoto(twice, anima)?.shot.people.some(one => one.position)).toBe(false)
    const older = { engine: 'anima', place: 'the pool hall', people: [{ key: 'a', description: 'She lines up a shot.' }] }
    expect(normalizePhoto({ tier: 'everyday', sceneShot: older }, {})?.sceneShot).toEqual(older)
  })

  it('draws an SDXL pair on the sides its people take, and keeps no other places', () => {
    const sdxl = { ...anima, engine: 'sdxl' as const, limit: 2 }
    const pair = (left: string, right: string) => ({
      ...candidate('a', 'b'), people: candidate('a', 'b').people.map((one, index) => ({ ...one, position: [left, right][index] }))
    })
    const swapped = checkScenePhoto(pair('right', 'left'), sdxl)!.shot
    const a = { charId: 'a' }
    const b = { charId: 'b' }
    expect(duoOrder(swapped, [a, b])).toEqual([b, a])
    expect(duoOrder(checkScenePhoto(pair('left', 'right'), sdxl)!.shot, [a, b])).toEqual([a, b])
    const stacked = checkScenePhoto(pair('in front', 'behind'), sdxl)!.shot
    expect(stacked.people.some(one => one.position)).toBe(false)
    expect(duoOrder(stacked, [a, b])).toEqual([a, b])
  })
})

describe('a scene photo answered by feed handle', () => {
  it('reads the poster as their roster key', () => {
    const roster = {
      ...anima.roster,
      b: { ...person, handle: '@makima_shol' },
      c: { ...person, handle: 'twin' },
      d: { ...person, handle: 'twin' }
    }
    const call = { ...anima, roster }
    expect(checkScenePhoto({ ...candidate('a', 'b'), poster: 'makima_shol' }, call)?.poster).toBe('b')
    expect(checkScenePhoto({ ...candidate('a', 'b'), poster: '@Makima_Shol' }, call)?.poster).toBe('b')
    expect(checkScenePhoto({ ...candidate('a', 'b'), poster: 'twin' }, call)).toBeNull()
  })
})

describe('the reader in an after-scene photo', () => {
  const roster = { ...anima.roster, reader: { ...person, names: ['the reader', 'Alex'], reader: true as const } }
  const withReader = { ...anima, roster, readerPosters: ['a', 'b'] }
  it('keeps the reader on the roster only by key and always picks a character to post', () => {
    const raw = { ...candidate('reader', 'Alex', 'b'), poster: 'b' }
    expect(checkScenePhoto(raw, withReader)?.shot.people.map(one => one.key)).toEqual(['reader', 'b'])
    expect(checkScenePhoto(candidate('reader'), withReader)).toBeNull()
    expect(checkScenePhoto(candidate('reader', 'b'), { ...withReader, engine: 'sdxl', limit: 1 })).toBeNull()
    expect(checkScenePhoto(candidate('reader', 'b'), anima)?.shot.people).toHaveLength(1)
  })

  it('lets only a character at least friends with the reader post the reader', () => {
    expect(checkScenePhoto({ ...candidate('reader', 'c'), poster: 'c' }, withReader)).toBeNull()
    expect(checkScenePhoto({ ...candidate('reader'), shot: 'by_poster', poster: 'c' }, withReader)).toBeNull()
    expect(checkScenePhoto({ ...candidate('reader'), shot: 'by_poster', poster: 'b' }, withReader)).not.toBeNull()
    expect(checkScenePhoto({ ...candidate('reader', 'a'), poster: 'a' }, { ...withReader, readerPosters: undefined })).toBeNull()
    expect(checkScenePhoto(candidate('c', 'd'), withReader)).not.toBeNull()
  })

  it('loads old looks and keeps fallback clothes, the reader adapter and the new field locks', () => {
    const old = { ...emptyPlayerLook(), upperBody: 'yellow hoodie' }
    expect(parsePlayerLook(old)).toEqual(old)
    const look = { ...old, lowerBody: 'jeans, boots', nudeBody: 'trimmed_pubic_hair',
      locks: { lowerBody: true }, lora: { name: 'reader.safetensors' } }
    expect(parsePlayerLook(look)).toEqual(look)
    expect(rerollPlayerLook(look, 'female', () => 0, SCENE_LOOK_FIELDS)).toMatchObject({
      lowerBody: 'jeans, boots', nudeBody: 'female_pubic_hair'
    })
    const shot = checkScenePhoto(candidate('reader', 'a'), withReader)!.shot
    const reader = scenePhotoReader('Alex', 'female', look, 'sdxl')
    const stored = normalizePhoto({ tier: 'everyday', sceneShot: { ...shot, engine: 'sdxl', reader } }, {})
    expect(stored?.sceneShot?.reader).toEqual(reader)
    expect(sceneReaderPerson(reader)).toMatchObject({
      charId: 'reader', outfit: ['yellow hoodie', 'jeans', 'boots'], lora: look.lora
    })
    expect(scenePhotoReader('Alex', 'female', look, 'anima', 'green sweater, skirt').look)
      .toEqual({ head: '', headAccessories: '', body: '', upperBody: 'green sweater, skirt' })
  })

})

describe('the words of a scene photo', () => {
  const may = character({ charId: 'a', firstName: 'May', lastName: 'Rose' })
  const shotOf = (person: Record<string, string>, place = 'the quad') => checkScenePhoto({
    ...candidate('a'), place, people: [{ ...candidate('a').people[0], ...person }]
  }, anima)!.shot

  it('takes out a name as written, not the word it shares', () => {
    const text = scenePhotoText(shotOf({ action: 'She smells a rose and says she may stay. Rose laughs.' }, 'The rose garden'), [may])
    expect(text).toContain('The rose garden')
    expect(text).toContain('smells a rose and says she may stay. her laughs')
    // A place called by her name keeps it.
    expect(scenePhotoText(shotOf({ action: 'She waits in the Rose Garden' }), [may])).toContain('in the Rose Garden')
  })

  it('keeps her own phone in a candid photo and reads a bare "nothing" alone as closed eyes', () => {
    expect(scenePhotoText(shotOf({ looking_at: 'her phone' }), [may])).toContain('Looking at her phone')
    expect(scenePhotoText(shotOf({ looking_at: 'the camera screen' }), [may])).toContain('Looking at the screen')
    expect(scenePhotoText(shotOf({ looking_at: 'the camera' }), [may])).toContain('Looking at the viewer')
    expect(scenePhotoText(shotOf({ looking_at: 'nothing in particular' }), [may])).not.toContain('Eyes closed')
    expect(scenePhotoText(shotOf({ looking_at: 'nothing' }), [may])).toContain('Eyes closed')
    // The tags agree with the words: only a camera that is not hers looks back.
    expect(sceneShotTags(shotOf({ looking_at: 'her camera' }), 1).positive).not.toContain('looking at viewer')
    expect(sceneShotTags(shotOf({ looking_at: 'the camera screen' }), 1).positive).not.toContain('looking at viewer')
    expect(sceneShotTags(shotOf({ looking_at: 'the camera' }), 1).positive).toContain('looking at viewer')
  })
})

describe('bare under the covers in an aftermath photo', () => {
  const her = character({ charId: 'a', outfit: ['blazer'] })
  const him = character({ charId: 'b', outfit: ['hoodie'] })
  const moment = 'She lies bare under the sheets while he sits on the edge of the bed in his hoodie and boxers'
  const shot = (a: string, b: string) => ({
    engine: 'anima', framing: 'together', place: moment, poster: 'a',
    people: [{ key: 'a', description: a }, { key: 'b', description: b }]
  }) as unknown as Parameters<typeof sceneDressed>[1]

  it('undresses only the person whose own words have them bare under the covers', () => {
    const picture = shot('She lies bare under the sheets', 'He sits on the edge of the bed in his hoodie')
    expect(sceneDressed(her, picture, 'suggestive').outfit).toEqual(['naked_sheet'])
    expect(sceneDressed(him, picture, 'suggestive').outfit).toEqual(['hoodie'])
    // One sentence given to both, or only the shared place, does not say who is bare.
    expect(sceneDressed(her, shot(moment, moment), 'suggestive').outfit).toEqual(['blazer'])
    expect(sceneDressed(him, shot(moment, moment), 'suggestive').outfit).toEqual(['hoodie'])
    expect(sceneDressed(her, shot('', ''), 'suggestive').outfit).toEqual(['blazer'])
  })

  it('reads bare feet and rain on the window as dressed', () => {
    const picture = shot('Rain covers the window; she pads around in bare feet', 'He reads under the blanket')
    expect(sceneDressed(her, picture, 'suggestive').outfit).toEqual(['blazer'])
    expect(sceneDressed(him, picture, 'suggestive').outfit).toEqual(['hoodie'])
  })
})
