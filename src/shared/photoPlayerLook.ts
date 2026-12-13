import type { Character } from '@vx/modkit/shared'
import type { PhotoGender } from './photoGender'
import type { PhotoSidecar } from './photoTypes'

export const PLAYER_LOOK_FIELDS = ['head', 'headAccessories', 'body', 'upperBody'] as const
export const SCENE_LOOK_FIELDS = ['lowerBody', 'nudeBody'] as const
const ALL_LOOK_FIELDS = [...PLAYER_LOOK_FIELDS, ...SCENE_LOOK_FIELDS] as const
export type PlayerLookField = (typeof ALL_LOOK_FIELDS)[number]
export const PLAYER_LOOK_LIMIT = 320
export const PLAYER_PORTRAIT_FILES = ['look.json', 'portrait.webp', 'portrait.png', 'portrait.json'] as const
export type PlayerPortraitFile = (typeof PLAYER_PORTRAIT_FILES)[number]

export interface PlayerLook extends Record<(typeof PLAYER_LOOK_FIELDS)[number], string> {
  schemaVersion: 1
  lowerBody?: string
  nudeBody?: string
  locks: Partial<Record<PlayerLookField, boolean>>
  lora?: Character['lora']
  drawAs?: PhotoGender
}

export interface PlayerPortraitSidecar extends PhotoSidecar {
  look: PlayerLook
}

export interface PlayerPortrait {
  bytes: Uint8Array
  mime: 'image/png' | 'image/webp'
  info: PlayerPortraitSidecar | null
}

export interface PlayerPortraitDraw {
  look: PlayerLook
  gender: PhotoGender
  name: string
  sameSeed: boolean
  skipLora?: boolean
  /** The prompts edited in the portrait's info panel, used in place of the look's own. */
  prompts?: { positive: string; negative: string }
}

const SAFE_TAG_TEXT = /^[\p{L}\p{M}\p{N} _,.:()\\'’-]*$/u
const UNCLOTHED = /\b(?:nude|nudity|naked|topless|bottomless|shirtless|undressed|undressing|unclothed|nudist|nsfw|explicit|uncensored|nipples?|areolae?|pussy|penis|genitals?|underboob|sideboob|bare (?:chest|breasts)|breasts out|no (?:shirt|top|clothes|bra)|without (?:any |a )?(?:clothes|clothing|shirt|top)|stripping|transparent (?:clothes|clothing|shirt|top)|see[ -]through|lingerie)\b/i

/** The first word that would undress the portrait, as written in the field. */
export function unclothedWordIn(text: string): string | null {
  return UNCLOTHED.exec(text.replace(/_/g, ' '))?.[0] ?? null
}

export const PLAYER_PROMPT_LIMIT = 8000

/** Edited prompts a portrait can be drawn from, or null when they would undress it. */
export function parsePlayerPrompts(value: unknown): { positive: string; negative: string } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { positive, negative } = value as Record<string, unknown>
  if (typeof positive !== 'string' || typeof negative !== 'string' || !positive.trim() ||
      positive.length > PLAYER_PROMPT_LIMIT || negative.length > PLAYER_PROMPT_LIMIT ||
      unclothedWordIn(positive)) return null
  return { positive, negative }
}

/** Why a field cannot be saved, for the player; null when it can. */
export function playerLookFieldProblem(text: string, field?: PlayerLookField): string | null {
  if (text.length > PLAYER_LOOK_LIMIT) return `Keep each field under ${PLAYER_LOOK_LIMIT} characters.`
  if (!SAFE_TAG_TEXT.test(text)) return 'Use letters, numbers, commas and the usual tag marks only.'
  const word = field === 'nudeBody' ? null : unclothedWordIn(text)
  return word ? `Your portrait is always clothed, so “${word}” can’t be used.` : null
}

/** A blank look still draws in a plain top. */
/** A look with nothing in its portrait fields draws nobody in particular. */
export function playerLookFilled(look: PlayerLook): boolean {
  return PLAYER_LOOK_FIELDS.some(field => look[field].trim())
}

export function emptyPlayerLook(): PlayerLook {
  return { schemaVersion: 1, head: '', headAccessories: '', body: '', upperBody: '', locks: {} }
}

/** Reads the current fields and leaves newer fields for their own readers. */
export function parsePlayerLook(value: unknown): PlayerLook | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  if (raw.schemaVersion !== 1 || !raw.locks || typeof raw.locks !== 'object' || Array.isArray(raw.locks)) return null
  const locks = raw.locks as Record<string, unknown>
  const look = emptyPlayerLook()
  for (const field of ALL_LOOK_FIELDS) {
    const text = raw[field]
    const lock = locks[field]
    if (lock !== undefined && typeof lock !== 'boolean') return null
    if (text !== undefined || field !== 'lowerBody' && field !== 'nudeBody') {
      if (typeof text !== 'string' || playerLookFieldProblem(text, field)) return null
      look[field] = text
    }
    if (typeof lock === 'boolean') look.locks[field] = lock
  }
  if (raw.drawAs !== undefined) {
    if (raw.drawAs !== 'female' && raw.drawAs !== 'male') return null
    look.drawAs = raw.drawAs
  }
  if (raw.lora !== undefined) {
    if (!raw.lora || typeof raw.lora !== 'object' || Array.isArray(raw.lora)) return null
    const { name, weight } = raw.lora as Record<string, unknown>
    if (typeof name !== 'string' || name.length > 512 || !name.trim() ||
        /[\x00-\x1f\x7f]/.test(name) || (weight !== undefined &&
        (typeof weight !== 'number' || !Number.isFinite(weight) || weight < -10 || weight > 10))) return null
    look.lora = { name, ...(typeof weight === 'number' ? { weight } : {}) }
  }
  return look
}

/** Builds the subject accepted by the ordinary photo prompt builders. */
export function playerPerson(look: PlayerLook, gender: PhotoGender, name: string): Character {
  const tags = (text: string): string[] => text.split(',').map(tag => tag.trim()).filter(Boolean)
  const outfit = tags(look.upperBody)
  if (!outfit.some(tag => /shirt|blouse|sweater|hoodie|cardigan|jacket|vest|coat|uniform|top|dress/i.test(tag))) {
    outfit.unshift('crew_neck_shirt')
  }
  return {
    schemaVersion: 3, charId: 'player', firstName: name, lastName: '',
    ...(gender === 'male' ? { gender } : {}),
    personality: '', behavior: { withStrangers: '', withFriends: '', withCrush: '', withLover: '', withEnemy: '' },
    backstory: '', datingHistory: '', datingPreference: '', kinks: '', isVirgin: false,
    likes: [], dislikes: [], giftPreferences: { liked: [], disliked: [] }, traits: [],
    preferredStat: 'heart', height: 1, generationSeed: 0, seedFollowsMain: {}, setSeeds: {},
    baseAppearance: tags([look.head, look.headAccessories, look.body].join(',')),
    pose: '', outfit, peOutfit: [], swimOutfit: [],
    expressionTags: { neutral: [], happy: [], sad: [], angry: [], surprised: [], embarrassed: [], aroused: [] },
    negativeTags: ['nude', 'completely_nude', 'naked', 'topless', 'bottomless', 'bare_chest',
      'nipples', 'areolae', 'pussy', 'penis', 'genitals', 'breasts_out', 'undressing', 'see-through'],
    ...(look.lora ? { lora: look.lora } : {}),
    roomPrompt: ''
  }
}

// The game's character-creation vocabularies, kept here so Photo builds from the kit alone.
const HAIR_COLORS = ['aqua', 'black', 'blonde', 'blue', 'brown', 'green', 'grey', 'orange', 'pink', 'purple', 'red', 'white']
const EYE_COLORS = ['aqua', 'black', 'blue', 'brown', 'green', 'grey', 'orange', 'pink', 'purple', 'red', 'yellow']
const SHADES = ['light', 'dark']
const HAIR_LENGTHS = ['very_short', 'short', 'medium', 'long']
const HAIR_TEXTURES = ['straight', 'wavy', 'curly', 'messy']
const MALE_HAIR_TEXTURES = [...HAIR_TEXTURES, 'spiked']
const HAIR_STYLES = ['bob_cut', 'bowl_cut', 'hime_cut', 'pixie_cut', 'wolf_cut', 'inverted_bob', 'high_ponytail',
  'low_ponytail', 'side_ponytail', 'twintails', 'low_twintails', 'single_braid', 'twin_braids', 'double_bun',
  'single_hair_bun', 'one_side_up', 'two_side_up', 'drill_hair']
const MALE_HAIR_STYLES = ['undercut', 'parted_hair', 'bowl_cut', 'pixie_cut', 'buzz_cut', 'crew_cut',
  'hair_slicked_back', 'ponytail', 'wolf_cut', 'mullet']
const HAIR_BANGS = ['blunt_bangs', 'swept_bangs', 'parted_bangs', 'crossed_bangs', 'hair_between_eyes',
  'hair_over_one_eye', 'sidelocks']
const FACIAL_HAIR = ['stubble', 'beard', 'goatee', 'mustache']
const UNISEX_HEAD_ACCESSORIES = ['glasses', 'round_eyewear', 'semi-rimless_eyewear', 'sunglasses', 'eyewear_on_head',
  'earrings', 'stud_earrings', 'ear_piercing', 'nose_piercing', 'lip_piercing', 'eyebrow_piercing', 'headphones',
  'headphones_around_neck', 'headband', 'baseball_cap', 'backwards_hat', 'beanie', 'bucket_hat', 'beret', 'fedora']
const HEAD_ACCESSORIES = [...UNISEX_HEAD_ACCESSORIES, 'hoop_earrings', 'hairband', 'hair_ribbon', 'hair_bow', 'hairclip',
  'hair_flower', 'hair_ornament', 'hair_scrunchie', 'hair_stick', 'sun_hat', 'cat_ear_headphones']
const MALE_HEAD_ACCESSORIES = [...UNISEX_HEAD_ACCESSORIES, 'cabbie_hat', 'flat_cap', 'sweatband']
const SKIN_TAGS = ['tan', 'dark-skinned_female', 'freckles']
const MALE_SKIN_TAGS = ['tan', 'dark-skinned_male', 'freckles']
const BUILDS = ['petite', 'curvy', 'toned', 'muscular_female', 'tall_female']
const MALE_BUILDS = ['toned', 'muscular_male', 'tall_male', 'bishounen']
const BREASTS = ['flat_chest', 'small_breasts', 'medium_breasts', 'large_breasts']
const MALE_CHESTS = ['flat_chest', 'pectorals']
const HIPS_THIGHS = ['wide_hips', 'thick_thighs', 'narrow_waist', 'long_legs', 'thigh_gap']
const CLOTHING_COLORS = ['white', 'black', 'grey', 'red', 'blue', 'navy_blue', 'light_blue', 'green', 'yellow',
  'orange', 'purple', 'pink', 'brown', 'beige']
const NEUTRAL_COLORS = ['white', 'black', 'grey', 'navy_blue', 'brown', 'beige']
const TOPS = {
  male: ['shirt', 't-shirt', 'hoodie', 'sweater', 'polo_shirt', 'collared_shirt', 'dress_shirt', 'tank_top',
    'turtleneck', 'sweatshirt', 'flannel_shirt'],
  female: ['shirt', 't-shirt', 'hoodie', 'sweater', 'blouse', 'crop_top', 'camisole', 'tank_top', 'turtleneck',
    'off-shoulder_sweater', 'sweatshirt', 'dress', 'sundress']
} as const
const LAYERS = {
  male: ['jacket', 'open_jacket', 'cardigan', 'denim_jacket', 'leather_jacket', 'bomber_jacket', 'blazer', 'vest'],
  female: ['jacket', 'open_jacket', 'cardigan', 'denim_jacket', 'leather_jacket', 'bomber_jacket', 'blazer',
    'sweater_vest']
} as const
const BOTTOMS = {
  male: ['pants', 'jeans', 'shorts', 'cargo_pants', 'track_pants', 'chinos'],
  female: ['pants', 'jeans', 'shorts', 'skirt', 'pleated_skirt', 'miniskirt', 'long_skirt', 'pencil_skirt',
    'denim_skirt', 'leggings', 'wide_leg_pants']
} as const
const SHOES = {
  male: ['sneakers', 'boots', 'loafers', 'sandals', 'high-top_sneakers'],
  female: ['sneakers', 'boots', 'ankle_boots', 'loafers', 'sandals', 'mary_janes', 'high_heels', 'flats']
} as const
const PUBIC_HAIR = {
  male: ['male_pubic_hair', 'sparse_pubic_hair', 'excessive_pubic_hair'],
  female: ['female_pubic_hair', 'sparse_pubic_hair', 'excessive_pubic_hair']
} as const
const PENIS_SIZES = ['small_penis', 'large_penis', 'huge_penis']

/** Rolls one field from the game's own character vocabularies. */
export function rollPlayerLookField(field: PlayerLookField, gender: PhotoGender, rand = Math.random): string {
  const male = gender === 'male'
  const pick = (items: readonly string[]): string => items[Math.floor(rand() * items.length)]
  const maybe = (items: readonly string[], odds: number): string => rand() < odds ? pick(items) : ''
  switch (field) {
    case 'head': {
      const hair = pick(HAIR_COLORS)
      const shade = ['black', 'white', 'blonde', 'grey'].includes(hair) ? '' : maybe(SHADES, 0.25)
      return [
      `${shade ? `${shade}_` : ''}${hair}_hair`, `${pick(HAIR_LENGTHS)}_hair`,
      `${pick(male ? MALE_HAIR_TEXTURES : HAIR_TEXTURES)}_hair`, maybe(male ? MALE_HAIR_STYLES : HAIR_STYLES, 0.5),
      maybe(HAIR_BANGS, 0.5), `${pick(EYE_COLORS)}_eyes`, male ? maybe(FACIAL_HAIR, 0.3) : ''
      ].filter(Boolean).join(', ')
    }
    case 'headAccessories': return maybe(male ? MALE_HEAD_ACCESSORIES : HEAD_ACCESSORIES, 0.5)
    case 'body': return (male
      ? [maybe(MALE_SKIN_TAGS, 0.4), maybe(MALE_BUILDS, 0.6), maybe(MALE_CHESTS, 0.3)]
      : [maybe(SKIN_TAGS, 0.4), maybe(BUILDS, 0.5), pick(BREASTS), maybe(HIPS_THIGHS, 0.4)]
    ).filter(Boolean).join(', ')
    case 'upperBody': {
      const top = pick(TOPS[gender])
      const layer = top.endsWith('dress') ? '' : maybe(LAYERS[gender], 0.4)
      return [`${pick(CLOTHING_COLORS)}_${top}`, layer && `${pick(NEUTRAL_COLORS)}_${layer}`].filter(Boolean).join(', ')
    }
    case 'lowerBody': {
      const bottom = pick(BOTTOMS[gender])
      const color = pick(rand() < 0.7 ? NEUTRAL_COLORS : CLOTHING_COLORS)
      return [bottom === 'jeans' ? 'jeans' : `${color}_${bottom}`, `${pick(NEUTRAL_COLORS)}_${pick(SHOES[gender])}`].join(', ')
    }
    case 'nudeBody': return [male ? maybe(PENIS_SIZES, 0.5) : '', pick(PUBIC_HAIR[gender])].filter(Boolean).join(', ')
  }
}
/** Rolls the unlocked fields in place on a new look. */
export function rerollPlayerLook(
  look: PlayerLook, gender: PhotoGender, rand = Math.random,
  fields: readonly PlayerLookField[] = PLAYER_LOOK_FIELDS
): PlayerLook {
  const next = { ...look }
  for (const field of fields) {
    if (!look.locks[field]) next[field] = rollPlayerLookField(field, gender, rand)
  }
  return next
}
