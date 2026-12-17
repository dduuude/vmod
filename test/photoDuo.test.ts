import { describe, expect, it } from 'vitest'
import { pickPhotoPeople, photoFriendHandle } from '../src/shared/photoDuo'
import { buildDuoPhotoPrompt, duoHeadCount, faceHalfOf, withoutTouching } from '../src/shared/photoPrompt'
import { character } from './fixtures'

describe('who is in a group photo', () => {
  it('takes two different people from the scene, and nobody from a scene with fewer', () => {
    const friends = { 'ana|lia': { affinity: 4 }, 'ana|risa': { affinity: 5 }, 'lia|risa': { affinity: 6 } }
    expect(pickPhotoPeople(['risa', 'ana', 'lia'], friends, 2, () => 0)).toEqual(['risa', 'ana'])
    expect(pickPhotoPeople(['risa', 'ana', 'lia'], friends, 2, () => 0.99)).toEqual(['lia', 'ana'])
    expect(pickPhotoPeople(['risa', 'risa'], friends, 2, () => 0)).toBeNull()
    expect(pickPhotoPeople(['risa'], friends, 2)).toBeNull()
  })

  it('takes only friends or a couple, as the feed does', () => {
    const relationships = {
      'ana|risa': { affinity: -4 },
      'lia|risa': { affinity: 2 },
      'ana|lia': { affinity: 4 }
    }
    for (const roll of [0, 0.25, 0.5, 0.99]) {
      const pair = pickPhotoPeople(['risa', 'ana', 'lia'], relationships, 2, () => roll)!
      expect(pair.sort()).toEqual(['ana', 'lia'])
    }
    // Acquaintances and strangers who only share the scene get no photo together.
    expect(pickPhotoPeople(['risa', 'lia'], relationships, 2)).toBeNull()
    expect(pickPhotoPeople(['risa', 'lia'], {}, 2)).toBeNull()
    expect(pickPhotoPeople(['risa', 'ana'], relationships, 2)).toBeNull()
    // A couple counts whatever their affinity.
    expect(pickPhotoPeople(['risa', 'lia'], { 'lia|risa': { affinity: 0, dating: 3 } }, 2, () => 0))
      .toEqual(['risa', 'lia'])
  })
})

describe('the friend tagged under a photo', () => {
  it('reads their current friendship and her handle, leaving other pairs and missing handles untagged', () => {
    const info = { ana: { handle: 'ana.moss' } }
    const relationships = { 'ana|risa': { affinity: 3 } }
    for (const affinity of [-6, -4, -3, 0, 3, 4, 6]) {
      relationships['ana|risa'].affinity = affinity
      expect(photoFriendHandle(relationships, 'risa', 'ana', info))
        .toBe(affinity >= 4 ? 'ana.moss' : null)
    }
    expect(photoFriendHandle({}, 'risa', 'ana', info)).toBeNull()
    expect(photoFriendHandle(undefined, 'risa', 'ana', info)).toBeNull()
    expect(photoFriendHandle(relationships, 'risa', undefined, info)).toBeNull()
    expect(photoFriendHandle(relationships, 'risa', 'risa', info)).toBeNull()
    expect(photoFriendHandle(relationships, 'risa', 'ana', {})).toBeNull()
    expect(photoFriendHandle(relationships, 'risa', 'ana', { ana: { handle: '' } })).toBeNull()
  })
})

describe('a picture of two', () => {
  const risa = character({ charId: 'risa', firstName: 'Risa', lastName: 'Vale', outfit: ['pink_top', 'black_thighhighs', 'white_sneakers'] })
  const ana = character({ charId: 'ana', firstName: 'Ana', lastName: 'Moss', outfit: ['brown_sweater'] })

  it('counts the heads of each pairing for the scene, and opens each half on its own subject', () => {
    const kai = character({ charId: 'kai', firstName: 'Kai', gender: 'male', baseAppearance: ['1boy', 'male_focus', 'black_hair'] })
    const ren = character({ charId: 'ren', firstName: 'Ren', gender: 'male', baseAppearance: ['1boy', 'brown_hair'] })
    expect(duoHeadCount(risa, ana)).toEqual(['2girls', 'multiple_girls'])
    expect(duoHeadCount(risa, kai)).toEqual(['1girl', '1boy'])
    expect(duoHeadCount(kai, risa)).toEqual(['1girl', '1boy'])
    expect(duoHeadCount(kai, ren)).toEqual(['2boys', 'multiple_boys'])
    const wide = buildDuoPhotoPrompt(kai, risa, 'everyday', 'Kai and Risa at the cafe', 'ppm')
    expect(wide.left).toMatch(/^masterpiece, best_quality, very_aesthetic, 1boy, /)
    expect(wide.right).toMatch(/^masterpiece, best_quality, very_aesthetic, 1girl, /)
    expect(wide.scene).toContain('1girl, 1boy')
    for (const half of [wide.left, wide.right]) {
      expect(half).not.toMatch(/\bsolo\b|male_focus|1girl, 1boy|multiple_/)
    }
  })


  it('keeps their faces apart, and leaves her legs out of a shot from the waist up', () => {
    const prompts = buildDuoPhotoPrompt(risa, ana, 'everyday', 'Me and Ana at the cafe, kissing and smiling at the camera')
    expect(prompts.scene).not.toMatch(/kiss|Ana/)
    expect(prompts.scene).toContain('her friend')
    expect(prompts.left).toContain('(pink_top:1.2)')
    expect(prompts.left).not.toMatch(/thighhighs|sneakers/)
    expect(prompts.right).toContain('(brown_sweater:1.2)')
    expect(prompts.negative).not.toMatch(/\b2girls\b|multiple_girls/)
  })

  it('keeps "her and her friend" together, and splits only at a later contrast', () => {
    const both = buildDuoPhotoPrompt(risa, ana, 'everyday', 'Her and her friend both winking at the camera.')
    expect(both.left).toMatch(/\bone_eye_closed\b/)
    expect(both.right).toMatch(/\bone_eye_closed\b/)
    const later = buildDuoPhotoPrompt(
      risa, ana, 'everyday', 'Her and her friend at the cafe with her waving while her friend winks.'
    )
    expect(later.left).toMatch(/\bwaving\b/)
    expect(later.left).not.toMatch(/\bone_eye_closed\b/)
    expect(later.right).toMatch(/\bone_eye_closed\b/)
    expect(later.right).not.toMatch(/\bwaving\b/)
  })

  it.each([
    'A photo of her and her friend both winking at the camera.',
    'A selfie of me and Ana both winking at the camera.'
  ])('keeps the two of them together wherever the caption names them: %s', (caption) => {
    const both = buildDuoPhotoPrompt(risa, ana, 'everyday', caption)
    expect(both.left).toMatch(/\bone_eye_closed\b/)
    expect(both.right).toMatch(/\bone_eye_closed\b/)
  })

  it("reads her friend's face past a comma, and keeps what both of them do", () => {
    const shy = buildDuoPhotoPrompt(
      risa, ana, 'suggestive',
      'Her and her friend at the pool, with her winking while her friend gives an awkward, shy smile, side by side.'
    )
    expect(shy.left).toMatch(/\bone_eye_closed\b/)
    expect(shy.right).toMatch(/\bsmile\b/)
    expect(shy.right).not.toMatch(/\bone_eye_closed\b/)
    const laughing = buildDuoPhotoPrompt(
      risa, ana, 'everyday', 'Her and her friend at the cafe, her pouting while her friend looks away, both laughing.'
    )
    expect(laughing.left).toMatch(/\bpout\b/)
    expect(laughing.left).toMatch(/\blaughing\b/)
    expect(laughing.right).toMatch(/\blaughing\b/)
    expect(laughing.right).not.toMatch(/\bpout\b/)
  })

  it('splits a prefixed caption at its later contrast', () => {
    const later = buildDuoPhotoPrompt(
      risa, ana, 'everyday', 'A photo of her and her friend at the cafe with her waving while her friend winks.'
    )
    expect(later.left).toMatch(/\bwaving\b/)
    expect(later.right).toMatch(/\bone_eye_closed\b/)
    expect(later.right).not.toMatch(/\bwaving\b/)
  })

  it('gives each girl the face the caption gives her, and both the same where it splits none', () => {
    const split = buildDuoPhotoPrompt(risa, ana, 'everyday', 'Me and Ana in a cafe booth, me smiling softly while Ana grins widely')
    expect(split.left).toMatch(/\bsmile\b/)
    expect(split.left).not.toMatch(/\bgrin\b/)
    expect(split.right).toMatch(/\bgrin\b/)
    expect(split.right).not.toMatch(/\bsmile\b/)
    const shared = buildDuoPhotoPrompt(risa, ana, 'everyday', 'Me and Ana in a cafe booth, both laughing')
    expect(shared.left).toMatch(/\blaughing\b/)
    expect(shared.right).toMatch(/\blaughing\b/)
  })

  it.each([
    ['everyday clothes', 'pink_top', 'brown_sweater'],
    ['PE kit', 'gym_uniform', 'gym_uniform'],
    ['swimsuits', 'white_bikini', 'white_bikini']
  ])('keeps the place after their %s, with each outfit in its own half', (set, left, right) => {
    const sender = {
      ...risa,
      peOutfit: ['gym_uniform'],
      swimOutfit: ['white_bikini']
    }
    const friend = {
      ...ana,
      peOutfit: ['gym_uniform'],
      swimOutfit: ['white_bikini']
    }
    const prompts = buildDuoPhotoPrompt(
      sender,
      friend,
      'suggestive',
      `A photo of her and Ana in their ${set} beside the arcade cabinets, smiling.`
    )
    expect(prompts.scene).toContain('A photo of her and her friend beside the arcade cabinets, smiling')
    expect(prompts.scene).not.toContain(set)
    expect(prompts.left).toContain(left)
    expect(prompts.right).toContain(right)
  })

  it('only drops a resting head when it meets the other person', () => {
    for (const rest of ['her hand', 'her pillow', 'the headboard']) {
      const action = `She rests her head on ${rest}`
      expect(withoutTouching(action)).toBe(action)
    }
    expect(withoutTouching('She rests her head on her shoulder')).toBe('She')
  })

  it('keeps their room and the place after touching', () => {
    const prompts = buildDuoPhotoPrompt(
      risa,
      ana,
      'everyday',
      'Her and Ana in her room wearing their everyday clothes, smiling.'
    )
    expect(prompts.scene).toContain('Her and her friend in her room, smiling')
    expect(withoutTouching('Her and her friend cheek to cheek beside the arcade cabinets.')).toBe(
      'Her and her friend beside the arcade cabinets.'
    )
    // A hug stays: each keeps to their own side.
    expect(withoutTouching('Her and her friend hugging.')).toBe('Her and her friend hugging.')
  })

  it('keeps described clothes out of the scene and each wardrobe in its own half', () => {
    const prompts = buildDuoPhotoPrompt(
      risa,
      ana,
      'everyday',
      'Her and Ana in matching pink hoodies beside the arcade cabinets.'
    )
    expect(prompts.scene).not.toContain('matching pink hoodies')
    expect(prompts.scene).toContain('beside the arcade cabinets')
    expect(prompts.left).toContain('(pink_top:1.2)')
    expect(prompts.right).toContain('(brown_sweater:1.2)')
  })

  it('keeps a close-up selfie at waist framing in both halves', () => {
    const prompts = buildDuoPhotoPrompt(
      risa,
      ana,
      'everyday',
      'A close-up selfie of her and Ana in her room'
    )
    for (const prompt of [prompts.scene, prompts.left, prompts.right]) {
      expect(prompt).toContain('(upper_body:1.3)')
      expect(prompt).not.toContain('portrait')
    }
  })

  it('gives each girl the gesture the caption gives her', () => {
    const prompts = buildDuoPhotoPrompt(risa, ana, 'everyday', 'Me and Ana in a booth, me flashing a peace sign while Ana gives a thumbs up')
    expect(prompts.left).toMatch(/\bv\b/)
    expect(prompts.left).not.toContain('thumbs_up')
    expect(prompts.right).toContain('thumbs_up')
    expect(prompts.right).not.toMatch(/\bv\b/)
  })

  it('splits a blush and a blown kiss to the girl the caption gives them, and leaves her chin untagged', () => {
    const blush = buildDuoPhotoPrompt(risa, ana, 'everyday', 'Me and Ana on my bed, me giving a thumbs up while Ana blushes')
    expect(blush.right).toContain('blush')
    expect(blush.right).not.toContain('thumbs_up')
    const kiss = buildDuoPhotoPrompt(risa, ana, 'everyday', 'Me and Ana in a booth, me blowing a kiss while Ana smirks')
    expect(kiss.scene).toContain('blowing a kiss')
    expect(kiss.left).toContain('blowing_kiss')
    const chin = buildDuoPhotoPrompt(risa, ana, 'everyday', 'Her and Ana in a booth, her with her chin on her hand while Ana pouts')
    expect(chin.left).not.toContain('head_rest')
    expect(chin.scene).toContain('chin on her hand')
  })

  it('says a long dress without its length in a picture of two', () => {
    const gown = { ...ana, outfit: ['dark blue strapless tube top long dress', 'black_maxi_dress'] }
    const prompts = buildDuoPhotoPrompt(risa, gown, 'everyday', 'Me and Ana on the rooftop')
    expect(prompts.right).toContain('dark blue strapless tube top dress')
    expect(prompts.right).toContain('black_dress')
    expect(prompts.right).not.toMatch(/long dress|maxi/)
  })

  it('leaves her swimsuit bottom out of a picture of two from the waist up', () => {
    const swim = { ...risa, swimOutfit: ['green_bikini_top', 'tie_side_bikini_bottom'] }
    const prompts = buildDuoPhotoPrompt(swim, ana, 'everyday', 'Me and Ana at the pool in our swimsuits')
    expect(prompts.left).toContain('green_bikini_top')
    expect(prompts.left).not.toContain('bikini_bottom')
  })

  it('gives a selfie room for her arm, and a photo somebody took the waist-up shot', () => {
    expect(buildDuoPhotoPrompt(risa, ana, 'everyday', 'A selfie of me and Ana at the park').scene).toContain('cowboy_shot')
    const photo = buildDuoPhotoPrompt(risa, ana, 'everyday', 'A photo of me and Ana at the park')
    expect(photo.scene).toContain('upper_body')
    expect(photo.scene).not.toContain('space between them')
    expect(photo.scene).not.toContain('(upper_body:1.3)')
  })

  it('gives the phone to the girl who sent it alone', () => {
    const prompts = buildDuoPhotoPrompt(risa, ana, 'everyday', 'A selfie of me and Ana at the park')
    expect(prompts.left).toContain('outstretched_arm')
    expect(prompts.right).not.toContain('outstretched_arm')
  })

  it("gives the face pass each person's own subject, eyes, glasses, face and expression alone", () => {
    const half = 'masterpiece, best_quality, very_aesthetic, 1girl, mature_female, (light_blonde_hair:1.3), blue_eyes, medium_hair, pink_flower_hairclip, silver_round_glasses, medium_breasts, (yellow_cropped_zip_hoodie:1.2), standing, one_eye_closed, v, selfie, (outstretched_arm:1.3), upper_body'
    expect(faceHalfOf(half, risa)).toBe('masterpiece, best_quality, very_aesthetic, 1girl, solo, blue_eyes, silver_round_glasses, one_eye_closed')
    const old = 'masterpiece, 1girl, 1boy, light_blue_eyes, short_hair, stubble, tan, smirk, upper_body'
    expect(faceHalfOf(old, { ...ana, gender: 'male' } as typeof ana)).toBe('masterpiece, best_quality, very_aesthetic, 1boy, solo, male_focus, light_blue_eyes, stubble, tan, smirk')
    const made = 'masterpiece, 1girl, dark_skin, freckles, pink_eyeshadow, red_lipstick, green_eyes, black_hair, smile'
    expect(faceHalfOf(made, risa)).toBe('masterpiece, best_quality, very_aesthetic, 1girl, solo, dark_skin, freckles, pink_eyeshadow, red_lipstick, green_eyes, smile')
    const spaced = 'masterpiece, 1girl, light pink eyes, black eyeshadow, silver hoop earrings, silver ear_piercing, facial scar, red scarf, pink_flower_hairclip, grin'
    expect(faceHalfOf(spaced, risa)).toBe('masterpiece, best_quality, very_aesthetic, 1girl, solo, light pink eyes, black eyeshadow, silver hoop earrings, silver ear_piercing, facial scar, grin')
  })
})

it.each([
  ['full body', 'full_body', true, true],
  ['knees up', 'cowboy_shot', false, true],
  ['waist down', 'lower_body', true, true],
  ['face only', '(portrait:1.3)', false, false],
  ['', 'upper_body', false, false]
] as const)('frames both wardrobes with a %s caption', (crop, framing, shoes, bottoms) => {
  const left = character({
    firstName: 'Risa', outfit: ['white_top', 'blue_skirt', 'white_sneakers']
  })
  const right = character({
    firstName: 'Kai', gender: 'male', outfit: ['green_shirt', 'blue_jeans', 'black_trainers']
  })
  const prompt = buildDuoPhotoPrompt(left, right, 'everyday', `Risa and Kai standing together, ${crop}`)
  for (const part of [prompt.scene, prompt.left, prompt.right]) expect(part.split(', ')).toContain(framing)
  expect(prompt.scene).toContain('same height')
  expect(prompt.left.includes('white_sneakers')).toBe(shoes)
  expect(prompt.right.includes('black_trainers')).toBe(shoes)
  expect(prompt.left.includes('blue_skirt')).toBe(bottoms)
  expect(prompt.right.includes('blue_jeans')).toBe(bottoms)
})

describe('a picture of two kept apart', () => {
  it('keeps kissing and lying on each other off every pairing', () => {
    const girl = character({ charId: 'risa', firstName: 'Risa' })
    const her = character({ charId: 'ana', firstName: 'Ana' })
    const guy = character({ charId: 'kai', firstName: 'Kai', gender: 'male' })
    for (const [a, b] of [[girl, guy], [girl, her], [guy, girl]] as const) {
      const negative = buildDuoPhotoPrompt(a, b, 'everyday', 'Me and my friend at the park', 'ppm').negative.split(/,\s*/)
      expect(negative).toEqual(expect.arrayContaining(['kiss', 'lying_on_person']))
      expect(negative).not.toContain('hug')
    }
  })
})
