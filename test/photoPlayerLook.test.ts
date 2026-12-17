import { expect, it } from 'vitest'
import { emptyPlayerLook, parsePlayerLook, playerPerson, rerollPlayerLook } from '../src/shared/photoPlayerLook'
import { genderOf } from '../src/shared/photoGender'

it('keeps locked fields and validates only the current look schema', () => {
  const look = { ...emptyPlayerLook(), head: 'red_hair', locks: { head: true }, drawAs: 'male' as const }
  const rolled = rerollPlayerLook(look, 'male', () => 0.75)
  expect(rolled.head).toBe(look.head)
  expect(rolled.upperBody).not.toBe('')
  expect(parsePlayerLook({ ...rolled, futureField: ['unused field'] })).toEqual(rolled)
  expect(parsePlayerLook({ ...rolled, lowerBody: ['invalid tags'] })).toBeNull()
  expect(parsePlayerLook({ ...rolled, upperBody: 'topless' })).toBeNull()
  expect(parsePlayerLook({ ...rolled, locks: { head: 'yes' } })).toBeNull()
})

it('gives the two engines a clothed subject with the intended gender and look separation', () => {
  const look = {
    ...emptyPlayerLook(), head: 'red_hair, brown_eyes', headAccessories: 'glasses', body: 'tan',
    upperBody: 'white_shirt, jacket', lora: { name: 'portrait.safetensors', weight: 0.8 }
  }
  const man = playerPerson(look, 'male', 'Morgan')
  const woman = playerPerson(look, 'female', 'Morgan')
  expect([genderOf(man), genderOf(woman)]).toEqual(['male', 'female'])
  expect(man.baseAppearance).toEqual(['red_hair', 'brown_eyes', 'glasses', 'tan'])
  expect(man.outfit).toEqual(['white_shirt', 'jacket'])
  expect(man.lora).toEqual(look.lora)
  expect(playerPerson(emptyPlayerLook(), 'female', 'Morgan').outfit).toHaveLength(1)
})
