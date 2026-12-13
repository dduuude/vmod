import { describe, expect, it } from 'vitest'
import {
  aftermathCandidates, aftermathDue, aftermathFramings, aftermathTiming, checkAftermathPhoto, type AftermathPhotoCall
} from '../src/shared/photoAftermath'
import { emptyPlayerLook } from '../src/shared/photoPlayerLook'
import { scenePhotoReader, type ScenePhotoShot } from '../src/shared/photoScene'
import { normalizePhoto } from '../src/shared/photoTypes'

const lina = { firstName: 'Lina', gender: 'female', look: [], clothes: [] } as const
const call: AftermathPhotoCall = {
  engine: 'anima',
  summary: 'Minato spent the night at Lina\'s.',
  candidates: { lina },
  reader: { names: ['the reader', 'Minato'], gender: 'male' },
  readerDrawn: true,
  framings: aftermathFramings('anima', true, false),
  ceiling: 'explicit'
}
const answer = (over: Record<string, unknown> = {}) => ({
  photo: true, sender: 'lina', texts: ['last night 🥺', ' ', 'come back soon'], framing: 'her',
  tier: 'suggestive', moment: 'Lying in bed in an oversized shirt, morning light through the curtains.', ...over
})

describe('checking an aftermath photo', () => {
  it('keeps a known sender and her texts, and refuses an unknown one', () => {
    expect(checkAftermathPhoto(answer(), call)).toMatchObject({ sender: 'lina', texts: ['last night 🥺', 'come back soon'] })
    expect(checkAftermathPhoto(answer({ sender: 'roxy' }), call)).toBeNull()
    expect(checkAftermathPhoto({ photo: false }, call)).toBeNull()
  })

  it('refuses a tier above the ceiling, said or described', () => {
    const suggestive = { ...call, ceiling: 'suggestive' as const }
    expect(checkAftermathPhoto(answer({ tier: 'explicit' }), suggestive)).toBeNull()
    expect(checkAftermathPhoto(answer({ moment: 'Lying naked in bed, morning light.' }), suggestive)).toBeNull()
    expect(checkAftermathPhoto(answer({ moment: 'Lying naked in bed, morning light.' }), call)?.tier).toBe('explicit')
    // His bare chest is not hers: the two of them under the sheets stay suggestive.
    const pair = answer({ framing: 'together', moment: 'Tangled under the sheets, her head on his bare chest, her bare shoulders showing.' })
    expect(checkAftermathPhoto(pair, suggestive)?.tier).toBe('suggestive')
    expect(checkAftermathPhoto(answer({ framing: 'together', moment: 'Under the sheets, her bare chest against his.' }), suggestive)).toBeNull()
  })

  it('offers only the framings the engine and the reader can draw', () => {
    expect(aftermathFramings('sdxl', true, false)).toEqual(['her', 'pov'])
    expect(aftermathFramings('sdxl', true, true)).toEqual(['her', 'pov', 'together'])
    expect(aftermathFramings('anima', true, false)).toEqual(['her', 'pov', 'together'])
    expect(aftermathFramings('anima', false, true)).toEqual(['her', 'pov'])
    const unseen = { ...call, readerDrawn: false, framings: aftermathFramings('anima', false, false) }
    expect(checkAftermathPhoto(answer({ framing: 'together' }), unseen)).toBeNull()
    expect(checkAftermathPhoto(answer({ framing: 'pov' }), unseen)?.framing).toBe('pov')
  })

  it('keeps the sender, the reader for the two of them and at most two other candidates', () => {
    const many = { ...call, candidates: { lina, roxy: lina, mia: lina, kai: lina } }
    const person = (key: string, position = '') => ({ key, action: 'She lies back.', position, looking_at: 'the viewer' })
    const people = (...keys: string[]) => checkAftermathPhoto(
      answer({ framing: 'together', people: keys.map(key => person(key)) }), many)?.people?.map(one => one.key)
    expect(people('lina', 'reader', 'roxy', 'stranger')).toEqual(['lina', 'reader', 'roxy'])
    expect(people('lina', 'reader', 'roxy', 'mia')).toEqual(['lina', 'reader', 'roxy', 'mia'])
    // Four characters is one too many, and the photo is drawn from its moment instead.
    expect(checkAftermathPhoto(answer({ people: ['lina', 'roxy', 'mia', 'kai'].map(key => person(key)) }), many)?.people).toBeUndefined()
    expect(people('roxy', 'reader')).toBeUndefined()
    expect(people('lina')).toBeUndefined()
    const stacked = checkAftermathPhoto(answer({ framing: 'together', people: [person('lina', 'On top'), person('reader', 'underneath')] }), many)
    expect(stacked?.people?.map(one => one.position)).toEqual(['on top', 'underneath'])
    // A place said in the prompt's own words is the place it opens with.
    const selfie = checkAftermathPhoto(answer({ people: [person('lina', 'in front, close to the viewer'), person('roxy', 'behind')] }), many)
    expect(selfie?.people?.map(one => one.position)).toEqual(['in front', 'behind'])
    const sdxl = { ...many, engine: 'sdxl' as const }
    expect(checkAftermathPhoto(answer({ framing: 'together', people: [person('lina'), person('reader'), person('roxy')] }), sdxl)?.people)
      .toBeUndefined()
  })

  it('loads a saved aftermath photo, a bare reader included', () => {
    const look = { ...emptyPlayerLook(), head: 'black_hair', upperBody: 'grey hoodie', nudeBody: 'male_pubic_hair' }
    const her: ScenePhotoShot = {
      engine: 'sdxl', framing: 'pov', people: [{ key: 'lina', description: 'Lying back in bed.' }]
    }
    const together: ScenePhotoShot = {
      engine: 'anima', framing: 'together',
      people: [{ key: 'lina', description: 'Tangled in the sheets.' }, { key: 'reader', description: 'Tangled in the sheets.' }],
      reader: scenePhotoReader('Minato', 'male', look, 'anima', undefined, true)
    }
    for (const sceneShot of [her, together]) {
      expect(normalizePhoto({ tier: 'explicit', scene: 'x', file: 'a.webp', sceneShot }, {})?.sceneShot).toEqual(sceneShot)
    }
    expect(together.reader?.look.nudeBody).toBe('male_pubic_hair')
  })
})

describe('when an aftermath photo is asked for', () => {
  const cast = [
    { charId: 'a', charKey: 'lina_park', partner: false },
    { charId: 'b', charKey: 'roxy_hale', partner: true }
  ]

  it('asks the cast a sex act names, at any hour', () => {
    const acts = [{ kind: 'kiss', chars: ['roxy_hale'] }, { kind: 'sex', chars: ['lina_park', 'kai_mori'] }]
    expect(aftermathCandidates({ acts, cast, night: false })).toEqual(['a'])
  })

  it('leaves a night with a partner to the summary, and asks nobody otherwise', () => {
    expect(aftermathCandidates({ acts: [], cast, night: true })).toEqual(['b'])
    expect(aftermathCandidates({ acts: undefined, cast, night: false })).toEqual([])
    expect(aftermathCandidates({ acts: [], cast: [cast[0]], night: true })).toEqual([])
  })
})

it('sends an aftermath only in the slot right after its scene', () => {
  expect(aftermathDue(3, 1)).toEqual({ date: 4, time: 0 })
  expect(aftermathDue(4, 0)).toEqual({ date: 4, time: 1 })
  // A held late night leaves the clock on the scene's own slot: the aftermath waits for its morning.
  expect(aftermathTiming({ date: 3, time: 1 }, { date: 3, time: 1 })).toBe('early')
  expect(aftermathTiming({ date: 3, time: 1 }, { date: 4, time: 0 })).toBe('due')
  expect(aftermathTiming({ date: 3, time: 1 }, { date: 4, time: 1 })).toBe('late')
})
