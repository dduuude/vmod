import { POSITION_ORDER, SCENE_READER_KEY, type SceneFrame, type ScenePhotoMoment, type ScenePhotoShot, type ScenePosition } from './photoScene'
import {
  pronounsOf,
  genderOf,
  genderedTags,
  photoRuleText,
  photoSubject
} from './photoGender'
import { maleTopBare, type PhotoTier } from './photoGate'
import {
  DORM_IDS,
  dormLabel,
  LOCATIONS,
  NARRATIVE_LOCATIONS,
  type Character
} from '@vx/modkit/shared'
import { bodyAppearance, bodyNegative, bodyOf, isChestSizeTag } from './characterBody'
import {
  bodyTagsFor,
  describesNothingOn,
  partialExposureIn,
  type PartialPhotoExposure
} from './photoBody'
import { FRAMING_TAGS, framingInTags, framingOf, framingTags, type Framing } from './photoFraming'
import {
  LOW_POSITIONS,
  PHOTO_CLAUSE_END,
  FREE_HAND_TAGS,
  photoPose,
  withoutCameraHold,
  isMirrorSelfie,
  withoutHeldObject,
  withoutMirrorWords,
  withoutSelfieWord
} from './photoPose'
// Carries Photo's message and post augmentations into whatever imports this module. The
// project's `include` would reach it for the app, but `tsconfig.test.json` lists only the tests
// and pulls in what they import — so the feature brings its own types rather than relying on a
// tsconfig line, which would be one more thing to re-add on a sync.
import type { PhotoCouple, PhotoOrientation } from './photoTypes'
import {
  photoWardrobe,
  photoWardrobeNames,
  photoWardrobeFromGarment,
  feetInShot,
  filterPhotoWardrobe,
  isFootwearOrSocks
} from './photoWardrobe'
import { LOOKING_BACK_CUES, isBackShot, isRearView, says, saysAny } from './photoWords'

/**
 * The prompt one phone photo is drawn from. Built like the CG prompt — her appearance tags
 * carry who she is, since nothing else does — with the picture she described in the middle.
 *
 * What separates a photo from a sprite is everything around her: a sprite is a cut-out on
 * white that the stage composites, a photo is a whole picture with a room in it. So the
 * background tags a sprite forbids are exactly the ones a photo needs.
 */

/**
 * What every phone photo is, before anything about her.
 *
 * `depth_of_field` alone: this is a booru vocabulary, and a tag it has never been trained on is
 * not a style hint — it is a noun. `casual_photo` and `phone_camera` drew a camera and a phone
 * into the picture rather than making the picture look like one.
 */
/**
 * What every picture asks for before anything else. Kept here rather than read off
 * `imagePrompt`, whose own quality run is private to it and carries whatever style trigger the
 * sprite checkpoint wants: a photo is a different picture on a different graph, and a feature
 * that borrows the sprites' prefix breaks the day someone retunes it.
 */
const PHOTO_QUALITY = 'masterpiece, best_quality, very_aesthetic'

function photoBase(character: Character): string {
  return [...photoSubject(character), 'solo', 'depth_of_field'].join(', ')
}

/** Count bans follow the actual cast; SFW anatomy guards are added separately. */
function peopleNegative(people: readonly Character[], bare: boolean): string {
  const boys = people.filter((person) => genderOf(person) === 'male').length
  const girls = people.length - boys
  const tags =
    people.length === 1
      ? boys
        ? ['1girl', 'breasts', 'multiple_boys', 'multiple_girls', '2boys', '2girls']
        : ['1boy', 'multiple_boys', 'multiple_girls', '2girls']
      : boys === 0
        ? ['1boy', 'multiple_boys']
        : girls === 0
          ? ['1girl', 'breasts', 'multiple_girls', '3boys']
          : ['2girls', '2boys', 'multiple_girls', 'multiple_boys', '3girls', '3boys']
  return [...tags, 'hetero', ...(!bare || boys === 0 ? ['penis'] : []), 'sex'].join(', ')
}

/** What no phone photo may be. A sprite's white cut-out background is the enemy here. */
const PHOTO_NEGATIVE =
  'worst_quality, bad_quality, lowres, simple_background, white_background, transparent_background, ' +
  'multiple_views, reference_sheet, english_text, speech_bubble, artist_name, watermark, signature, ' +
  // Count bans are filled from the actual cast.
  '__PEOPLE__, ' +
  // `photo_(medium)` holds the illustration against photographic realism the checkpoint drifts
  // toward; the rest are what it adds to a body unasked.
  'gold, photo_(medium), cum, ' +
  // Her fingers, cleaner on a phone and a glass in a same-seed check of a mirror selfie.
  'bad_hands, extra_digits, fewer_digits'

/**
 * What an uncovered picture has to say.
 *
 * Danbooru is full of censored explicit art — `censored` is on nearly as many posts as `nude`
 * itself, and mosaics and bars on hundreds of thousands more — so a checkpoint trained on it
 * has learned to draw the censoring alongside the thing being censored. `uncensored` alone keeps
 * it out: refusing the censoring as well (`censored`, `mosaic_censoring`, `bar_censor`,
 * `convenient_censoring`) smudged something between her legs on four seeds of twelve, and
 * without them none of twelve was censored.
 */
const BARE_POSITIVE = 'uncensored'

/**
 * What a picture with her dressed keeps out: the checkpoint can undress a pose it was not asked
 * to (a sweater slipping, a skirt riding up), and a feed photo is seen by the whole campus. A
 * same-seed check showed these change nothing in a picture that was not slipping. The wider set
 * (cleavage, bra straps, underwear) toned down what the caption had asked for, so it is not here.
 * Nor is `pantyshot`: sitting in a short skirt, it smeared something between her legs on two
 * seeds of sixteen and on none without it, and showed no more of her underwear for being gone.
 * Each is dropped where the caption names it.
 */
const DRESSED_NEGATIVE: readonly (readonly [string, RegExp])[] = [
  ['nude', /\b(?:nude|naked)\b/],
  ['nipples', /\bnipples?\b/],
  ['areolae', /\bareola/],
  ['pussy', /\bpussy\b/]
]

/**
 * What shows her chest: in the caption, or in the outfit and body tags the prompt already holds
 * (her coverage writes `cleavage` for a top that shows it).
 */
const SHOWS_CLEAVAGE = new RegExp(
  '\\b(?:cleavage|unbuttoned|open[- ]shirt|low[- ]cut|plunging|off[- ]shoulder|strapless|' +
    'tube top|bikini|swimsuit|bra|lingerie|towel|deep v)\\b'
)

/**
 * In an everyday photo the sweater fell open onto her chest on some seeds, and the set above
 * did not stop it. `cleavage` with `downblouse` (her top hanging open toward the camera) closed
 * three seeds of four and narrowed the fourth; weighting either made it worse, a bra showing.
 * Only where nothing she wears shows it. A suggestive photo keeps it allowed: there it is often
 * what was asked for.
 */
function dressedNegative(text: string, everyday: boolean, strict = false): string[] {
  const kept = DRESSED_NEGATIVE.filter(([, said]) => strict || !said.test(text)).map(([tag]) => tag)
  return everyday && !SHOWS_CLEAVAGE.test(text) ? [...kept, 'cleavage', 'downblouse'] : kept
}

/** Words in her description that say she is already dressed for the picture. */
const CLOTHING_WORDS = [
  'wearing',
  'dressed',
  'outfit',
  'clothes',
  // Everything the coverage tables in `photoBody` know as clothing, so the two agree on what
  // dresses her.
  'dress',
  'sundress',
  'gown',
  'coat',
  'raincoat',
  'jacket',
  'hoodie',
  'sweater',
  'cardigan',
  'shirt',
  'blouse',
  'top',
  'tank top',
  'crop top',
  'uniform',
  'pyjamas',
  'pajamas',
  'jeans',
  'trousers',
  'pants',
  'shorts',
  'skirt',
  'towel',
  'bra',
  'bralette',
  'bikini',
  'swimsuit',
  'swimwear',
  'one-piece',
  'lingerie',
  'negligee',
  'corset',
  'panties',
  'underwear',
  'thong',
  'g-string',
  'leggings',
  'stockings',
  'robe',
  'bathrobe',
  'kimono',
  'yukata',
  'apron',
  'costume'
]

/** These go with her set rather than replacing it. */
const ACCESSORIES = [
  'hat',
  'beanie',
  'cap',
  'scarf',
  'glasses',
  'sunglasses',
  'earrings',
  'necklace',
  'choker',
  'bracelet',
  'ring',
  'bag',
  'purse',
  'backpack',
  'hair clip',
  'ribbon',
  'headphones',
  'watch'
]

/** A garment or outfit, apart from words that can introduce an accessory alone. */
const GARMENT_WORDS = CLOTHING_WORDS.filter((word) => word !== 'wearing' && word !== 'dressed')

/** Whether her description dresses her, in which case her everyday wardrobe stays out of it. */
function describesClothing(photoPrompt: string): boolean {
  // "on top of the bed" is a place, not something she has on.
  const text = photoPrompt.toLowerCase().replace(/\btop of\b/g, '')
  return (
    saysAny(text, GARMENT_WORDS) ||
    (!saysAny(text, ACCESSORIES) && saysAny(text, ['wearing', 'dressed']))
  )
}

/**
 * Every proper name the game knows, which is every proper name a picture cannot show. A
 * caption that says "Lowrise 3" or "the Agora" spends its words on something no camera
 * records, and a name in a prompt is drawn as lettering often enough to be worth removing.
 */
function properNames(character: Character): string[] {
  const places = [...LOCATIONS, ...NARRATIVE_LOCATIONS].flatMap((place) => [
    place.label,
    // "the Agora" is also written bare, and the article would be left dangling otherwise.
    place.label.replace(/^the /i, '')
  ])
  return (
    [
      `${character.firstName} ${character.lastName}`,
      character.firstName,
      character.lastName,
      ...DORM_IDS.map(dormLabel),
      ...places
    ]
      .filter((name) => name.length > 2)
      // Longest first, so a full name goes before either half of it does.
      .sort((a, b) => b.length - a.length)
  )
}

/** Escapes a name for use inside a regular expression. */
function escaped(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Her appearance with her body in it, as a photo draws it. A guy's chest is said only as
 * `pectorals` where he has them: `flat_chest` in his prompt is a tag for a girl's chest.
 */
function photoAppearance(character: Character, scene = ''): string[] {
  const text = photoRuleText(scene)
  const appearance = bodyAppearance(character, 'photo')
  if (isRearView(text)) {
    return appearance.filter((tag) => !isChestSizeTag(tag))
  }
  return genderOf(character) === 'male'
    ? appearance.filter((tag) => tag !== 'flat_chest')
    : appearance
}

/**
 * Strikes those names out of what she wrote, leaving the description around them: "her
 * Lowrise 3 room" becomes "her room", which is what the picture shows anyway. The prompt
 * asks her not to write them; this is what happens when she does.
 */
function withoutNames(character: Character, scene: string): string {
  const stripped = properNames(character).reduce(
    (text, name) => text.replace(new RegExp(`\\b${escaped(name)}(?:['\u2019]s)?\\b`, 'gi'), ''),
    scene
  )
  // Whatever the names left behind: doubled spaces, and a space before the punctuation that
  // used to follow them.
  return stripped
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/^[\s,]+/, '')
    .trim()
}

/**
 * Colours named after something you can eat or pour, and the plain colour each one means.
 * The checkpoint reads the noun: "an unbuttoned cream silk shirt" came back with cream poured
 * on her chest, in a photo posted to her feed.
 */
const FOOD_COLOURS: Readonly<Record<string, string>> = {
  cream: 'ivory',
  milk: 'white',
  vanilla: 'off-white',
  latte: 'beige',
  butter: 'pale yellow',
  honey: 'amber',
  caramel: 'light brown',
  cinnamon: 'brown',
  coffee: 'brown',
  mocha: 'brown',
  chocolate: 'dark brown',
  wine: 'burgundy',
  cherry: 'red',
  strawberry: 'pink',
  peach: 'light orange',
  lemon: 'yellow',
  mint: 'light green'
}

/** What a colour word in a caption is the colour of: what she wears, her hair, her room. */
const COLOURED_THINGS = [
  'shirt',
  'blouse',
  'top',
  'sweater',
  'cardigan',
  'hoodie',
  'jacket',
  'coat',
  'dress',
  'sundress',
  'skirt',
  'shorts',
  'jeans',
  'trousers',
  'pants',
  'socks',
  'stockings',
  'thighhighs',
  'tights',
  'bra',
  'panties',
  'lingerie',
  'underwear',
  'bikini',
  'swimsuit',
  'towel',
  'robe',
  'pajamas',
  'pyjamas',
  'nightie',
  'sheets',
  'blanket',
  'pillow',
  'scarf',
  'hat',
  'beanie',
  'ribbon',
  'bow',
  'nails',
  'lipstick',
  'hair',
  'heels',
  'shoes',
  'sneakers',
  'boots',
  'loafers',
  'bag',
  'knit',
  'wall',
  'walls'
].join('|')

// A tag's words are joined by underscores where a caption's are by spaces: both are read.
const FOOD_COLOUR = new RegExp(
  `(?<![a-z])(${Object.keys(FOOD_COLOURS).join('|')})(?:[-_ ]colou?red)?(?![a-z])` +
    `(?=(?:[\\s_-]+[a-z]+){0,4}?[\\s_-]+(?:${COLOURED_THINGS})s?(?![a-z]))`,
  'gi'
)

const SHADE_OF = new RegExp(
  `\\b(?:${Object.keys(FOOD_COLOURS).join('|')})[\\s-]+` +
    '(red|pink|blonde|brown|white|black|yellow|orange|green|blue|purple|beige|gold|silver)\\b',
  'gi'
)

/**
 * The caption with every colour named after a food or a drink said plainly: "a cream silk
 * shirt" is "an ivory silk shirt". Only where the word colours something she wears or lies
 * on; "ice cream" and "a coffee in her hand" are what they say.
 */
export function plainColours(scene: string): string {
  // "cherry red", "honey blonde": the colour is already said after it, so the food just goes.
  const shaded = scene.replace(SHADE_OF, '$1')
  return shaded.replace(FOOD_COLOUR, (word: string, food: string, at: number, text: string) => {
    // Inside a tag, a two-word colour is joined the way the tag's own words are.
    const said = FOOD_COLOURS[food.toLowerCase()]
    const plain = text[at + word.length] === '_' ? said.replace(/ /g, '_') : said
    return word[0] === word[0].toUpperCase() ? plain[0].toUpperCase() + plain.slice(1) : plain
  })
}

/**
 * Where she looks, said without the thing that took the picture: "looking at the camera" put a
 * camera on her pillow whatever the negative said. The pose already reads the same words as
 * `looking_at_viewer`; a caption about her own camera is left as it is.
 */
export function lookingAtViewer(scene: string): string {
  if (/\b(?:her|his|a|film)\s+camera\b|\bpolaroid\b/i.test(scene)) return scene
  return scene.replace(
    /\b(at|into|toward|towards|to)\s+the\s+(?:camera|lens|phone)\b/gi,
    (_whole, word: string) => `${word} the viewer`
  )
}

/**
 * A drink said as a liquid is drawn as one, spilt: "a glass of pink liquid in hand" splashed pink
 * across her chest and the bed. Said as a drink, it stays in the glass.
 */
export function drinkNotLiquid(scene: string): string {
  return scene.replace(/\bliquid\b/gi, (word) => (word[0] === 'L' ? 'Drink' : 'drink'))
}

/**
 * A shop named after its drink puts that drink in her hand: "a bubble tea shop" drew a cup at her
 * lips on every seed, and no negative (cup, drinking_straw, bubble_tea, holding_cup) moved it.
 * "Tea shop" keeps the room and leaves her hands free. A drink she does hold is left alone.
 */
export function shopNotDrink(scene: string): string {
  if (/\b(?:holding|holds|sipping|drinking|cup of|glass of|mug of)\b/i.test(scene)) return scene
  return scene.replace(/\b(?:bubble tea|boba)\s+(shop|caf[eé]|bar|place|store)\b/gi, 'tea $1')
}

/**
 * Splashes and stains nobody asked for, in every photo: a coloured drink in the caption, or a
 * colour anywhere in it, came back as paint spattered over her and the sheets.
 */
const SPILL_NEGATIVE: readonly (readonly [string, RegExp])[] = [
  ['paint_splatter', /\b(?:paint|splatter)/],
  ['splashing', /\bsplash/],
  ['stain', /\bstain/]
]

/**
 * The sentence without who took the picture: a friend named in it is a second person the model
 * can draw, whatever the negative says. Her brief offers "a photo somebody took of her" as one
 * kind of picture; what is left is the picture itself.
 */
export function withoutWhoTookIt(scene: string): string {
  const person =
    '(?:friend|roommate|bestie|best friend|boyfriend|girlfriend|brother|sister|mom|dad)'
  const taker = `(?:(?:a|her|my|his|the)\\s+${person}|somebody|someone)`
  const takenBy = new RegExp(`\\s*,?\\s*(?:taken|shot|snapped)\\s+by\\s+${taker}\\b`, 'gi')
  const tookOf = new RegExp(
    `\\b(?:that\\s+)?${taker}\\s+(?:took|snapped|shot)(?:\\s+of\\s+(?:her|him|me))?\\s*`,
    'gi'
  )
  return scene
    .replace(takenBy, '')
    .replace(tookOf, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;])/g, '$1')
    .trim()
}

/** A colour a garment can be named in. */
const GARMENT_COLOUR = new RegExp(
  '(?:^|[_\\s-])(?:pink|red|blue|green|purple|yellow|orange|brown|grey|gray|black|white|beige|' +
    'navy|teal|cream|ivory|lavender|violet|maroon|burgundy|gold|silver|tan|khaki|olive)(?:$|[_\\s-])'
)

/** What she wears on her top half: the garment a scene's light takes the colour off. */
const TOP_GARMENT = new RegExp(
  '(?:^|[_\\s-])(?:top|shirt|t-shirt|blouse|sweater|cardigan|hoodie|bra|bralette|camisole|' +
    'bandeau|dress|sundress|tank)s?(?:$|[_\\s-])'
)

/**
 * One of her garments, weighted where it is her top and names a colour. A dark or neon-lit scene
 * took the colour off it: her pink sports bra came back black or white on every seed, and pink on
 * every seed at 1.2. Only her top: every coloured garment weighted put her sneakers on the bed
 * beside her and turned her hair the colour of her clothes, and 1.1 did not hold the shoes back.
 * A negative for the colour it turned did nothing, and saying the colour twice changed the garment.
 */
function heldColour(tag: string): string {
  const text = tag.toLowerCase()
  return GARMENT_COLOUR.test(text) && TOP_GARMENT.test(text) && !tag.startsWith('(')
    ? `(${tag}:1.2)`
    : tag
}

/** The two strings one photo render needs. */
export interface PhotoPrompts {
  positive: string
  negative: string
}

/** A named outfit has already become tags; keep the place and action around its name. */
function withoutOutfitName(scene: string, names: readonly string[]): string {
  if (names.length === 0) return scene
  const named = names
    .map(escaped)
    .sort((a, b) => b.length - a.length)
    .join('|')
  const reference = new RegExp(
    `\\b(?:(?:dressed\\s+in|wearing|in|of)\\s+)?(?:(?:her|his|their)\\s+)?(?:own\\s+)?` +
      `(?:["“])?(?:${named})(?:s|es)?(?![a-z0-9])(?:["”])?` +
      '(?:\\s+(?:clothes|cloth|outfit)\\b)?',
    'gi'
  )
  return scene
    .replace(reference, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;])/g, '$1')
    .replace(/,\s*,/g, ',')
    .replace(/^[\s,]+|[\s,]+$/g, '')
}

/**
 * Assembles one photo's prompts. The tier has already been settled by `photoGate`; everything
 * here only draws what it allows.
 *
 * Five groups, in the order a checkpoint reads them best: what kind of picture this is, who
 * she is, what is left of her body in shot, what she is wearing, and last the caption itself
 * with the composition it implies. Her caption stays in the prompt as written — it carries the
 * room, the light and the moment, which no table has tags for — but it is no longer asked to
 * carry her pose on its own.
 */
export function buildPhotoPrompt(
  character: Character,
  tier: PhotoTier,
  photoPrompt: string
): PhotoPrompts {
  const scene = shopNotDrink(
    drinkNotLiquid(plainColours(withoutNames(character, senderAsHer(character, photoPrompt.trim()))))
  )
  // The one question the rest is answered from, and the gate alone decides it.
  const bare = tier === 'explicit'
  const dressed = describesClothing(scene)

  const pose = photoPose(scene, tier, genderOf(character))
  // An everyday photo is seen by everyone: a hoodie slipping off a shoulder there is how she
  // wears it, not her undressing, and the tags pulled the picture towards it.
  if (tier === 'everyday') pose.tags = pose.tags.filter((tag) => !EVERYDAY_DROPS.has(tag))
  // Her body as far as the shot reaches: a selfie from the waist up names no hips.
  const framing = framingOf(scene) ?? framingInTags(pose.tags)
  const selected = wardrobeForPhoto(character, tier, scene, dressed, framing)
  const body = bodyTagsFor(
    bodyOf(character),
    scene,
    bare,
    framing,
    selected.exposure,
    genderOf(character)
  )
  const caption = withoutOutfitName(scene, selected.names)

  // A close-up of her face: her outfit pulled the camera back to show it, so only her top stays,
  // unweighted, to keep her dressed at the neckline.
  const face = !bare && saysAny(photoRuleText(scene), FACE_SHOT_CUES)
  const shown = face ? faceShotTags(pose.tags) : pose.tags
  const worn = face
    ? [...faceShotTop(selected.tags), ...selected.tags.filter(isFootwearOrSocks).map(withoutWeight)]
    : selected.tags
  const wardrobe = plainColours((face ? worn : worn.map(heldColour)).join(', '))

  // Her appearance, with her build and her chest in it while the body switch is on. It opens on
  // the subject tag where she has one, so the base does not say it a second time.
  const appearance = photoAppearance(character, scene)
  const base = photoBase(character)
    .split(', ')
    .filter((tag) => !appearance.includes(tag))
    .join(', ')

  // Read off everything the picture will be told she wears, her own tags and outfit included.
  const told = `${appearance.join(' ')} ${wardrobe} ${scene}`

  // A pose tag her clothes already carry, "clothes_pull" from a pulled neckline, is said once.
  const earlier = new Set(
    [...appearance, ...(face ? [] : body), ...wardrobe.split(/,\s*/)].map((tag) =>
      tag.replace(/^\(|:[\d.]+\)$/g, '').trim()
    )
  )
  const posed = shown.filter((tag) => !earlier.has(tag))

  const positive = [
    `${PHOTO_QUALITY}, ${base}`,
    appearance.join(', '),
    face ? '' : genderedTags(body, genderOf(character)).join(', '),
    wardrobe,
    // The sentence's own full stop would sit in front of the tags that follow it.
    [
      lookingAtViewer(
        withoutMirrorWords(
          withoutSelfieWord(withoutHeldObject(withoutCameraHold(withoutWhoTookIt(caption))))
        )
      ).replace(/[.!?]+$/, ''),
      posed.join(', ')
    ]
      .filter((part) => part.length > 0)
      .join(', ')
  ]
    .filter((group) => group.length > 0)
    .join(',\n\n')

  const negative = [
    PHOTO_NEGATIVE.replace('__PEOPLE__', peopleNegative([character], bare)),
    ...(bare
      ? []
      : dressedNegative(
          told.toLowerCase().replace(/_/g, ' '),
          tier === 'everyday',
          genderOf(character) === 'male'
        )),
    ...SPILL_NEGATIVE.filter(([, said]) => !said.test(photoRuleText(scene))).map(([tag]) => tag),
    ...pose.negative,
    ...bodyNegative(character),
    ...(character.negativeTags ?? []).filter(
      (tag) =>
        !photoSubject(character).includes(tag) &&
        !(bare && genderOf(character) === 'male' && tag === 'penis')
    )
  ].join(', ')
  return { positive, negative }
}

/** A caption asking for her face itself, filling the picture; a plain "close-up" is not one. */
const FACE_SHOT_CUES = [
  'close-up of her face',
  'close up of her face',
  'closeup of her face',
  'close-up selfie of her face',
  'her face up close',
  'face shot',
  'face only',
  'just her face',
  'headshot',
  'her face filling'
]

/** Where the rest of the photo would put her body, her arms and the camera, out of a face shot. */
const NOT_IN_A_FACE_SHOT: ReadonlySet<string> = new Set([
  'close-up',
  'portrait',
  'upper_body',
  '(upper_body:1.3)',
  'cowboy_shot',
  'full_body',
  'lower_body',
  'outstretched_arm',
  '(outstretched_arm:1.2)',
  'foreshortening',
  'hand_up',
  'hands_on_lap',
  'hand_on_own_hip',
  'hands_on_own_thighs',
  'arms_at_sides'
])

/** A face shot's tags: her face, her look and her gesture, framed as close as same-seed checks held. */
function faceShotTags(tags: readonly string[]): string[] {
  return [
    ...tags.filter((tag) => !NOT_IN_A_FACE_SHOT.has(tag)),
    '(close-up:1.4)',
    '(portrait:1.3)',
    'face_focus'
  ]
}

/**
 * The one garment a face shot keeps: what she wears at her neckline, under any jacket or
 * cardigan, unweighted. Her first outfit tag was as often a belt, a choker or `bare_shoulders`.
 */
function faceShotTop(outfit: readonly string[]): string[] {
  const plain = outfit.map(withoutWeight)
  const tops = plain.filter((tag) => TOP_GARMENT.test(tag))
  const under = tops.find((tag) => !/cardigan|hoodie/.test(tag))
  const over = plain.find((tag) => /jacket|blazer|coat|cardigan|hoodie/.test(tag))
  const top = under ?? tops[0] ?? over
  return top ? [top] : []
}

function withoutWeight(tag: string): string {
  return tag.replace(/^\((.*):[\d.]+\)$/, '$1')
}

/** Her set and the reveal it carries, with names removed only when their tags were supplied. */
function wardrobeForPhoto(
  character: Character,
  tier: PhotoTier,
  scene: string,
  captionDressesHer: boolean,
  framing: Framing | null = framingOf(scene),
  fixedOutfit?: readonly string[]
): { tags: readonly string[]; names: readonly string[]; exposure?: PartialPhotoExposure } {
  const bare = tier === 'explicit'
  const named = fixedOutfit ? [] : photoWardrobeNames(character, scene)
  const reveals = bare
    ? displacedTags(scene).map((tag) =>
        genderOf(character) === 'male' &&
        ['panty_pull', 'panties_aside', 'no_panties'].includes(tag)
          ? 'pants_pull'
          : tag
      )
    : []
  const partial =
    bare &&
    (captionDressesHer || named.length > 0 || reveals.length > 0) &&
    !describesNothingOn(scene)
  const names = !bare || partial ? named : []
  const outfit = fixedOutfit ?? (
    !bare || names.length > 0
      ? (photoWardrobe(character, scene, captionDressesHer, tier !== 'everyday') ?? [])
      : partial
        ? (photoWardrobeFromGarment(character, scene) ?? [])
        : []
  )
  const exposure = partial ? partialExposureIn(scene, reveals, outfit) : undefined
  const visibleOutfit = filterPhotoWardrobe(outfit, scene, framing)
  const male = genderOf(character) === 'male'
  const shirtless = male && maleTopBare(scene)
  const tags = bare
    ? partial
      ? [
          ...visibleOutfit,
          'partially_undressed',
          ...reveals,
          ...(exposure?.upper ? [male ? 'bare_chest' : 'breasts_out'] : []),
          ...(exposure?.bottomless ? ['bottomless'] : []),
          BARE_POSITIVE
        ]
      : [
          'nude',
          'completely_nude',
          BARE_POSITIVE,
          ...(male ? ['bare_arms', 'bare_legs', 'bare_shoulders'] : []),
          ...(male && feetInShot(scene, framing) ? ['barefoot'] : [])
        ]
    : [...visibleOutfit, ...(tier === 'suggestive' ? suggestiveReveals(scene) : [])]
  const gendered = genderedTags(tags, genderOf(character)).filter(
    (tag) => !(male && /^(?:bra|panty|panties|no_panties|underboob)/.test(tag))
  )
  const shown = shirtless
    ? [
        ...gendered.filter(
          (tag) =>
            !/shirt|blouse|hoodie|sweater|cardigan|jacket|coat|top|vest|dress|uniform|clothes/.test(
              tag
            )
        ),
        'bare_chest',
        'bare_arms',
        'bare_shoulders'
      ]
    : gendered
  const visible = isRearView(photoRuleText(scene))
    ? shown.filter((tag) => tag !== 'bare_chest' && tag !== 'breasts_out')
    : shown
  return { tags: [...new Set(visible)], names, exposure }
}

/** Pose tags an everyday photo never carries. */
const EVERYDAY_DROPS: ReadonlySet<string> = new Set(['undressing', 'clothes_pull'])

/** A few describing words can sit between the garment and what moved it. */
const GARMENT_GAP = "(?:\\s+(?!to\\b|and\\b|while\\b|with\\b|beside\\b)[a-z'’-]+){0,4}?\\s+"
const LOWERED = '(?:pull(?:ing|ed) down|tugg(?:ing|ed) down|lower(?:ing|ed))'
const LIFTED =
  '(?:lift(?:ing|ed)|rais(?:ing|ed)|pull(?:ing|ed) up|push(?:ing|ed) up|' +
  'holding up|hiked up|hitched up|bunched)'
const ASIDE = '(?:pull(?:ing|ed) (?:to the side|aside)|tugg(?:ing|ed) aside|moved aside)'
const TOPS = ['shirt', 'top', 'blouse', 'sweater', 'hoodie', 'tank top', 'crop top']

/** Either word order: "lifting her shirt" or "her shirt lifted". */
function garmentMove(garments: readonly string[], motion: string): RegExp {
  const garment = `(?:${garments.map(escaped).join('|')})(?:s|es)?`
  return new RegExp(
    `\\b(?:${motion})\\b${GARMENT_GAP}${garment}\\b|` +
      `\\b${garment}\\b${GARMENT_GAP}(?:${motion})\\b`
  )
}

interface RevealRule {
  readonly words: RegExp
  readonly tags: readonly string[]
  readonly needs?: readonly string[]
}

/** What she has moved aside or opened, with the direction deciding the reveal. */
const DISPLACEMENTS: readonly RevealRule[] = [
  { words: garmentMove([...TOPS, 'neckline', 'dress'], LOWERED), tags: ['clothes_pull'] },
  { words: garmentMove(TOPS, LIFTED), tags: ['shirt_lift'] },
  { words: garmentMove(['skirt', 'dress'], LIFTED), tags: ['skirt_lift'] },
  { words: garmentMove(['skirt', 'dress'], ASIDE), tags: ['skirt_lift'] },
  {
    words: garmentMove(['thong', 'panties', 'underwear', 'g-string', 'bikini bottom'], ASIDE),
    tags: ['panties_aside']
  },
  {
    words: garmentMove(['thong', 'panties', 'underwear', 'g-string', 'bikini bottom'], LOWERED),
    tags: ['panty_pull']
  },
  {
    words: garmentMove(['shorts', 'pants', 'trousers', 'boxers', 'briefs'], LOWERED),
    tags: ['pants_pull']
  },
  { words: garmentMove(['bra', 'bikini top'], LIFTED), tags: ['bra_lift'] },
  { words: garmentMove(['bra', 'bikini top'], LOWERED), tags: ['bra_pull'] },
  {
    words: garmentMove(['shirt', 'blouse'], '(?:open|unbuttoned|unbuttoning)'),
    tags: ['open_shirt']
  },
  { words: /\b(?:unbuttoned|unbuttoning|open clothes|clothes open)\b/, tags: ['open_clothes'] },
  {
    words: new RegExp(
      '\\b(?:bare|baring|bared|show(?:ing|n)?|expos(?:e|ing|ed)|' +
        'reveal(?:ing|ed)?|uncover(?:ing|ed)?)\\b' +
        "(?:\\s+[a-z'’-]+){0,3}\\s+(?:breasts?|boobs?|chest)\\b|" +
        "\\b(?:breasts?|boobs?|chest)\\b(?:\\s+[a-z'’-]+){0,3}\\s+" +
        '(?:bare|bared|shown|exposed|uncovered)\\b'
    ),
    tags: ['breasts_out']
  },
  { words: /\bunderboob\b/, tags: ['underboob'] },
  { words: /\btopless\b/, tags: ['breasts_out'] },
  { words: /\bbottomless\b/, tags: ['bottomless'] },
  {
    words: garmentMove(
      ['panties', 'underwear', 'thong'],
      '(?:removed|removing|took off|taken off|no)'
    ),
    tags: ['no_panties']
  },
  {
    words: /\bpanties\b(?:\s+[a-z'’-]+){0,2}\s+around (?:her |one )?(?:ankles?|knees?|legs?)\b/,
    tags: ['panty_pull']
  },
  {
    words: /\bpanties\b(?:\s+[a-z'’-]+){0,2}\s+around (?:her )?one leg\b/,
    tags: ['panties_around_one_leg']
  },
  {
    words: new RegExp(
      "\\b(?:bare|expos(?:e|ing|ed)|show(?:ing|n)?)(?:\\s+[a-z'’-]+){0,3}\\s+(?:slit|pussy)\\b|" +
        "\\b(?:slit|pussy)\\b(?:\\s+[a-z'’-]+){0,3}\\s+(?:bare|showing|shown|exposed)\\b"
    ),
    tags: ['pussy']
  }
]

/** The non-explicit reveals allowed beside a suggestive photo's outfit. */
const SUGGESTIVE_REVEALS: readonly RevealRule[] = [
  {
    words: new RegExp(
      '\\boff[- ]shoulder\\b|\\b(?:sweater|top|shirt|blouse)\\b' +
        "(?:\\s+[a-z'’-]+){0,4}\\s+off(?:\\s+[a-z'’-]+){0,3}\\s+shoulder\\b"
    ),
    tags: ['off_shoulder']
  },
  {
    words: /\bstraps?\b(?:\s+[a-z'’-]+){0,3}\s+(?:slipp(?:ing|ed)|slid(?:ing)?)\s+down\b/,
    tags: ['strap_slip']
  },
  {
    words: garmentMove(TOPS, LIFTED),
    needs: ['bra', 'stomach', 'midriff', 'belly'],
    tags: ['shirt_lift', 'bra']
  },
  { words: garmentMove(['neckline'], '(?:tugg(?:ing|ed)|pull(?:ing|ed))'), tags: ['clothes_pull'] },
  {
    words: garmentMove(['skirt'], `(?:${LIFTED}|flipp(?:ing|ed))`),
    needs: ['panties', 'underwear', 'thong'],
    tags: ['skirt_lift', 'panties']
  }
]

/** Every matching reveal from the tier's own table. */
function revealTags(scene: string, table: readonly RevealRule[]): string[] {
  const text = photoRuleText(scene)
  return [
    ...new Set(
      table
        .filter((row) => row.words.test(text) && (!row.needs || saysAny(text, row.needs)))
        .flatMap((row) => row.tags)
    )
  ]
}

/** The garments a caption has her wearing but out of the way, as tags. */
function displacedTags(scene: string): string[] {
  const tags = revealTags(scene, DISPLACEMENTS)
  // A movement without a named garment still asks for clothes pulled out of the way.
  const moved = new RegExp(
    `\\b(?:${LOWERED}|${LIFTED}|${ASIDE}|pull(?:ing|ed)|tugg(?:ing|ed)|pushed aside)\\b`,
    'i'
  )
  if (!tags.some((tag) => tag !== 'breasts_out' && tag !== 'underboob') && moved.test(scene)) {
    tags.push('clothes_pull')
  }
  return tags
}

/** Suggestive reveals come only from the clothed subset. */
function suggestiveReveals(scene: string): string[] {
  return revealTags(scene, SUGGESTIVE_REVEALS)
}

/** The four strings a picture of two girls needs: the shared scene, and each girl's own half. */
export interface DuoPhotoPrompts {
  /** The whole picture: where they are and what the shot is. */
  scene: string
  /** The girl who sends it, drawn in the left half. */
  left: string
  /** Her friend, drawn in the right half. */
  right: string
  negative: string
}

/** A person to lean on. Read the noun after "her" to tell a shoulder from a pillow. */
const FACE_TARGET = '(?= (?:(?:his|her|their) (?:shoulders?|chest|neck|cheeks?|lap|arms?|back|friend|head|forehead|face)\\b|' +
  'him\\b|each other\\b|the reader\\b|(?:her|his|hers|theirs)\\b(?=$|[.,;:!?]| (?:and|while|as)\\b)))'

/**
 * Words for the two of them meeting face to face. Each keeps to their own half of a picture of
 * two, so a hug or a hand across holds, but faces brought together bled into each other. A kiss
 * she blows at the camera touches nobody.
 */
const FACE_WORDS = '(?:(?<!\\b(?:blow(?:s|ing|n)?|blew) (?:him|her|them|you|the viewer|a) (?:a )?)kiss\\w*|' +
  'cheek to cheek|nuzzl\\w*|nose to nose|face to face|' +
  '(?:cheeks?|foreheads?|heads?|faces?) (?:pressed |resting |leaning )?(?:together|touching|(?:against|to|on)' + FACE_TARGET + ')|' +
  '(?:rests?|resting|lays?|laying|leans?|leaning) (?:her|his|their) (?:head|cheek) on' + FACE_TARGET + ')'

/** A clause with the two faces together, up to where it ends. */
const TOUCHING = new RegExp(
  `\\s*,?\\s*\\b${FACE_WORDS}` +
    `[^,.;]*?(?=\\s+and\\s|${PHOTO_CLAUSE_END})`,
  'gi'
)

/** One person's action that brings the two faces together, which two halves cannot draw apart. */
const FACE_CONTACT = new RegExp(`\\b${FACE_WORDS}`, 'i')

/** Kept off every picture of two: their faces meeting, or one lying on the other across the middle. */
const APART_NEGATIVE = ['kiss', 'cheek-to-cheek', 'face-to-face', 'heads_together', 'lying_on_person']

/** The sentence without the two of them kissing or cheek to cheek. */
export function withoutTouching(scene: string): string {
  return scene
    .replace(TOUCHING, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;])/g, '$1')
    .trim()
}

/**
 * What a sentence says they wear, taken out of a picture of two: said over the whole picture, the
 * two split it between them, and one in an open shirt over another's camisole was left in nothing
 * under it. Each half is dressed from her own wardrobe instead.
 */
const WORN_CLAUSE = new RegExp(
  ',?\\s*\\b(?:wearing|dressed in|in (?:their|her|his|matching)\\b)' +
    `[^,.;]*?(?=\\s+(?:wearing|dressed in)\\b|${PHOTO_CLAUSE_END})`,
  'gi'
)

/**
 * The faces a caption asks of the two, as tags each half carries: the face pass redraws each face
 * from her half's prompt alone, and with no expression in it every face came out serious. A
 * caption that names none gets a smile.
 */
const DUO_EXPRESSIONS: readonly [RegExp, readonly string[]][] = [
  [/\blaugh/i, ['laughing', 'open_mouth']],
  [/\bgrin/i, ['grin']],
  [/\bwink/i, ['one_eye_closed']],
  [/\bpout/i, ['pout']],
  [/\btongue/i, ['tongue_out']],
  [/\bsleepy|\bdrowsy|\byawn/i, ['sleepy']],
  [/\bsmirk/i, ['smirk']],
  [/\bsmil/i, ['smile']],
  [/\beyes closed|\bclosed eyes|\bclosing her eyes/i, ['closed_eyes']],
  [/\bhead tilt|\btilts? her head|\btilting her head/i, ['head_tilt']]
]

/**
 * The hands a caption gives one of them, by the same split as her face. Each held to its own half
 * in testing; a gesture said for both is drawn on both. Not `head_rest`: tagged, her elbow came
 * into her friend's half and the two of them merged. Untagged, her chin on her hand is mostly left
 * out of the picture, which is the lesser fault.
 */
const DUO_GESTURES: readonly [RegExp, readonly string[]][] = [
  [/\bpeace sign|\bv sign|\btwo fingers (?:up|raised)|\braising two fingers/i, ['v']],
  [/\bthumbs? up/i, ['thumbs_up']],
  [
    /\bhand on her cheek|\bhand to her cheek|\bcheek in her hand|\bresting a hand on her cheek/i,
    ['hand_on_own_cheek']
  ],
  [/\bheart with her hands|\bheart hands|\bhand heart/i, ['heart_hands']],
  [/\bwaving|\bwaves\b/i, ['waving']],
  [/\barms crossed|\bcrossed arms|\bcrossing her arms/i, ['crossed_arms']],
  [/\bblow(?:s|ing) a kiss/i, ['blowing_kiss']]
]

/** The faces one stretch of caption names, or none. */
function facesIn(text: string): string[] {
  text = photoRuleText(text)
  const said = DUO_EXPRESSIONS.filter(([words]) => words.test(text)).flatMap(([, tags]) => tags)
  return said.length > 0 ? [...new Set(said)] : []
}

/** The gestures one stretch of caption names, or none. */
function gesturesIn(text: string): string[] {
  text = photoRuleText(text)
  return [
    ...new Set(DUO_GESTURES.filter(([words]) => words.test(text)).flatMap(([, tags]) => tags))
  ]
}

function withBlush(faces: readonly string[], text: string): string[] {
  return [...faces, ...(/\bblush/i.test(text) ? ['blush'] : [])]
}

/** "Her …" and "… her friend …" joined in one clause: each girl's own words. */
const FRIEND_CLAUSE = /([^,.;]*?)\s*\b(?:while|and|as|with|but)\s+her friend\b([^,.;]*)/gi

/**
 * Each girl's face and hands, left (hers) and right (her friend's). A caption that gives her
 * friend a face or a gesture of her own, "her smiling softly while her friend grins", is split
 * there; otherwise both carry whatever the caption names, and a smile where it names none.
 */
function duoExpressions(text: string): { left: string[]; right: string[] } {
  // "Her and her friend sitting…" opens most captions; the clause that gives her friend a face is
  // the one that splits them.
  const own = (part: string): string[] => [
    ...facesIn(part),
    ...gesturesIn(part),
    ...(/\bblush/i.test(part) ? ['blush'] : [])
  ]
  // "Her and her friend", "a photo of me and her friend": the two of them together wherever it
  // stands, not a split. Only a later "while her friend …" gives her friend words of her own.
  const shared = text
    .replace(/\b(?:her|she|me|i)\s+and\s+her friend\b/gi, 'the two of them')
    .replace(/\bher friend\s+and\s+(?:her|me|i)\b/gi, 'the two of them')
  // "her friend gives an awkward, shy smile", "her friend, cheeks red, grins": the short runs
  // after a comma still describe her friend, up to two, as long as they name nobody else.
  const clauses = [...shared.matchAll(FRIEND_CLAUSE)].map((one) => {
    let theirs = one[2]
    let after = shared.slice((one.index ?? 0) + one[0].length)
    for (let step = 0; step < 2 && own(theirs).length === 0; step++) {
      const next = /^,([^,.;]*)/.exec(after)?.[1]
      if (next === undefined || next.trim().split(/\s+/).length > 3) break
      if (/\b(?:her|she|both|they|them|me|i)\b/i.test(next)) break
      theirs = `${theirs},${next}`
      after = after.slice(next.length + 1)
    }
    return { hers: one[1], theirs }
  })
  // Either one's own words split them: "her waving while her friend gives a shy look".
  const clause = clauses.find((one) => own(one.theirs).length > 0 || own(one.hers).length > 0)
  if (clause) {
    const rest = shared.replace(clause.theirs, '')
    // "…, both laughing" and "her and her friend laughing…" are said of the two of them, whoever
    // else has words of her own; the latter only up to where one of them is singled out.
    const together = rest
      .split(/[,.;]/)
      .map((part) =>
        /\bboth\b/i.test(part)
          ? part
          : /\bthe two of them\b/i.test(part)
            ? part.split(/\b(?:with|while|her|me|i)\b/i)[0]
            : ''
      )
      .join(',')
    const hers = facesIn(clause.hers).length > 0 ? facesIn(clause.hers) : facesIn(rest)
    const hands = gesturesIn(clause.hers).length > 0 ? gesturesIn(clause.hers) : gesturesIn(rest)
    const theirs = [...new Set([...facesIn(clause.theirs), ...facesIn(together)])]
    const mine = [...new Set([...hers, ...facesIn(together)])]
    return {
      left: withBlush([...(mine.length > 0 ? mine : ['smile']), ...hands], clause.hers),
      right: withBlush(
        [
          ...(theirs.length > 0 ? theirs : ['smile']),
          ...new Set([...gesturesIn(clause.theirs), ...gesturesIn(together)])
        ],
        clause.theirs
      )
    }
  }
  const both = withBlush(
    [...(facesIn(text).length > 0 ? facesIn(text) : ['smile']), ...gesturesIn(text)],
    text
  )
  return { left: both, right: both }
}

/** How each half may hold herself: her pose, never a hand placement or a framing. */
const DUO_POSTURE: ReadonlySet<string> = new Set([
  'standing',
  'sitting',
  'lying',
  'on_back',
  'on_side',
  'on_stomach',
  'kneeling',
  'from_above',
  'looking_at_viewer',
  'looking_away',
  'indian_style',
  'crossed_legs'
])

/** The caption frames the shared ppm image, with room for an arm in an unframed selfie. */
function duoFraming(
  text: string,
  armOut: boolean,
  posture: readonly string[],
  frame?: Framing
): { framing: Framing; tags: readonly string[]; scene: string[] } {
  const requested = frame ?? framingOf(text)
  const framing = requested ?? (armOut ? 'knees' : 'waist')
  const back = isBackShot(text)
  const crop =
    framing === 'face'
      ? ['(close-up:1.3)', '(portrait:1.3)']
      : framing === 'knees' && posture.some((tag) => LOW_POSITIONS.has(tag))
        ? []
        : !requested && framing === 'waist' && !back
          ? ['upper_body']
          : framingTags(framing)
  const facing = back
    ? ['(from_behind:1.3)', ...(saysAny(text, LOOKING_BACK_CUES) ? ['looking_back'] : [])]
    : []
  return {
    framing,
    tags: [...facing, ...crop],
    scene: [...(back ? ['both with their backs to the viewer'] : []), 'same height']
  }
}

/**
 * A dress said without its length. Beside a friend in a top, "long dress" drew her down to the
 * thighs while her friend stopped at the waist, as if a step behind.
 */
function waistUpDress(tag: string): string {
  if (!/dress|gown/i.test(tag)) return tag
  return tag
    .replace(/(?<![a-z])(?:long|maxi|floor[-_ ]length|ankle[-_ ]length)[-_ ]?/gi, '')
    .replace(/([(_ ])[-_ ]+/g, '$1')
}

/**
 * One person's half under ppm's attention mask, opening on their own subject: `1girl` or `1boy`,
 * never `solo`. The picture's head count is the scene's alone; said in both halves it named no
 * side, and a guy's looks could land on her body and hers on his.
 */
function duoHalf(
  girl: Character,
  tier: PhotoTier,
  scene: string,
  framing: Framing,
  posture: readonly string[],
  extra: readonly string[],
  fixedOutfit?: readonly string[],
  dressedBy: string = scene
): { prompt: string; worn: string; names: readonly string[] } {
  const bare = tier === 'explicit'
  const dressed = bare && describesClothing(scene)
  const alone = (tag: string): boolean =>
    tag === '1girl' || tag === '1boy' || SOLO_TAGS.has(tag)
  // Her hair colour weighted: two people under one attention, it held only weighted, the
  // other's colour landing on her otherwise. Length and style tags stay as they are.
  const appearance = photoAppearance(girl, scene)
    .filter((tag) => !alone(tag))
    .map((tag) => (isHairColourTag(tag) ? `(${tag}:1.3)` : tag))
  const selected = wardrobeForPhoto(girl, tier, dressedBy, dressed, framing, fixedOutfit)
  const body = bodyTagsFor(
    bodyOf(girl),
    scene,
    bare,
    framing,
    selected.exposure,
    genderOf(girl),
    false
  )
  const wardrobe = selected.tags
    .map((tag) => (framing === 'waist' || framing === 'face' ? waistUpDress(tag) : tag))
    .map(heldColour)
  return {
    prompt: plainColours(
      [
        PHOTO_QUALITY,
        genderOf(girl) === 'male' ? '1boy' : '1girl',
        ...appearance,
        ...photoSubject(girl).filter((tag) => !alone(tag) && !appearance.includes(tag)),
        ...genderedTags(body, genderOf(girl)),
        ...wardrobe,
        ...posture,
        ...extra
      ].join(', ')
    ),
    worn: `${appearance.join(' ')} ${wardrobe.join(' ')}`,
    names: selected.names
  }
}

/**
 * The caption with her friend said as "her friend" rather than taken out like any other name:
 * "me and Ana at the cafe" read as "me and at the cafe".
 */
function friendAsFriend(friend: Character, scene: string, sender: Character): string {
  return [`${friend.firstName} ${friend.lastName}`, friend.firstName]
    .filter((name) => name.length > 2)
    .reduce(
      (text, name) =>
        text.replace(
          new RegExp(`\\b${escaped(name)}(?:['\u2019]s)?\\b`, 'gi'),
          `${pronounsOf(sender).their} friend`
        ),
      scene
    )
}

/**
 * The caption with the person in the photo said as "her" or "him": "Lia and her friend" taken
 * out like any other name left ", and her friend stand", and "A waist-up shot of Kai sitting"
 * left "A waist-up shot of sitting". A possessive becomes "her" or "his", and a sentence's first
 * word is capitalised.
 */
function senderAsHer(sender: Character, scene: string): string {
  const words = pronounsOf(sender)
  return [`${sender.firstName} ${sender.lastName}`, sender.firstName]
    .filter((name) => name.length > 2)
    .reduce(
      (text, name) =>
        text.replace(
          new RegExp(`\\b${escaped(name)}(['\u2019]s)?\\b`, 'gi'),
          (_said: string, owned: string | undefined, at: number, whole: string) => {
            const first = at === 0 || /[.!?]\s*$/.test(whole.slice(0, at))
            return owned
              ? first ? words.Their : words.their
              : first ? words.Them : words.them
          }
        ),
      scene
    )
}

/** Hair tags that name a length, texture or style rather than a colour. */
const NOT_HAIR_COLOURS: ReadonlySet<string> = new Set([
  ...['very_short', 'short', 'medium', 'long', 'very_long', 'absurdly_long'].map((length) => `${length}_hair`),
  ...['straight', 'wavy', 'curly', 'messy', 'spiked'].map((texture) => `${texture}_hair`),
  'drill_hair', 'parted_hair', 'multicolored_hair', 'two-tone_hair', 'streaked_hair', 'gradient_hair',
  'colored_inner_hair', 'floating_hair', 'wet_hair', 'big_hair'
])

/** Whether a tag names a hair colour, `dark_blue_hair` or `silver_hair` alike. */
function isHairColourTag(tag: string): boolean {
  return tag.endsWith('_hair') && tag.length > '_hair'.length && !NOT_HAIR_COLOURS.has(tag)
}

/** Hair tagged in two colours, kept out of a picture of two whose people are not. */
const TWO_TONE: readonly string[] = ['multicolored_hair', 'two-tone_hair']

/** Tags that say a picture holds one person, which a half seen over the whole picture drops. */
const SOLO_TAGS: ReadonlySet<string> = new Set(['solo', 'male_focus'])

/** Who a picture of these two holds, as a head count: `2girls`, `1girl, 1boy` or `2boys`. */
export function duoHeadCount(sender: Character, friend: Character): string[] {
  const boys = [sender, friend].filter((person) => genderOf(person) === 'male').length
  return boys === 0
    ? ['2girls', 'multiple_girls']
    : boys === 2
      ? ['2boys', 'multiple_boys']
      : ['1girl', '1boy']
}

/**
 * The face pass's own words: the eyes and what is worn over them, then what is on the face's own
 * skin, which a redraw left unsaid smoothed away: its tone, facial hair, marks and makeup, and the
 * earrings and piercings the crop around it takes in.
 */
const FACE_PASS_TAG =
  /(?:^|[_ ])eyes$|^heterochromia$|glasses|eyewear|^monocle$|^tan$|^tanlines$|[_ ]skin$|stubble|beard|mustache|goatee|freckles|^mole|(?:^|[_ ])scar(?:[_ ]|$)|facial[_ ]mark|lipstick|eyeshadow|eyeliner|^makeup$|eyelashes|earring|piercing/

/** The expressions a face pass keeps, beside the ones a caption of two is read for. */
const FACE_EXPRESSIONS: ReadonlySet<string> = new Set([
  ...DUO_EXPRESSIONS.flatMap(([, tags]) => tags),
  'blush',
  'seductive_smile',
  'light_smile',
  'frown',
  'surprised',
  'crying',
  'tears'
])

/**
 * One person's prompt cut down to their face, for the face pass of a photo of two: the quality
 * tags, their own subject alone, their eyes and any glasses, what is on the skin of their face,
 * and their expression. Hair, clothes, body and pose stay with the picture's own prompt; the pass
 * only redraws the face.
 */
export function faceHalfOf(half: string, person: Character): string {
  const own = genderOf(person) === 'male' ? ['1boy', 'solo', 'male_focus'] : ['1girl', 'solo']
  const face = half
    .split(/,\s*/)
    .map((tag) => tag.trim())
    .filter((tag) => {
      const bare = tag.replace(/^\(|:[\d.]+\)$/g, '').trim()
      return FACE_PASS_TAG.test(bare) || FACE_EXPRESSIONS.has(bare)
    })
  return [PHOTO_QUALITY, ...own, ...face].join(', ')
}

/** The scene's subject tags: the head count, then the adult tags for who is in it. */
function duoSubjects(sender: Character, friend: Character): string[] {
  const boys = [sender, friend].filter((person) => genderOf(person) === 'male').length
  return [
    ...duoHeadCount(sender, friend),
    ...(boys < 2 && boys > 0 ? ['mature_female'] : []),
    ...(boys > 0 ? ['mature_male'] : [])
  ]
}

/**
 * Takes names out of a scene moment: a name opening it goes, since the person's label is put in
 * front; one later in it becomes "her", "him" or "his", so "walking alongside April" keeps its sense.
 */
function stripSceneNames(value: string, people: readonly Character[]): string {
  const named: { name: string; male: boolean | null }[] = people.flatMap(person => {
    const male = genderOf(person) === 'male'
    return [`${person.firstName} ${person.lastName}`.trim(), person.firstName, person.lastName,
      ...(person.charId === SCENE_READER_KEY ? ['the reader'] : [])]
      .filter(name => name.length > 1).map(name => ({ name, male }))
  })
  // The reader out of frame is nobody the picture can point at, so the words go.
  if (!people.some(person => person.charId === SCENE_READER_KEY)) named.push({ name: 'the reader', male: null })
  named.sort((a, b) => b.name.length - a.name.length)
  const byName = new Map(named.map(one => [one.name.toLowerCase(), one.male]))
  // A name is matched as written, capital and all, so "a rose" or "may" stays a word; "the reader" in any case.
  const match = named.map(one => one.name === 'the reader' ? '[Tt]he [Rr]eader' : escaped(one.name)).join('|')
  return value.replace(new RegExp(`\\b(${match})(['’]s)?\\b`, 'g'), (_: string, name: string, possessive: string | undefined, at: number) => {
    const male = byName.get(name.toLowerCase())
    const before = value.slice(0, at), after = value.slice(at + name.length + (possessive?.length ?? 0))
    // After a time word a month still names the month.
    if (!possessive && /^(?:January|February|March|April|May|June|July|August|September|October|November|December)$/i.test(name) &&
      /\b(?:(?:in|on|since|until|by|early|late|last|next|this)\s+|mid-)$/i.test(before)) return name
    // After an article, or before another capitalised word, it is a place's name: "the Rose Garden".
    if (male !== null && (/\b(?:the|a|an)\s+$/i.test(before) || /^\s+[A-Z]/.test(after)) && !possessive) return name
    if (male == null || before.trim() === '') return ''
    return possessive ? (male ? 'his' : 'her') : (male ? 'him' : 'her')
  })
    .replace(/\s{2,}/g, ' ').replace(/\s+([,.;])/g, '$1').replace(/^\s*[,;]\s*/, '').trim().replace(/[.!?]+$/, '')
}

/** "In her everyday clothes": the clothes are drawn from her saved outfit, so the words add nothing. */
const EVERYDAY_CLOTHES = /,?\s*\bin (?:(?:his|her|their) )?everyday clothes\b,?/gi

export function scenePhotoSentence(shot: ScenePhotoShot, id: string, people: readonly Character[]): string {
  return stripSceneNames((shot.people.find(moment => moment.key === id)?.description ?? '').replace(EVERYDAY_CLOTHES, ' '), people)
}

/**
 * What each person's clothes are chosen from: the shared place and their own action, so one
 * person's words never dress another. An older aftermath photo, one moment for everybody, has none.
 */
export function sceneWardrobeTexts(shot: ScenePhotoShot | undefined, people: readonly Character[]): string[] | undefined {
  if (!shot || (shot.framing && !shot.place)) return
  const place = stripSceneNames(shot.place ?? '', people)
  return people.map(person => `${place} ${scenePhotoSentence(shot, person.charId, people)}`.trim())
}

/** Each group position as the prompt opens a person with it. */
const POSITION_WORDS: Record<ScenePosition, string> = {
  left: 'On the left',
  middle: 'In the middle',
  right: 'On the right',
  'far left': 'On the far left',
  'left of centre': 'Left of centre',
  'right of centre': 'Right of centre',
  'far right': 'On the far right',
  'in front': 'In front, close to the viewer',
  behind: 'Behind',
  'on top': 'On top',
  underneath: 'Underneath'
}

/** The opening that puts a labelled person at their place: "On the left, the girl with black hair". */
const POSITIONED = new RegExp(`(?:^|[.!?]\\s+)((?:${Object.values(POSITION_WORDS).map(escaped).join('|')}), )`)

const COUNT_WORDS = ['', 'one', 'two', 'three', 'four']

/** How much of everyone a frame shows, said plainly; shoes and the floor go unsaid, as Anima drew loose shoes. */
const FRAME_WORDS: Record<SceneFrame, { group: string; solo: string; anima: string; sdxl: string }> = {
  'upper body': { group: 'A close shot, with everyone seen from the chest up', solo: 'A close shot, seen from the chest up', anima: 'upper body', sdxl: 'upper body' },
  'waist up': { group: 'A medium shot, with everyone seen from the waist up', solo: 'A medium shot, seen from the waist up', anima: 'cowboy shot', sdxl: 'cowboy shot' },
  'full body': { group: 'A wide shot, with everyone seen from head to feet', solo: 'A wide shot, seen from head to feet', anima: 'full body', sdxl: 'full body' }
}

/** "The camera" said where people look is the viewer: said of a camera, one was drawn. */
function lookedAt(value: string, people: readonly Character[], taking = false): string {
  return towardViewer(stripSceneNames(value, people), taking)
}

/**
 * Where someone looks, with no camera in it. The one taking a selfie looks at the viewer through
 * their own phone; anyone else's own phone stays a phone, and their own camera or lens their hands.
 * A device not placed somewhere becomes the viewer.
 */
function towardViewer(value: string, taking = false): string {
  return value
    .replace(/\b(?:her|his|their|my|your) (?:phone|camera|lens)(?: screen)?\b/gi, own => taking ? 'the viewer' : own)
    .replace(/\b(her|his|their|my|your) (?:camera|lens)(?: screen)?\b/gi, '$1 hands')
    .replace(/(?<!['’]s |\b(?:her|his|their|my|your) )\b(?:the |a )?(?:camera|lens|phone) screen\b/gi, 'the screen')
    .replace(/(?<!['’]s |\b(?:her|his|their|my|your) )\b(?:the |a )?(?:camera|lens|phone)\b(?!\s+(?:on|in|at|by|near|under|over|beside|behind|next to|from|of|with)\b)/giu, 'the viewer')
}

/** Eyes closed, said as where someone looks: they look at nothing. */
const EYES_CLOSED = /\b(?:eyes? (?:are |is )?closed|closes? (?:her|his|their) eyes|nothing(?! in particular)|asleep)\b/i

/** Whether a moment looks at the viewer. */
function atTheViewer(moment: ScenePhotoMoment): boolean {
  return /\bviewer\b/i.test(towardViewer(moment.lookingAt ?? ''))
}

/**
 * A person's action said from their label: "The girl with black hair lines up a shot". Led by
 * their label rather than she or he, a gesture stays on the person it belongs to.
 */
function labelled(label: string, action: string): string {
  const pronoun = /^(?:she|he|they)\s+/i
  if (pronoun.test(action)) return `The ${label} ${action.replace(pronoun, '')}`
  if (/^\w+ing\b/.test(action)) return `The ${label} is ${action.charAt(0).toLowerCase()}${action.slice(1)}`
  return `The ${label} ${action.charAt(0).toLowerCase()}${action.slice(1)}`
}

/** The line a scene photo closes on, by how it was taken. */
function shotClosing(shot: ScenePhotoShot): string {
  if (shot.shot === 'selfie') return 'A selfie taken at arm\'s length'
  return !shot.framing && (shot.shot === undefined || shot.shot === 'candid') ? 'Candid, mid-action' : ''
}

/**
 * A placed group, one person after another: the one close to the viewer, the row from left to
 * right, then anyone on top, underneath or behind. Each is their place and label, anything they
 * hold, what they do and where they look. The head count, the frame and the main action go first.
 * Every line says what is drawn, since a "not" or "only" in a prompt is read as the thing itself.
 */
function placedGroupText(shot: ScenePhotoShot, people: readonly Character[], labels: readonly string[]): string {
  const at = (key: string) => POSITION_ORDER.indexOf(shot.people.find(one => one.key === key)!.position!)
  const order = people.map((person, index) => ({ person, label: labels[index] }))
    .sort((a, b) => at(a.person.charId) - at(b.person.charId))
  const girls = people.filter(person => personWord(person) === 'girl').length
  const boys = people.length - girls
  const count = `${COUNT_WORDS[people.length].replace(/^./, c => c.toUpperCase())} people: ${
    [girls && `${COUNT_WORDS[girls]} ${girls === 1 ? 'girl' : 'girls'}`, boys && `${COUNT_WORDS[boys]} ${boys === 1 ? 'boy' : 'boys'}`]
      .filter(Boolean).join(' and ')}`
  const posed = shot.shot === 'posed'
  const focus = shot.focus
  const lead = focus?.key ? order.find(one => one.person.charId === focus.key) : undefined
  // An older photo says where everyone looks once.
  const looking = focus?.lookingAt
    ? lookedAt(focus.lookingAt, people, shot.shot === 'selfie' && focus.key === shot.poster) : ''
  const focusLine = posed ? 'Everyone is looking at the viewer'
    : lead && focus?.doing
      ? `The ${lead.label} is ${stripSceneNames(focus.doing, people)}${looking ? `; the others are looking at ${looking}` : ''}`
      : looking ? `Everyone is looking at ${looking}` : ''
  const blocks = order.map(({ person, label }) => {
    const moment = shot.people.find(one => one.key === person.charId)!
    const holding = heldBy(shot, moment, people)
    // A photo saved before posters were named says each person as she or he, as it was drawn.
    if (!namesPoster(shot)) {
      const pronoun = genderOf(person) === 'male' ? 'He' : 'She'
      const action = scenePhotoSentence(shot, person.charId, people)
      const said = /^(?:she|he|they)\b/i.test(action) ? raised(action)
        : /^\w+ing\b/.test(action) ? `${pronoun} is ${action.charAt(0).toLowerCase()}${action.slice(1)}`
          : `${pronoun} ${action.charAt(0).toLowerCase()}${action.slice(1)}`
      return [`${POSITION_WORDS[moment.position!]}, the ${label}`, ...(holding ? [`${pronoun} holds ${holding}`] : []), said].join('. ')
    }
    const taking = shot.shot === 'selfie' && person.charId === shot.poster
    const closed = !posed && EYES_CLOSED.test(moment.lookingAt ?? '')
    const looks = !posed && !closed && moment.lookingAt ? lookedAt(moment.lookingAt, people, taking) : ''
    // Empty hands go unsaid: the action says what they do.
    return [
      `${POSITION_WORDS[moment.position!]}, the ${label}`,
      ...(holding ? [`The ${label} holds ${holding}`] : []),
      labelled(label, scenePhotoSentence(shot, person.charId, people)),
      ...(taking ? [`The ${label} reaches one arm toward the viewer`] : []),
      ...(looks ? [`The ${label} is looking at ${looks}`] : []),
      ...(closed ? [`The ${label} has ${genderOf(person) === 'male' ? 'his' : 'her'} eyes closed`] : [])
    ].join('. ')
  })
  const frame = shot.frame ? FRAME_WORDS[shot.frame].group : ''
  return [stripSceneNames(shot.place ?? '', people), count, frame, focusLine, ...blocks, shotClosing(shot)]
    .filter(Boolean).join('. ')
}

/** Whether a photo names its poster, as every one since shots and places does. */
function namesPoster(shot: ScenePhotoShot): boolean {
  return shot.poster !== undefined
}

/**
 * What someone holds, said plainly; a phone or camera in a selfie taker's hand goes, as their arm
 * reaching toward the viewer is the selfie.
 */
function heldBy(shot: ScenePhotoShot, moment: ScenePhotoMoment | undefined, people: readonly Character[]): string {
  if (!moment?.holding) return ''
  const taking = shot.shot === 'selfie' && moment.key === shot.poster
  return taking && /\b(?:phone|smartphone|cellphone|camera)\b/i.test(moment.holding) ? '' : stripSceneNames(moment.holding, people)
}

/** One person's moment beyond the action: what they hold and where they look. */
function momentExtras(shot: ScenePhotoShot, moment: ScenePhotoMoment | undefined, people: readonly Character[], posed: boolean): string[] {
  if (!moment) return []
  const held = heldBy(shot, moment, people)
  const holding = held ? `Holding ${held}` : ''
  const looks = posed ? 'Looking at the viewer'
    : EYES_CLOSED.test(moment.lookingAt ?? '') ? 'Eyes closed'
      : moment.lookingAt
        ? `Looking at ${lookedAt(moment.lookingAt, people, shot.shot === 'selfie' && moment.key === shot.poster)}` : ''
  return [holding, looks].filter(Boolean)
}

/** Describes scene participants in the same order the render names them. */
export function scenePhotoText(shot: ScenePhotoShot, people: readonly Character[]): string {
  // An older aftermath photo is one moment, already said of everybody in it.
  if (shot.framing && !shot.place) return stripSceneNames(shot.people[0]?.description ?? '', people)
  const anima = shot.engine === 'anima'
  const place = stripSceneNames(shot.place ?? '', people)
  const posed = shot.shot === 'posed'
  if (anima && people.length > 1 && shot.people.length === people.length &&
    shot.people.every(one => one.position)) return placedGroupText(shot, people, photoPersonLabels(people))
  const labels = photoPersonLabels(people)
  if (anima && people.length > 1) {
    const descriptions = people.map((person, index) => {
      const clean = scenePhotoSentence(shot, person.charId, people)
      return namesPoster(shot) ? labelled(labels[index], clean)
        : `The ${labels[index]} ${clean.charAt(0).toLowerCase()}${clean.slice(1)}`
    })
    return [place, shot.frame ? FRAME_WORDS[shot.frame].group : '', ...descriptions, shotClosing(shot)].filter(Boolean).join('. ')
  }
  if (people.length === 1) {
    const [person] = people
    const moment = shot.people.find(one => one.key === person.charId)
    return [
      place,
      ...(anima && shot.frame ? [FRAME_WORDS[shot.frame].solo] : []),
      scenePhotoSentence(shot, person.charId, people),
      ...momentExtras(shot, moment, people, posed),
      ...(shot.shot === 'selfie' ? ['A selfie taken at arm\'s length'] : []),
      ...(anima && !shot.framing && (shot.shot === undefined || shot.shot === 'candid') ? ['Candid, mid-action'] : []),
      ...(!anima && shot.frame ? [FRAME_WORDS[shot.frame].sdxl] : [])
    ].filter(Boolean).join('. ')
  }
  // An SDXL pair: the place for the whole picture; each half says its own, and the frame is a tag.
  if (shot.poster !== undefined || shot.place) {
    return [
      place,
      ...(posed ? ['both looking at the viewer'] : []),
      ...(shot.shot === 'selfie' ? ['selfie'] : [])
    ].filter(Boolean).join(', ')
  }
  return people.map(person => scenePhotoSentence(shot, person.charId, people)).join('. ')
}

/** Anima's own tags for how a scene photo is framed and taken, and the crops a full-body shot is kept from. */
export function sceneShotTags(shot: ScenePhotoShot | undefined, pictured: number): { positive: string[]; negative: string[] } {
  if (!shot || (shot.framing && !shot.place)) return { positive: [], negative: [] }
  const looking = pictured === 1 && (shot.shot === 'posed' || shot.shot === 'selfie' || shot.people.every(atTheViewer))
  return {
    positive: [
      ...(shot.frame ? [FRAME_WORDS[shot.frame].anima] : []),
      ...(shot.shot === 'selfie' ? ['selfie'] : []),
      ...(looking ? ['looking at viewer'] : [])
    ],
    negative: [
      ...(shot.frame === 'full body' ? ['cropped', 'upper body', 'close-up'] : []),
      // Only a mirror selfie shows the phone, in the mirror.
      ...(shot.shot === 'selfie' && !/\bmirror\b/i.test([shot.place, ...shot.people.map(one => one.description)].join(' '))
        ? ['phone', 'cellphone', 'smartphone', 'holding phone'] : [])
    ]
  }
}

/** The two halves of an SDXL pair, left then right: by their places where they have them. */
export function duoOrder<T extends { charId: string }>(shot: ScenePhotoShot | undefined, pair: readonly [T, T]): [T, T] {
  const [a, b] = pair
  const right = shot?.people.find(one => one.position === 'right')?.key
  return right === a.charId && shot?.people.find(one => one.key === b.charId)?.position === 'left' ? [b, a] : [a, b]
}

/** What each half of a newer SDXL pair is drawn with: its own action and look, what it holds, and who takes a selfie. */
export interface DuoParts {
  individual: [string, string]
  holding: [string, string]
  taker?: 0 | 1
  frame?: Framing
  shot?: ScenePhotoShot['shot']
  /** What each half's clothes are chosen from. */
  dressedBy?: [string, string]
}

/** How each frame is cropped on SDXL: as the framing that draws `upper_body`, `cowboy_shot` or `full_body`. */
const SDXL_FRAMING: Record<SceneFrame, Framing> = { 'upper body': 'waist', 'waist up': 'knees', 'full body': 'full' }

/**
 * Each half's own words for a scene or aftermath pair that says each person's action: an older
 * scene photo of two answers undefined and is drawn from its two sentences as before.
 */
export function sceneDuoParts(shot: ScenePhotoShot | undefined, left: Character, right: Character): DuoParts | undefined {
  if (!shot || (shot.poster === undefined && !shot.place)) return
  const people = [left, right]
  const posed = shot.shot === 'posed'
  const half = (person: Character): string => {
    const moment = shot.people.find(one => one.key === person.charId)
    const looks = posed ? 'looking at viewer'
      : EYES_CLOSED.test(moment?.lookingAt ?? '') ? 'closed_eyes'
        : moment?.lookingAt
          ? `looking at ${lookedAt(moment.lookingAt, people, shot.shot === 'selfie' && person.charId === shot.poster)}` : ''
    return [scenePhotoSentence(shot, person.charId, people), looks].filter(Boolean).join(', ')
  }
  const held = (person: Character): string => {
    const holding = heldBy(shot, shot.people.find(one => one.key === person.charId), people)
    return holding ? `(holding ${holding}:1.3)` : ''
  }
  const taker = shot.shot === 'selfie' ? people.findIndex(person => person.charId === shot.poster) : -1
  const dressedBy = sceneWardrobeTexts(shot, people)
  return {
    ...(dressedBy ? { dressedBy: [dressedBy[0], dressedBy[1]] as [string, string] } : {}),
    individual: [half(left), half(right)],
    holding: [held(left), held(right)],
    ...(taker === 0 || taker === 1 ? { taker } : {}),
    ...(shot.frame ? { frame: SDXL_FRAMING[shot.frame] } : {}),
    ...(shot.shot ? { shot: shot.shot } : {})
  }
}

/** What keeps the act itself out of a picture; an explicit aftermath photo may show it. */
const ACT_BANS = new Set(['sex', 'hetero', 'penis'])

/**
 * An aftermath photo's own tags: one from the reader's eyes says so, and an explicit one no longer
 * bars the act itself. Every other picture keeps its prompts as built.
 */
export function withAftermathTags<T extends { negative: string }>(
  prompts: T, shot: ScenePhotoShot | undefined, tier: string
): T {
  if (!shot?.framing) return prompts
  const next: T & { positive?: string } = { ...prompts }
  if (shot.framing === 'pov' && typeof next.positive === 'string') next.positive = `${next.positive.replace(/[\s.,]+$/, '')}, pov`
  if (tier === 'explicit') {
    next.negative = next.negative.split(',').map(tag => tag.trim())
      .filter(tag => tag && !ACT_BANS.has(animaTag(tag).toLowerCase())).join(', ')
  }
  return next
}

/** Builds ppm prompts with each person's tags held to their own side by an attention mask. */
export function buildDuoPhotoPrompt(
  sender: Character,
  friend: Character,
  tier: PhotoTier,
  photoPrompt: string,
  _couple: PhotoCouple = 'ppm',
  individual?: readonly [string, string],
  fixedOutfitId?: string,
  close = false,
  parts?: Pick<DuoParts, 'holding' | 'taker' | 'frame' | 'shot' | 'dressedBy'>
): DuoPhotoPrompts {
  const named = withoutNames(
    sender,
    senderAsHer(sender, friendAsFriend(friend, photoPrompt.trim(), sender))
  )
  // Each half draws one face, so two faces brought together bleed into each other: no kiss or cheek to cheek.
  const plain = shopNotDrink(drinkNotLiquid(plainColours(named)))
  const scene = withoutTouching(plain)
  const text = photoRuleText(scene)
  const bare = tier === 'explicit'

  const pose = photoPose(scene, tier, genderOf(sender))
  const posture = pose.tags.filter((tag) => DUO_POSTURE.has(tag))
  // Selfies: the phone is the taker's, and only their half reaches for it. A pair's selfie is
  // always at arm's length.
  const taker = parts?.taker ?? 0
  const mirror = parts?.taker === undefined && isMirrorSelfie(text)
  const selfie = parts?.taker !== undefined || says(text, 'selfie') || mirror
  const lying = posture.includes('lying')
  const armOut = selfie && !mirror && !lying
  const framing = duoFraming(text, armOut, posture, parts?.frame)
  const holds = mirror
    ? ['holding_phone']
    : armOut
      ? ['selfie', '(outstretched_arm:1.3)', 'foreshortening']
      : []
  const phoneNegative =
    selfie && !mirror ? ['phone', 'cellphone', 'smartphone', 'holding_phone'] : []

  const shared = [...framing.tags]
  const faces = duoExpressions(photoRuleText(text))
  const half = (person: Character, index: 0 | 1, face: readonly string[], hand: readonly string[]) => {
    // An action that brings their faces together is left out, and the half draws the shared words.
    const own = individual?.[index] && !FACE_CONTACT.test(individual[index]) ? individual[index] : undefined
    if (!own) return duoHalf(person, tier, scene, framing.framing, posture, [...face, ...shared, ...hand])
    const ownPose = photoPose(own, tier, genderOf(person)).tags
    const ownPosture = ownPose.filter(tag => DUO_POSTURE.has(tag))
    return duoHalf(person, tier, own, framing.framing, ownPosture,
      [...ownPose.filter(tag => !DUO_POSTURE.has(tag)), ...shared, ...hand, own],
      person.charId === fixedOutfitId ? person.outfit : undefined,
      // Clothes are chosen from the shared place and this person's own action.
      parts?.dressedBy?.[index] ?? own)
  }
  // What each holds goes in their own half, weighted, so it stays in their hand.
  const hands = (index: 0 | 1): string[] => [
    ...(taker === index ? holds : []),
    ...(parts?.holding[index] ? [parts.holding[index]] : [])
  ]
  const left = half(sender, 0, faces.left, hands(0))
  const right = half(friend, 1, faces.right, hands(1))
  const dressedScene = withoutOutfitName(scene, [...left.names, ...right.names])
  // A selfie lying down did not hold for two, so it is said as the photo it is drawn as.
  const sentence = lookingAtViewer(
    withoutWhoTookIt(
      withoutCameraHold(lying ? dressedScene.replace(/\bselfie\b/gi, 'photo') : dressedScene)
    )
  )
    // "in her room" is a place, even when a clothing clause follows it.
    .replace(WORN_CLAUSE, (clause) => (describesClothing(clause) ? '' : clause))
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;])/g, '$1')
    .replace(/[.!?]+$/, '')

  const sceneTags = [
    `${PHOTO_QUALITY}, ${duoSubjects(sender, friend).join(', ')}, depth_of_field`,
    sentence,
    // Only a pose stands them level; a candid one may bend or sit. A pair lying together after the
    // night is side by side, at whatever height.
    ...(close ? (parts ? ['side by side'] : [])
      : ['side by side', ...framing.scene.filter(word => word !== 'same height' || !parts?.shot || parts.shot === 'posed')]),
    ...(mirror ? ['mirror'] : []),
    ...shared
  ]

  const worn = `${scene} ${left.worn} ${right.worn}`
  const negative = [
    PHOTO_NEGATIVE.replace('__PEOPLE__', peopleNegative([sender, friend], bare)),
    ...(genderOf(sender) === 'female' && genderOf(friend) === 'female' ? ['3girls'] : []),
    // One's colour bled into the other's ends as a streak; kept off unless either is tagged so.
    ...TWO_TONE.filter((tag) => ![sender, friend].some((one) => photoAppearance(one).includes(tag))),
    ...(bare
      ? []
      : dressedNegative(
          worn.toLowerCase().replace(/_/g, ' '),
          tier === 'everyday',
          genderOf(sender) === 'male' || genderOf(friend) === 'male'
        )),
    ...SPILL_NEGATIVE.filter(([, said]) => !said.test(text)).map(([tag]) => tag),
    ...phoneNegative,
    ...APART_NEGATIVE,
    ...(mirror || saysAny(text, ['camera']) ? [] : ['camera']),
    ...new Set(
      [sender, friend]
        .filter((one) => genderOf(one) === 'female' || genderOf(sender) === genderOf(friend))
        .flatMap(bodyNegative)
    )
  ].join(', ')

  return {
    scene: sceneTags.filter((part) => part.length > 0).join(', '),
    left: uniqueTags(left.prompt),
    right: uniqueTags(right.prompt),
    negative
  }
}

/** Keeps the first of any tag a half repeats, as framing and the sentence's own pose can both add one. */
function uniqueTags(prompt: string): string {
  const seen = new Set<string>()
  return prompt.split(', ').filter(tag => {
    const key = tag.trim().toLowerCase()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  }).join(', ')
}

/** The share of solo photos drawn wide where the shot fits either shape. */
const SOLO_WIDE_SHARE = 0.5

/**
 * The shape a new solo photo is drawn in, read off its finished prompt: a standing full-body shot
 * or a standing mirror selfie stays portrait, anything else is wide on half the rolls.
 */
export function soloOrientationOf(positive: string, roll: number): PhotoOrientation {
  const tags = new Set(positive.split(/,\s*/).map((tag) => tag.trim()))
  const standingTall = tags.has('standing') && (tags.has('full_body') || tags.has('mirror'))
  return !standingTall && roll < SOLO_WIDE_SHARE ? 'wide' : 'portrait'
}

const ANIMA_QUALITY =
  'masterpiece, best quality, score_9, score_8, score_7, year 2025, newest, highres, absurdres, very aesthetic'

const ANIMA_NEGATIVE =
  'worst quality, low quality, early, old, score_1, score_2, score_3, cartoon, graphic, painting, crayon, graphite, abstract, glitch, deformed, mutated, ugly, disfigured, long body, bad anatomy, bad hands, extra digits, fewer digits, multiple views, english text, speech bubble, artist name, watermark, signature, censor'

const ANIMA_ANGLE_TAGS = /^(?:standing|from_(?:above|below|behind|side)|profile|side_view|rear_view|mirror|looking_back)$/

function animaTag(tag: string): string {
  return tag.replace(/^\((.*):[-+]?(?:\d+(?:\.\d+)?|\.\d+)\)$/, '$1').replace(/_/g, ' ').trim()
}

/**
 * A person's look as Anima tags. A bare "tan" says skin, and a look with no skin tone gets fair
 * skin, since the model otherwise picks one at random or takes another person's in a group.
 */
function animaLook(person: Character): string[] {
  const subjects = photoSubject(person).map(animaTag)
  const look = photoAppearance(person).map(animaTag)
    .filter(tag => tag && !subjects.includes(tag) && !/^(?:semi\s*r+ealism|solo|male focus)$/i.test(tag))
    .map(tag => /^(?:tan|tanned)$/i.test(tag) ? 'tan skin' : tag)
  return look.some(tag => /skin/i.test(tag)) ? look : [...look, 'fair skin']
}

/**
 * Her hand's gesture as its tag, "flipping off" as `middle_finger`: the words alone were drawn as
 * nothing in particular. Only for one person, whose prompt it cannot spill from.
 */
function animaGestureTags(person: Character, tier: PhotoTier, scene: string): string[] {
  return photoPose(scene, tier, genderOf(person)).tags
    .map(tag => tag.replace(/^\((.*):[\d.]+\)$/, '$1'))
    .filter(tag => FREE_HAND_TAGS.has(tag))
}

/** A look, a wave or a gesture made at the camera or lens: said of the camera, one was drawn in her hand. */
const AT_CAMERA = /\b(at|to|towards|toward|into|for|off)\s+the\s+(?:camera|lens)\b/gi

export function animaFramingTags(person: Character, tier: PhotoTier, scene: string): string[] {
  const { tags } = photoPose(scene, tier, genderOf(person))
  return tags.filter(tag => FRAMING_TAGS.has(tag) || ANIMA_ANGLE_TAGS.test(tag))
}

/** What a person is, said in a group's sentence and on their look. */
function personWord(person: Character): 'girl' | 'boy' {
  return genderOf(person) === 'male' ? 'boy' : 'girl'
}

/** A hair colour tag's colour, `dark_black_hair` as "black", or null where it is not one. */
function hairColourOf(tag: string, shade: boolean): string | null {
  const plain = tag.replace(/^\((.*):[\d.]+\)$/, '$1').trim().replace(/ /g, '_').toLowerCase()
  if (!isHairColourTag(plain)) return null
  const colour = plain.slice(0, -'_hair'.length)
  return (shade ? colour : colour.replace(/^(?:light|dark)_/, '')).replace(/_/g, ' ')
}

/** A hair length tag's length, `long_hair` as "long", or null where it is not one. */
function hairLengthOf(tag: string): string | null {
  const plain = tag.replace(/^\((.*):[\d.]+\)$/, '$1').trim().replace(/ /g, '_').toLowerCase()
  const length = /^(very_short|short|medium|long|very_long)_hair$/.exec(plain)
  return length ? length[1].replace(/_/g, ' ') : null
}

/**
 * What tells each person in a group photo apart, for the brief and the prompt alike: "girl with
 * black hair". Where two of a group share one, the shade is said ("light brown", "dark brown"),
 * then the length; past that they are told apart by count, "first girl with black hair".
 */
export function photoPersonLabels(people: readonly Character[]): string[] {
  const tags = people.map(person => person.baseAppearance ?? [])
  const build = (person: Character, index: number, shade: boolean, length: boolean): string => {
    const colour = tags[index].map(tag => hairColourOf(tag, shade)).find(Boolean)
    const long = length ? tags[index].map(hairLengthOf).find(Boolean) : null
    const hair = [long, colour].filter(Boolean).join(' ')
    return hair ? `${personWord(person)} with ${hair} hair` : personWord(person)
  }
  const clash = (labels: string[], index: number): boolean =>
    labels.some((label, other) => other !== index && label === labels[index])
  let labels = people.map((person, index) => build(person, index, false, false))
  labels = labels.map((label, index) => clash(labels, index) ? build(people[index], index, true, false) : label)
  labels = labels.map((label, index) => clash(labels, index) ? build(people[index], index, true, true) : label)
  const ordinals = ['first', 'second', 'third', 'fourth']
  return labels.map((label, index) => {
    if (!clash(labels, index)) return label
    const nth = labels.slice(0, index).filter(other => other === label).length
    return `${ordinals[nth] ?? `${nth + 1}th`} ${label}`
  })
}

/**
 * A group photo's words with one person's own parts taken out: from each mention of their label
 * to the next person's label or the end of the sentence. What is left is the shared setting and
 * everyone else, for judging what the others are shown in.
 */
export function withoutPersonParts(text: string, label: string, otherLabels: readonly string[]): string {
  const lower = text.toLowerCase()
  const escape = (value: string) => value.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let own = new RegExp(`\\b${escape(label)}\\b`, 'g')
  const others = otherLabels.map(other => new RegExp(`\\b${escape(other)}\\b`, 'g'))
  // SDXL calls them "her" and "her friend". Keep the shared setting outside their parts.
  const friend = /\b(?:her|his|their) friend\b/g
  if (others.length && friend.test(lower) && !others.some(pattern => pattern.test(lower))) {
    others.push(friend)
    if (lower.search(own) < 0) {
      own = /(?:^|(?<=[.!?:] |while |of ))(?:she|he|her|him)\b(?! friend\b)|(?<=, )(?:her|him) (?=\w+ing\b)/g
    }
  }
  let rest = ''
  let from = 0
  for (const found of lower.matchAll(own)) {
    const start = found.index ?? 0
    if (start < from) continue
    const after = start + found[0].length
    const ends = [/[.!?](?:\s|$)/g, ...others].map(pattern => {
      pattern.lastIndex = after
      return pattern.exec(lower)?.index ?? lower.length
    })
    rest += lower.slice(from, start)
    from = Math.min(...ends)
  }
  return rest + lower.slice(from)
}

/** What a picture's undressing says of a person rather than of something they wear. */
const ANIMA_STATE_TAG =
  /nude|undress|^bare |barefoot|breasts out|bottomless|topless|uncensored|pull|aside|lift|cleavage|navel|thighs|midriff|no panties|exposed/

const NAKED_SHEET = /^naked[ _]sheet$/

/**
 * One person as the picture shows them: who they are, their look, what they wear and how much of
 * it, as one run of words that their own action follows.
 */
function animaPerson(person: Character, worn: readonly string[], article: 'a' | 'A'): string {
  // A sheet over someone bare is where they lie, not a garment: worn, it is drawn as a dress.
  const sheet = worn.some(tag => NAKED_SHEET.test(tag))
  const kept = worn.filter(tag => !NAKED_SHEET.test(tag))
  const clothes = kept.filter(tag => !ANIMA_STATE_TAG.test(tag))
  const state = [...kept.filter(tag => ANIMA_STATE_TAG.test(tag)), ...(sheet ? ['covered by a bedsheet'] : [])]
  return [
    `${article} ${personWord(person)} with ${animaLook(person).join(', ')}`,
    ...(clothes.length ? [`wearing ${clothes.join(', ')}`] : []),
    ...state
  ].join(', ')
}

/** A sentence's first letter raised, for a person put at its start. */
function raised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Seated at a table, which hides what is worn below the waist as a waist-up shot would. */
const AT_TABLE = /\b(?:sit|sits|sitting|seated)\b[^.]*\b(?:at|around)\b[^.]*\btable\b/i

/** How many of each a group is not: the counts either side of its own, and the other sex where it has none. */
function animaCountBans(girls: number, boys: number, bare: boolean): string[] {
  const either = (count: number, word: 'girl' | 'boy'): string[] => count === 0
    ? [`1${word}`, `multiple ${word}s`]
    : [`${count + 1}${word}s`, ...(count === 1 ? [`multiple ${word}s`] : count > 2 ? [`${count - 1}${word}s`] : [])]
  return [
    ...either(girls, 'girl'),
    ...either(boys, 'boy'),
    ...(girls && boys ? [] : ['hetero']),
    ...(!bare || boys === 0 ? ['penis'] : []),
    'sex'
  ]
}

/**
 * The Anima prompt for a photo of one person or a group of up to four. Each person is one run of
 * words: who they are, their look and what they wear, then what they are doing, so the model keeps
 * each person's look on them. A group's scene names each person by the label
 * {@link photoPersonLabels} gives them; each label's first mention becomes the whole person, and
 * anyone the scene leaves out is said after it.
 */
export function buildAnimaPhotoPrompt(
  people: readonly [Character, ...Character[]],
  tier: PhotoTier,
  scene: string,
  fixedOutfitId?: string,
  ownOutfits = false,
  shotTags: { positive: readonly string[]; negative: readonly string[] } = { positive: [], negative: [] },
  dressedBy?: readonly string[]
): PhotoPrompts {
  const [first] = people
  const solo = people.length === 1
  const bare = tier === 'explicit'
  const boys = people.filter(person => genderOf(person) === 'male').length
  const girls = people.length - boys
  const headCount = [
    ...(girls ? [girls === 1 ? '1girl' : `${girls}girls`] : []),
    ...(boys ? [boys === 1 ? '1boy' : `${boys}boys`] : []),
    ...(girls > 1 ? ['multiple girls'] : []),
    ...(boys > 1 ? ['multiple boys'] : []),
    ...(solo ? ['solo'] : [])
  ]
  const plain = shopNotDrink(drinkNotLiquid(plainColours(scene.trim())))
  const pose = photoPose(plain, tier, genderOf(first))
  const framing = framingOf(plain) ?? framingInTags(pose.tags) ?? (AT_TABLE.test(plain) ? 'waist' : null)
  // A scene photo's actions say what people do; their clothes are their own outfits.
  const dressed = !ownOutfits && describesClothing(plain)
  // Each person's clothes for the tier, chosen from their own words where a scene gives them,
  // cut to what the framing shows, or what an explicit photo leaves on.
  const outfits = people.map((person, index) => {
    const own = dressedBy?.[index]
    const text = own === undefined ? plain : shopNotDrink(drinkNotLiquid(plainColours(own)))
    return wardrobeForPhoto(person, tier, text, own === undefined ? dressed : !ownOutfits && describesClothing(text),
      framing, person.charId === fixedOutfitId ? person.outfit : undefined)
  })
  const worn = outfits.map(outfit => outfit.tags.map(animaTag).filter(Boolean))
  // The sentence no longer names an outfit the words now spell out, and loses its full stop so
  // what follows it reads on.
  const described = withoutOutfitName(plain, outfits.flatMap(outfit => outfit.names))
    .replace(/\s{2,}/g, ' ').replace(/\s+([,.;])/g, '$1').trim().replace(/[.!?]+$/, '')
    .replace(AT_CAMERA, '$1 the viewer')
  const atViewer = new RegExp(AT_CAMERA.source, 'i').test(plain)

  let subject: string
  if (solo) {
    // Her name opening the scene is her: the scene goes on from her look.
    const names = [`${first.firstName} ${first.lastName}`, first.firstName].filter(name => name.trim().length > 2)
    const opening = names.map(name => new RegExp(`^${escaped(name)}(?:['’]s)?\\s+`, 'i')).find(name => name.test(described))
    const rest = senderAsHer(first, opening ? described.replace(opening, '') : described)
    const her = animaPerson(first, worn[0], 'A')
    const framed = [
      ...animaGestureTags(first, tier, plain),
      ...(atViewer ? ['looking at viewer'] : []),
      ...animaFramingTags(first, tier, plain)
    ].map(animaTag)
    subject = [opening ? `${her}, ${rest}` : `${her}. ${raised(rest)}`, ...framed].join(', ')
  } else {
    const labels = photoPersonLabels(people)
    let text = described
    const unsaid: string[] = []
    people.forEach((person, index) => {
      // A bare "girl" never takes the start of another's "girl with black hair".
      const label = `${escaped(labels[index])}\\b${labels[index].includes(' with ') ? '' : '(?!\\s+with\\s+[\\w\\s-]*?\\bhair\\b)'}`
      // A placed person is whole where their place opens them, past any earlier mention.
      const placed = new RegExp(`${POSITIONED.source}the ${label}`).exec(text)
      if (placed) {
        const at = placed.index + placed[0].length - `the ${labels[index]}`.length
        text = `${text.slice(0, at)}${animaPerson(person, worn[index], 'a')}${text.slice(at + `the ${labels[index]}`.length)}`
        return
      }
      const said = new RegExp(`(^|[.!?]\\s+)?\\bthe ${label}`, 'i')
      const match = said.exec(text)
      if (!match) {
        unsaid.push(raised(animaPerson(person, worn[index], 'A')))
        return
      }
      const opens = match.index === 0 || match[1] !== undefined
      const whole = animaPerson(person, worn[index], opens ? 'A' : 'a')
      text = `${text.slice(0, match.index)}${match[1] ?? ''}${whole},${text.slice(match.index + match[0].length)}`
    })
    subject = [raised(text), ...unsaid].join('. ') + '.'
  }
  const positive = [ANIMA_QUALITY, ...(bare ? ['explicit'] : []), ...headCount, ...shotTags.positive, subject]
    .filter(Boolean).join(', ')

  const text = photoRuleText(scene)
  const looks = people.map((person, index) => [...animaLook(person), ...worn[index]])
  const lookText = `${text} ${looks.flat().join(' ')}`.toLowerCase()
  const deviceBans = photoPose(scene, tier, genderOf(first)).negative
    .filter(tag => /phone|camera/.test(tag))
  if (!solo && says(text, 'selfie') && !isMirrorSelfie(text)) {
    deviceBans.push('phone', 'cellphone', 'smartphone', 'holding_phone')
  }
  // A tag someone in the picture is drawn with stays out of the negative prompt they all share,
  // a word of it as much as the tag: "flower" against her flower hairclip.
  const shown = ` ${looks.flat().join(' , ')} `.toLowerCase()
  const drawn = (tag: string): boolean => shown.includes(` ${tag.toLowerCase()} `) ||
    new RegExp(`\\b${escaped(tag.toLowerCase())}\\b`).test(shown)
  const countBans = solo
    ? peopleNegative(people, bare).split(', ').map(animaTag).filter(tag => !headCount.includes(tag))
    : animaCountBans(girls, boys, bare)
  const negative = [
    ANIMA_NEGATIVE,
    ...new Set([
      'child', 'loli', 'shota', 'aged down', 'cum',
      ...countBans,
      ...shotTags.negative,
      ...(!bare ? dressedNegative(lookText, tier === 'everyday', boys > 0).map(animaTag) : []),
      ...deviceBans.map(animaTag),
      // Everyone fair: a darker tone would be drawn on them anyway.
      ...(people.every(person => animaLook(person).some(tag => /^(?:fair|pale|light) skin$/i.test(tag)) &&
        !animaLook(person).some(tag => /\b(?:tan|dark|brown)\b/i.test(tag))) ? ['dark skin', 'tan'] : []),
      ...people.flatMap(person => [
        // His body bans would also bar hers in the one prompt they share, so a mixed group has none.
        ...(girls && boys ? [] : bodyNegative(person)),
        ...(person.negativeTags ?? []).filter(tag =>
          !photoSubject(person).includes(tag) && !(bare && genderOf(person) === 'male' && tag === 'penis')
        )
      ]).map(animaTag).filter(tag =>
        !headCount.includes(tag) && !drawn(tag) && !(girls && boys && tag === 'breasts'))
    ])
  ].join(', ')
  return { positive, negative }
}
