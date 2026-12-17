import { photoRuleText, type PhotoGender } from './photoGender'
import type { CharacterBody } from './characterBody'
import type { Framing } from './photoFraming'
import {
  ALL_FOURS_CUES,
  BENT_OVER_CUES,
  FACE_DOWN_CUES,
  SPREAD_CHEEKS_CUES,
  isBackShot,
  says,
  saysAny,
  withoutHarmlessPhrases
} from './photoWords'

/**
 * Which parts of her a photograph actually shows.
 *
 * Two questions, asked of the caption and answered before her body is written into a prompt.
 * What can the camera see from there — a picture taken from behind has no chest in it, and
 * naming one puts a second woman in the frame. And what is still covering her — a bra is not
 * nothing, so her chest is a shape rather than her nipples.
 *
 * Both answers narrow what gets said. Nothing here decides whether she is undressed at all:
 * that is the gate's, and arrives as `bare`.
 */

/**
 * The parts a photograph can frame or cover on its own. Her build and her chest are not among
 * them: they are how she is shaped, true of every picture of her, and ride in her appearance.
 */
type Region = 'bust' | 'nipples' | 'stomach' | 'hipsThighs' | 'buttocks' | 'pubic'
const REGIONS: readonly Region[] = ['bust', 'nipples', 'stomach', 'hipsThighs', 'buttocks', 'pubic']

/** What the front of her offers when the caption says nothing about which way she is turned. */
const SEEN_BY_DEFAULT: readonly Region[] = ['bust', 'nipples', 'pubic', 'hipsThighs']

/** A framing or a facing, and the parts it leaves in shot. First match wins. */
const FRAMING: readonly { cues: readonly string[]; seen: readonly Region[] }[] = [
  {
    // Shoulders up: nothing below her chest is in the picture at all.
    cues: ['waist up', 'upper body', 'bust shot', 'headshot', 'portrait', 'close-up', 'close up'],
    seen: ['bust', 'nipples']
  },
  {
    cues: [...ALL_FOURS_CUES, ...BENT_OVER_CUES, 'ass up', 'presenting', 'grabbing her ass'],
    seen: ['buttocks', 'hipsThighs', 'pubic']
  },
  {
    // On her back with her legs up: everything, from underneath.
    cues: [
      'legs up',
      'legs in the air',
      'legs raised',
      'knees to her chest',
      'ankles up',
      'spread eagle',
      'spread-eagle'
    ],
    seen: ['bust', 'nipples', 'pubic', 'hipsThighs', 'buttocks']
  },
  {
    cues: ['on her back', 'onto her back', 'lying on her back', 'lying back', 'lying down'],
    seen: ['bust', 'nipples', 'pubic', 'hipsThighs']
  },
  {
    // Waist down: her face is not even in it.
    cues: ['waist down', 'lower body', 'bottomless', 'no bottoms'],
    seen: ['pubic', 'hipsThighs', 'buttocks']
  }
]

/** Her legs apart puts her between them in shot, whatever the base framing said. */
const SPREAD_CUES = [
  'spread legs',
  'legs apart',
  'legs open',
  'thighs spread',
  'legs spread',
  'spreading her pussy',
  'spread pussy'
]

/** Which body regions remain within an explicit crop. */
const FRAMED_SEEN: Partial<Record<Framing, readonly Region[]>> = {
  face: [],
  waist: ['bust', 'nipples'],
  lower: ['pubic', 'hipsThighs', 'buttocks']
}

/**
 * The parts of her this picture contains. `framing` is the shot the pose settled on, a selfie's
 * included: a close one is all the caption's own words get to say about what is in it.
 */
function seenIn(caption: string, framing: Framing | null): Set<Region> {
  const text = photoRuleText(caption)
  const crop = framing ? FRAMED_SEEN[framing] : undefined
  const back = isBackShot(text)
  const prone = saysAny(text, FACE_DOWN_CUES)
  const spreadCheeks = saysAny(text, SPREAD_CHEEKS_CUES)
  const bentOrAllFours = saysAny(text, [...ALL_FOURS_CUES, ...BENT_OVER_CUES])
  const row = FRAMING.find((rule) => saysAny(text, rule.cues))
  const rear = back || prone
  const seen = new Set<Region>(
    rear ? ['buttocks', 'hipsThighs'] : crop ?? row?.seen ?? SEEN_BY_DEFAULT
  )

  // Bent over or on all fours can show past the backside. Face down needs the caption
  // to say she is spreading her cheeks for the same region to be visible.
  if (rear && (prone ? spreadCheeks : bentOrAllFours)) seen.add('pubic')
  if (!rear && framing !== 'face' && framing !== 'lower') seen.add('stomach')
  if (crop) {
    for (const region of seen) {
      if (region !== 'stomach' && !crop.includes(region)) seen.delete(region)
    }
  }
  if (!rear && saysAny(text, SPREAD_CUES)) seen.add('pubic')
  return seen
}

/** How much of a part is left: covered, shaped through cloth, or bare. */
type Coverage = 'hidden' | 'shape' | 'exposed'

/** Clothing words in the caption, and which parts each one puts away entirely. */
const HIDES: Readonly<Record<string, readonly Region[]>> = {
  dress: ['bust', 'nipples', 'stomach', 'hipsThighs', 'buttocks', 'pubic'],
  sundress: ['bust', 'nipples', 'stomach', 'hipsThighs', 'buttocks', 'pubic'],
  gown: ['bust', 'nipples', 'stomach', 'hipsThighs', 'buttocks', 'pubic'],
  coat: ['bust', 'nipples', 'stomach'],
  jacket: ['bust', 'nipples', 'stomach'],
  hoodie: ['bust', 'nipples', 'stomach'],
  sweater: ['bust', 'nipples', 'stomach'],
  cardigan: ['bust', 'nipples', 'stomach'],
  shirt: ['bust', 'nipples', 'stomach'],
  blouse: ['bust', 'nipples', 'stomach'],
  'tank top': ['bust', 'nipples', 'stomach'],
  'crop top': ['bust', 'nipples'],
  uniform: ['bust', 'nipples', 'stomach', 'hipsThighs', 'buttocks', 'pubic'],
  pyjamas: ['bust', 'nipples', 'stomach', 'hipsThighs', 'buttocks', 'pubic'],
  pajamas: ['bust', 'nipples', 'stomach', 'hipsThighs', 'buttocks', 'pubic'],
  jeans: ['hipsThighs', 'buttocks', 'pubic'],
  trousers: ['hipsThighs', 'buttocks', 'pubic'],
  pants: ['hipsThighs', 'buttocks', 'pubic'],
  shorts: ['buttocks', 'pubic'],
  skirt: ['buttocks', 'pubic'],
  towel: ['bust', 'nipples', 'stomach', 'pubic', 'buttocks'],
  // Dressed, without saying in what: her top half is covered, and what is under her waist is
  // left to the garments the caption does name.
  clothes: ['bust', 'nipples', 'stomach'],
  outfit: ['bust', 'nipples', 'stomach']
}

/** What a garment can be doing that leaves what it would cover in shot. */
const DISPLACED =
  '(?:pulled (?:to the side|aside|down|up|off)|bunched|hiked up|hitched up|lifted|pushed (?:up|aside|down)|moved aside|tugged (?:aside|down)|around (?:her )?(?:one )?(?:ankles?|knees?|legs?))'

/** Whether this garment is moved aside, removed, or being held rather than worn. */
function displaced(text: string, word: string): boolean {
  const noun = `${word}(?:s|es)?`
  const gap = "(?:\\s+(?!and\\b|with\\b|to\\b|while\\b)[a-z'’-]+){0,4}?\\s+"
  return new RegExp(
    `\\b${noun}\\b${gap}${DISPLACED}\\b|` +
      `\\b(?:removed|removing|took off|taken off|holding(?: up)?|dangling|dangles|swinging|twirling|no)\\b${gap}${noun}\\b|` +
      `\\b${noun}\\b${gap}(?:removed|off|dangles|dangling|hanging)\\b`
  ).test(text)
}

/** Clothing that keeps the shape and gives away the rest: what suggestive is made of. */
const SHAPES: Readonly<Record<string, readonly Region[]>> = {
  bra: ['bust', 'nipples'],
  bralette: ['bust', 'nipples'],
  'bikini top': ['bust', 'nipples'],
  bikini: ['bust', 'nipples', 'pubic', 'buttocks'],
  swimsuit: ['bust', 'nipples', 'pubic', 'buttocks'],
  'one-piece': ['bust', 'nipples', 'pubic', 'buttocks'],
  lingerie: ['bust', 'nipples', 'pubic'],
  negligee: ['bust', 'nipples'],
  corset: ['bust', 'nipples', 'stomach'],
  lace: ['bust', 'nipples'],
  panties: ['pubic', 'buttocks'],
  underwear: ['bust', 'nipples', 'pubic', 'buttocks'],
  thong: ['pubic'],
  'g-string': ['pubic'],
  boxers: ['pubic', 'buttocks'],
  briefs: ['pubic', 'buttocks'],
  trunks: ['pubic', 'buttocks'],
  leggings: ['hipsThighs', 'buttocks', 'pubic'],
  stockings: []
}

/** Words that say there is nothing left on her, whatever else the caption mentions. */
const WHOLE_BARE_CUES = [
  'naked',
  'nude',
  'no clothes',
  'undressed',
  'without clothes',
  'fully exposed',
  'wearing nothing',
  'nothing on'
]

/**
 * Words that bare her top half, whatever the caption leaves on below it. The same phrasings
 * `photoGate` reads as explicit, and for the same reason: a caption that says "bare-chested and
 * wearing only black lace panties" was drawn with her chest covered, because no garment word
 * appears in it. The two lists answer one question and must not disagree about it.
 */
const TOP_BARE_CUES = [
  'topless',
  'bare-chested',
  'bare chested',
  'bare chest',
  'bare torso',
  'bare front',
  'chest bare',
  'breasts bare',
  'exposed breasts',
  'exposed chest',
  'uncovered breasts',
  'shirtless',
  'braless',
  'no bra',
  'without a bra',
  'nothing covering'
]

/** Words that bare her bottom half, whatever is still on above it. */
const BOTTOM_BARE_CUES = [
  'no underwear',
  'without underwear',
  'no boxers',
  'without boxers',
  'no briefs',
  'without briefs',
  'bottomless',
  'no bottoms',
  'no panties',
  'without panties',
  'pantiless'
]

/**
 * "Nothing on below", "naked from the waist down": her bottom half, said in the words for all of
 * her. Her top stays on.
 */
const NOTHING_BELOW =
  /\b(?:nothing\s+(?:on\s+)?(?:below|underneath|under\s+it|down\s+there|on\s+the\s+bottom|from\s+the\s+waist\s+down)|(?:naked|nude|bare)\s+(?:from\s+the\s+waist\s+down|below\s+the\s+waist))\b/

/** What each half is. */
const TOP_HALF: readonly Region[] = ['bust', 'nipples']
const BOTTOM_HALF: readonly Region[] = ['hipsThighs', 'buttocks', 'pubic']

/** The caption with "nothing on below" taken out, so it is not read as nothing on at all. */
function withoutNothingBelow(text: string): string {
  return text.replace(new RegExp(NOTHING_BELOW.source, 'g'), '')
}

/**
 * What is covering each part. `bare` is the gate's verdict, and overrules the caption: a
 * picture allowed to be undressed and described as undressed has nothing on it to detect.
 */
function coverageIn(caption: string, bare: boolean): Record<Region, Coverage> {
  const text = withoutHarmlessPhrases(photoRuleText(caption))

  const coverage = Object.fromEntries(REGIONS.map((field) => [field, 'exposed'])) as Record<
    Region,
    Coverage
  >
  if (bare && saysAny(withoutNothingBelow(text), WHOLE_BARE_CUES)) return coverage

  for (const [word, fields] of Object.entries(SHAPES)) {
    if (!says(text, word) || displaced(text, word)) continue
    for (const field of fields) coverage[field] = 'shape'
  }
  // Second, so a shirt over a bra still hides what the bra only shaped.
  for (const [word, fields] of Object.entries(HIDES)) {
    if (!says(text, word) || displaced(text, word)) continue
    for (const field of fields) coverage[field] = 'hidden'
  }
  // Last, so a half the caption bares stays bare whatever it names: "topless, her shirt on the
  // floor". The other half keeps what is on it — "topless in her skirt" covers nothing below.
  if (bare && saysAny(text, TOP_BARE_CUES)) {
    for (const field of TOP_HALF) coverage[field] = 'exposed'
  }
  if (bare && (saysAny(text, BOTTOM_BARE_CUES) || NOTHING_BELOW.test(text))) {
    for (const field of BOTTOM_HALF) coverage[field] = 'exposed'
  }
  return coverage
}

/** The half a partially undressed caption bares, and whether anything still covers her below. */
export interface PartialPhotoExposure {
  readonly upper: boolean
  readonly lower: boolean
  readonly bottomless: boolean
}

/** Reveal tags settle the bare half; an unrecognised reveal retains the usual coverage. */
const TOP_GARMENT_WORDS = ['neckline', 'shirt', 'top', 'sweater', 'blouse', 'hoodie', 'dress']
const BOTTOM_GARMENT_WORDS = [
  'shorts',
  'skirt',
  'pants',
  'jeans',
  'panties',
  'leggings',
  'trousers'
]

/**
 * Whether what she pulls is her top: the garment nearest the pull in its own clause, on either
 * side of the verb ("pulling down her neckline", "her neckline pulled down"). Jeans she is wearing
 * in the same clause leave a pulled neckline a pulled neckline; "pulling up her shorts" beside "in
 * just her bandeau top" still pulls the shorts.
 */
function pullsHerTop(text: string): boolean {
  return text.split(/[,.;]/).some((clause) => {
    const words = clause.split(/\s+/).filter(Boolean)
    const garments = words.flatMap((word, at) =>
      saysAny(word, TOP_GARMENT_WORDS)
        ? [{ at, top: true }]
        : saysAny(word, BOTTOM_GARMENT_WORDS)
          ? [{ at, top: false }]
          : []
    )
    return words.some((word, at) => {
      if (!/^(?:pull|tug)/.test(word)) return false
      const nearest = garments.reduce<{ at: number; top: boolean } | undefined>(
        (best, one) => (!best || Math.abs(one.at - at) < Math.abs(best.at - at) ? one : best),
        undefined
      )
      return nearest?.top === true
    })
  })
}

export function partialExposureIn(
  caption: string,
  reveals: readonly string[],
  outfit: readonly string[] = []
): PartialPhotoExposure | undefined {
  if (describesNothingOn(caption)) return undefined
  const text = withoutHarmlessPhrases(photoRuleText(caption))
  const upper =
    reveals.some((tag) => ['breasts_out', 'shirt_lift', 'bra_lift', 'bra_pull'].includes(tag)) ||
    (reveals.includes('clothes_pull') && pullsHerTop(text)) ||
    saysAny(text, TOP_BARE_CUES)
  const lower =
    reveals.some((tag) =>
      [
        'skirt_lift',
        'panties_aside',
        'panty_pull',
        'pants_pull',
        'penis',
        'no_panties',
        'panties_around_one_leg',
        'pussy',
        'bottomless'
      ].includes(tag)
    ) ||
    saysAny(text, BOTTOM_BARE_CUES) ||
    NOTHING_BELOW.test(text)
  if (!upper && !lower) return undefined
  const worn = `${text} ${outfit.join(' ').replace(/_/g, ' ')}`
  const lowerCover = [...Object.entries(HIDES), ...Object.entries(SHAPES)].some(
    ([word, regions]) => regions.includes('pubic') && says(worn, word) && !displaced(text, word)
  )
  const removedBelow = reveals.some((tag) =>
    ['no_panties', 'panty_pull', 'pants_pull', 'panties_around_one_leg'].includes(tag)
  )
  const bottomless =
    lower &&
    (saysAny(text, ['bottomless', 'no bottoms']) ||
      NOTHING_BELOW.test(text) ||
      (removedBelow && !lowerCover))
  return { upper, lower, bottomless }
}

/**
 * How a part reads through what is still on her. Only the parts with a plain tag for it: the
 * `*_visible_through_clothes` tags and `cameltoe` asked the checkpoint to draw a part and to hide
 * it at once, and it did neither well — a covered part says nothing rather than something
 * confusing.
 */
const THROUGH_CLOTH: Partial<Record<Region, string>> = {
  bust: 'cleavage',
  hipsThighs: 'wide_hips'
}

/**
 * The region her body names on its own, where it names one: her hips and her backside are a
 * shape a picture shows dressed or not, and the hair between her legs only undressed.
 */
function ownTag(body: CharacterBody, region: Region, bare: boolean): string | undefined {
  if (region === 'hipsThighs') return body.hipsThighs
  if (region === 'buttocks') return body.buttocks
  if (region === 'pubic') return bare ? body.pubicHair : undefined
  return undefined
}

/**
 * Her body as this one picture may describe it: only the parts in shot, and only as far as
 * what she is wearing allows. A picture with nothing of her in it answers an empty list,
 * which is a photograph of her face and her room — still a photograph.
 *
 * `body` is absent while the body switch is off, and then nothing of hers is named: only the
 * nude sprite's words for what is bare, and what cloth does to a shape.
 */
export function bodyTagsFor(
  body: CharacterBody | undefined,
  caption: string,
  bare: boolean,
  framing: Framing | null = null,
  partial?: PartialPhotoExposure,
  gender: PhotoGender = 'female',
  solo = true
): string[] {
  const seen = seenIn(caption, framing)
  const maleBack = gender === 'male' && isBackShot(photoRuleText(caption))
  // A wider two-person crop shows more of the outfits without adding intimate detail.
  if (maleBack || (!solo && !seenIn(caption, 'waist').has('pubic'))) seen.delete('pubic')
  if (gender === 'male') seen.delete('hipsThighs')
  const coverage = coverageIn(caption, bare)
  if (bare && partial) {
    for (const region of TOP_HALF) coverage[region] = partial.upper ? 'exposed' : 'hidden'
    coverage.pubic = partial.lower ? 'exposed' : 'hidden'
    if (!partial.upper) coverage.stomach = 'hidden'
  }

  const tags: string[] = []
  for (const region of REGIONS) {
    if (!seen.has(region)) continue
    const state = coverage[region]
    if (state === 'hidden') continue

    // The same words her nude sprite is drawn with, for the parts of her this picture shows.
    const nude = gender === 'male' && region === 'pubic' ? 'penis' : BARE_TAGS[region]
    if (state === 'exposed' && bare && nude) {
      tags.push(nude)
      if (nude === 'penis' && solo && body?.penis) tags.push(body.penis)
    }

    const own = body ? ownTag(body, region, bare && state === 'exposed') : undefined
    if (own) {
      tags.push(own)
      continue
    }
    // Her own hips say what cloth over them shows, where she has them: the generic shape is
    // only for a picture that knows nothing of her.
    if (state === 'shape') {
      const through =
        gender === 'male' && region === 'bust'
          ? undefined
          : region === 'hipsThighs' && body
            ? undefined
            : THROUGH_CLOTH[region]
      if (through) tags.push(through)
    }
  }
  return tags
}

/**
 * What a bare part is called, in the vocabulary the game's nude sprite and solo CG already use,
 * so a photograph of her undressed matches the rest of her art. Between her legs is `pussy`, and
 * her hair there is her body's own, where she has any.
 */
const BARE_TAGS: Partial<Record<Region, string>> = {
  nipples: 'nipples',
  stomach: 'navel',
  pubic: 'pussy'
}

/** Whether the caption has nothing left on her at all, rather than something moved aside. */
export function describesNothingOn(caption: string): boolean {
  return saysAny(withoutNothingBelow(withoutHarmlessPhrases(photoRuleText(caption))), [
    'naked',
    'nude',
    'no clothes',
    'undressed',
    'without clothes',
    'wearing nothing',
    'nothing on'
  ])
}
