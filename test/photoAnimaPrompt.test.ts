import { expect, it } from 'vitest'
import { character } from './fixtures'
import { buildAnimaPhotoPrompt, photoPersonLabels } from '../src/shared/photoPrompt'

it('keeps the sentence, makes look tags plain, and retains the negative guards', () => {
  const person = character({
    baseAppearance: ['1girl', '(red_hair:1.3)', 'blue_eyes', '(SemiRrealism:0.8)'],
    negativeTags: ['aged_down']
  })
  const scene = 'A standing waist-up selfie on the porch'
  const { positive, negative } = buildAnimaPhotoPrompt([person], 'everyday', scene)
  expect(positive).toContain('1girl, solo')
  expect(positive).toContain('red hair, blue eyes')
  expect(positive).toContain(scene)
  expect(positive).toContain('upper body')
  expect(positive).not.toMatch(/red_hair|blue_eyes|:1\.3|SemiRrealism/i)
  expect(negative.split(', ')).toEqual(expect.arrayContaining(
    ['child', 'loli', 'aged down', 'nude', 'nipples', 'phone', 'camera']
  ))
})

it('puts each person of a group where the scene names them, and the rest after it', () => {
  const her = character({ baseAppearance: ['1girl', '(red_hair:1.3)', 'tan'] })
  const him = character({ gender: 'male', baseAppearance: ['1boy', 'black_hair'] })
  const named = buildAnimaPhotoPrompt([her, him], 'everyday',
    'At the station. The girl with red hair waves, while the boy with black hair laughs.').positive
  expect(named).toContain('1girl, 1boy')
  expect(named).toContain('A girl with red hair, tan skin, wearing coat, waves, while a boy with black hair, fair skin, wearing coat, laughs.')
  const unnamed = buildAnimaPhotoPrompt([her, him], 'everyday', 'They smile at the station.').positive
  expect(unnamed).toContain('They smile at the station. A girl with red hair, tan skin, wearing coat. A boy with black hair, fair skin, wearing coat.')
  expect(buildAnimaPhotoPrompt([her, her, him], 'everyday', 'They smile.').positive).toContain('2girls, 1boy')
  // A girl whose label is bare does not take the start of another girl's.
  const plain = character({ baseAppearance: ['1girl'] })
  const dark = character({ baseAppearance: ['1girl', 'black_hair'] })
  expect(buildAnimaPhotoPrompt([plain, dark], 'everyday', 'The girl with black hair waves at the girl.').positive)
    .toContain('A girl with black hair, fair skin, wearing coat, waves at a girl with fair skin, wearing coat')
})

it('tells apart people who share a hair colour, by shade, then length, then count', () => {
  const girl = (hair: string[]) => character({ baseAppearance: ['1girl', ...hair] })
  expect(photoPersonLabels([girl(['light_brown_hair', 'long_hair']), girl(['dark_brown_hair']), girl(['black_hair'])]))
    .toEqual(['girl with light brown hair', 'girl with dark brown hair', 'girl with black hair'])
  expect(photoPersonLabels([girl(['pink_hair', 'long_hair']), girl(['pink_hair', 'short_hair'])]))
    .toEqual(['girl with long pink hair', 'girl with short pink hair'])
  expect(photoPersonLabels([girl(['pink_hair']), girl(['pink_hair'])]))
    .toEqual(['first girl with pink hair', 'second girl with pink hair'])
})
