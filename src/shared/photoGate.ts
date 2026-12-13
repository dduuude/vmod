import { type PhotoGender } from './photoGender'
import { saysAny } from './photoWords'
import { dispositionOf, hasTrait, type Character, type CharFlags } from '@vx/modkit/shared'

/**
 * What a character will photograph of herself, and for whom.
 *
 * Two rules hold this together. The gate is decided from the save, never from the reply: her
 * flags and her feeling toward the reader say how far she would go before the model is asked
 * anything. And the reply is never taken at its word — what a picture *is* comes from reading
 * the prompt she wrote, so a model that answers "just a selfie" and then describes something
 * else is measured by the description.
 */

/** How far a photo goes, in the order a relationship reaches them. */
export const PHOTO_TIERS = ['none', 'everyday', 'suggestive', 'explicit'] as const
export type PhotoTier = (typeof PHOTO_TIERS)[number]

/** Guard for a tier that crossed a process boundary. */
export function isPhotoTier(value: string): value is PhotoTier {
  return (PHOTO_TIERS as readonly string[]).includes(value)
}

/** Where `tier` sits in {@link PHOTO_TIERS}; how two tiers are compared. */
function rankOf(tier: PhotoTier): number {
  return PHOTO_TIERS.indexOf(tier)
}

/** What the save says she is willing to send him right now. */
export function allowedPhotoTier(input: {
  flags: CharFlags | undefined
  /** Her affection as the ledger has it, which `dispositionOf` reads as a feeling. */
  affection: number
  /** Her traits: who she is decides this as much as what they are to each other. */
  traits: Character['traits'] | undefined
  /** The player's own switch: with it on, no picture of her is ever undressed. */
  noNsfwImages: boolean
  /**
   * Whether a picture can be drawn at all — the local renderer, which is optional. Without it
   * nothing here is about her: a photo she offers cannot arrive, and a thread that talks about
   * one is a thread about a picture that will never exist. So she is never told she may send
   * one, and never asked.
   */
  canRender: boolean
}): PhotoTier {
  const { flags, affection, traits, noNsfwImages, canRender } = input
  if (!canRender) return 'none'
  // Nobody photographs for a stranger, and a blocked number reaches nobody at all.
  if (!flags?.gaveContactInfo || flags.blocked) return 'none'

  // Out of sorts with him: she is not in the mood to be photographed for him, whoever she is.
  // Before the trait below, because hooking up with anybody is not hooking up with somebody she
  // cannot stand.
  const feeling = dispositionOf(affection)
  if (feeling === 'hostile' || feeling === 'annoyed') return 'none'

  /**
   * A `Promiscuous` girl sends what she likes to whoever has her number. She is not being won
   * over, so the milestones are not earned first. The player's own switch still binds her.
   */
  if (hasTrait(traits ? { traits } : undefined, 'Promiscuous')) {
    return noNsfwImages ? 'suggestive' : 'explicit'
  }

  // Undressed needs a reason of hers — what they have done, or that she is into him — and the
  // player's consent to see it. Whether she ever sends one is still hers: this is how far she may
  // go, and the brief says a crush sends one only when she wants to.
  if (photoReasonOf(flags, traits) !== null && !noNsfwImages) return 'explicit'

  // Teasing comes earlier than nudity: they have kissed, or she is into him.
  if (flags.hasKissed || flags.hasCrush || flags.benefits || flags.isLover) return 'suggestive'

  return 'everyday'
}

/** What makes an undressed picture something she would send him. */
export type PhotoReason = 'intimate' | 'promiscuous' | 'crush'

/**
 * Why she would send him an undressed picture, where there is a reason: what they have done, who
 * she is, or that she is into him — in that order, because the brief says which is true and the
 * first is the most true. `null` where none is.
 */
export function photoReasonOf(
  flags: CharFlags | undefined,
  traits: Character['traits'] | undefined
): PhotoReason | null {
  if (flags?.hadSex || flags?.benefits || flags?.isLover) return 'intimate'
  if (hasTrait(traits ? { traits } : undefined, 'Promiscuous')) return 'promiscuous'
  if (flags?.hasCrush) return 'crush'
  return null
}

/**
 * What a picture posted to the feed may show. Flat, because a post is public: there is no
 * relationship to read, no one reader it is for, and nothing she has been through with anybody
 * changes what her whole year gets to see. A swimsuit is ordinary on a feed; nothing past it is.
 */
export function allowedPostTier(noNsfwImages: boolean): PhotoTier {
  return noNsfwImages ? 'everyday' : 'suggestive'
}

/** Words that make a picture explicit whatever it claims to be. */
const EXPLICIT_WORDS = [
  'nude',
  'naked',
  'topless',
  'bottomless',
  'undressed',
  // The same phrases `photoBody` strips her on, so the two cannot disagree about what bare is:
  // a caption the builder would draw undressed must read as undressed here first.
  'nothing on',
  'wearing nothing',
  'no clothes',
  'without clothes',
  'fully exposed',
  'nipple',
  'breasts out',
  'bare breasts',
  'pussy',
  'vagina',
  'genital*',
  'masturbat*',
  'spread legs',
  'cum',
  'cumming',
  'sex',
  // Her own, and hers alone: explicit, so only a girl the gate lets undress sends it. Anything
  // with somebody else in it is refused whatever it is, by the list below.
  'anal',
  'anus',
  'asshole',
  'butthole',
  'butt plug',
  'buttplug',
  'anal beads',
  // Ways of saying it that carry no word from the list above. She wrote "bare-chested and
  // wearing only black lace panties" and it read as suggestive, because every word naming what
  // was bare was one nobody had thought of.
  'bare-chested',
  'bare chested',
  'bare chest',
  'bare torso',
  'bare front',
  'bare from the waist up',
  'chest bare',
  'breasts bare',
  'exposed breasts',
  'exposed chest',
  'uncovered breasts',
  'shirtless',
  'braless',
  'no bra',
  'without a bra',
  'nothing covering',
  // "wearing only <one thing>" says what is not there without naming it.
  'wearing only',
  'wearing nothing but',
  'dressed in only',
  'in only her',
  'clad only in'
]

/** Words that make it suggestive: skin and intent, with nothing on show. */
const SUGGESTIVE_WORDS = [
  'underwear',
  'lingerie',
  'bra',
  'panties',
  'bikini',
  'swimsuit',
  'swimwear',
  'towel',
  'lace',
  'cleavage',
  'thigh',
  'bare shoulder',
  'tease',
  'teasing',
  'seductive',
  'suggestive',
  'in bed',
  'bedroom eyes',
  'shower',
  'bath',
  'changing room',
  'skimpy',
  'revealing'
]

/** A bare male upper body does not undress the lower half. */
export function maleTopBare(caption: string): boolean {
  const text = caption.toLowerCase()
  return (
    saysAny(text, [
      'shirtless',
      'topless',
      'bare-chested',
      'bare chested',
      'bare chest',
      'bare torso',
      'bare front',
      'chest bare',
      'exposed chest',
      'nude from the waist up',
      'naked from the waist up',
      'bare from the waist up',
      'undressed from the waist up'
    ]) ||
    /\b(?:without (?:a |his )?shirt|shirt (?:off|removed)|nothing (?:on|covering) (?:his )?(?:chest|torso|upper body))\b/.test(
      text
    ) ||
    (/\b(?:wearing only|wearing nothing but|dressed in only|clad only in)\b/.test(text) &&
      saysAny(text, ['shorts', 'pants', 'jeans', 'trousers', 'boxers', 'briefs', 'swim trunks']))
  )
}

/**
 * What the picture she described actually is. Read off her own words rather than a flag she
 * set beside them: the flag is what she says, this is what she wrote.
 */
export function describedPhotoTier(photoPrompt: string, gender: PhotoGender = 'female'): PhotoTier {
  const text = photoPrompt.toLowerCase()
  if (!text.trim()) return 'none'
  if (gender === 'male') {
    // An uncovered upper body is ordinary; removing a lower garment still is not.
    const upperOnly = [
      'topless',
      'bare-chested',
      'bare chested',
      'bare chest',
      'bare torso',
      'bare front',
      'bare from the waist up',
      'chest bare',
      'exposed chest',
      'shirtless',
      'nipple',
      'nothing covering'
    ]
    const onlyGarment = [
      'wearing only',
      'wearing nothing but',
      'dressed in only',
      'in only her',
      'clad only in'
    ]
    const explicit = EXPLICIT_WORDS.filter(
      (word) => !upperOnly.includes(word) && !onlyGarment.includes(word)
    )
    // The garment coming off within its own clause, other garments joined by "and" included: "his
    // shorts and damp socks off", "shorts have been taken all the way off". Where he is in or
    // wearing the garment, the removal needs a verb such as "pulled" or "are" before it ("in his
    // shorts and socks pulled down"), and "and" before anything but another garment starts a
    // separate action ("in gym shorts and looks down at his phone"). "On" closing its phrase
    // ("shorts on and shoes off"), a comma or a word starting another predicate ends the clause.
    // His garment lying on the floor or ground is off as well.
    const bottomOff =
      /\b(?:pulling|tugging|sliding|taking) (?:down|off) (?:his |her |the )?(?:pants|shorts|boxers|briefs|underwear)\b|\b(?:bottomless|no (?:bottoms|underwear|boxers|briefs|pants)|without (?:underwear|boxers|briefs|pants)|(?<!\b(?:in|wearing|wears|wore|into)(?: only| just)? )\bhis (?:pants|shorts|trousers|boxers|briefs|underwear)(?: (?!(?:with|without|while|but|as|after|before|then|so|when|until)\b)[a-z'-]+){0,6} on the (?:floor|ground)|(?<!\b(?:in|wearing|wears|wore|into)(?: only| just)?(?: (?:his|her|the|a|some))?(?: (?!(?:his|her|the|a|some)\b)[a-z'-]+){0,2} )(?:pants|shorts|trousers|boxers|briefs|underwear)(?: (?!(?:on(?= and\b|,|\.|$)|with|without|while|but|as|after|before|then|so|when|until)\b)[a-z'-]+){0,8} (?:down|off|aside)|(?:pants|shorts|trousers|boxers|briefs|underwear)(?: (?!(?:and|with|without|while|but|as|after|before|then|so|when|until)\b)[a-z'-]+){0,8} (?:down|off|aside)(?<=\b(?:are|were|is|was|got|gets|been|taken|torn|thrown|[a-z]+ed)(?: [a-z'-]+){0,2} (?:down|off|aside))|(?:pants|shorts|trousers|boxers|briefs|underwear)(?: and (?:(?:his|her|the|a|an) )?(?:pants|shorts|trousers|boxers|briefs|underwear|jeans|socks|shoes|sneakers|boots|sandals|shirt|t-shirt|tee|top|jacket|hoodie|belt))+(?: (?!(?:and|with|without|while|but|as|after|before|then|so|when|until)\b)[a-z'-]+){0,4}? (?:are|were|is|was|got|gets|been|taken|torn|thrown|[a-z]+ed)(?: [a-z'-]+){0,2}? (?:down|off|aside)|(?:naked|nude|bare) (?:from the waist down|below the waist)|nothing (?:on )?below)\b/
    const onlyTop =
      /\b(?:wearing only|wearing nothing but|dressed in only|clad only in|in only his)\b/.test(
        text
      ) &&
      !saysAny(text, [
        'shorts',
        'pants',
        'jeans',
        'trousers',
        'boxers',
        'briefs',
        'underwear',
        'swim trunks',
        'swimsuit',
        'towel'
      ])
    const upper = text
      .replace(/\bwearing nothing but\b/g, 'wearing only')
      .replace(/\b(?:naked|nude|bare|undressed) (?:from the waist up|above the waist)\b/g, '')
      .replace(/\bnothing (?:covering|on) (?:his )?(?:chest|torso|upper body)\b/g, '')
    if (
      saysAny(upper, explicit) ||
      saysAny(text, ['penis', 'cock', 'dick', 'testicles', 'anus']) ||
      bottomOff.test(text) ||
      onlyTop
    )
      return 'explicit'
  } else if (saysAny(text, EXPLICIT_WORDS)) return 'explicit'
  // A teasing smile or look is an expression, not intent.
  const intent = text.replace(
    /\bteas(?:e|ing)(?: little)? (?:smirk|smile|grin|look|glance|wink|laugh|expression|pout|tone)s?\b/g,
    ''
  )
  if (saysAny(intent, SUGGESTIVE_WORDS)) return 'suggestive'
  return 'everyday'
}

/**
 * Words that put somebody else in the picture. Every photo is her alone — the renderer is asked
 * for one girl and nobody else, and whoever took it stays behind the camera — so a caption
 * describing a partner or an act with one cannot be drawn as written. Taking the words out would leave a caption that
 * still implies somebody, so a picture that says any of these is not sent at all.
 *
 * Only acts and other bodies: "his hoodie" and "a selfie for him" are pictures of her alone.
 */
const NOT_SOLO_WORDS = [
  // Another body in it.
  'his hand',
  'his fingers',
  'his mouth',
  'his tongue',
  'his lap',
  'his chest',
  'his arms',
  'on top of him',
  'riding him',
  'straddling him',
  'with him',
  'boyfriend',
  'another girl',
  'other girl',
  'two girls',
  'threesome',
  'couple',
  // Acts that take two.
  'blowjob',
  'fellatio',
  'handjob',
  'titjob',
  'paizuri',
  'deepthroat*',
  'intercourse',
  'creampie',
  'fucking him',
  'fucked by',
  'sucking him',
  'kissing him'
]

/** The words for a man's body, which mean somebody else is there unless a toy is being named. */
const PARTNER_BODY_WORDS = ['penis', 'cock', 'dick']

/** What a caption calls the toy she is using by herself: "a dildo shaped like a cock" is hers. */
const TOY_WORDS = ['dildo', 'vibrator', 'toy', 'magic wand']

/**
 * "Kissing her" or "riding her" is somebody else unless what follows is plainly one of her own
 * animals or things: "riding her bike", "kissing her old cat". Anything else, a person, a body
 * part or a word carrying on the act, stays a partner.
 */
const HER_OWN_THING =
  '(?:pet|cat|kitten|dog|puppy|pup|horse|pony|bunny|rabbit|hamster|bird|parrot|bike|bicycle|scooter|skateboard|board|motorbike|motorcycle|moped|phone|mug|cup|coffee|plushie|plush|teddy|stuffed animal|pillow|guitar|trophy|medal|ring|necklace)s?'
/** Words that start a phrase of their own, so what follows them is not hers: "kissing her on her bike". */
const NOT_A_MODIFIER =
  '(?:on|in|at|beside|by|near|next|with|to|toward|towards|under|over|behind|against|across|around|from|for|of|onto|into|while|and|or|but|as|the|a|an|her|his|their|my|your)'
/** What may follow her own thing for it to end the phrase: "her dog walker" is a person. */
const PHRASE_ENDS =
  '(?=\\s*(?:$|[,.;:!?)])|\\s+(?:on|in|at|across|around|along|through|to|toward|towards|into|onto|over|under|past|up|down|by|near|beside|behind|with|without|while|and|or|but|as|for|from|before|after|again|gently|softly|goodbye|goodnight|hello)\\b)'
const HER_AS_PARTNER = new RegExp(
  `\\b(?:kissing|riding) her\\b(?!(?:\\s+(?!${NOT_A_MODIFIER}\\b)[a-z'-]+){0,2}?\\s+${HER_OWN_THING}(?![\\w-])${PHRASE_ENDS})`
)

/** Whether a caption puts anybody but her in the picture. */
export function describesSomebodyElse(
  photoPrompt: string,
  gender: PhotoGender = 'female',
  duo = false
): boolean {
  const text = photoPrompt.toLowerCase()
  if (HER_AS_PARTNER.test(text)) return true
  if (duo) {
    const acts = NOT_SOLO_WORDS.slice(NOT_SOLO_WORDS.indexOf('blowjob'))
    return saysAny(text, [
      ...acts,
      'threesome',
      'three girls',
      'three boys',
      'third person',
      'third girl',
      'third boy',
      'another girl',
      'another boy'
    ])
  }
  const other =
    gender === 'male' ? NOT_SOLO_WORDS.filter((word) => !word.startsWith('his ')) : NOT_SOLO_WORDS
  if (
    saysAny(text, [
      ...other,
      ...(gender === 'male' ? ['with her'] : []),
      'another boy',
      'other boy',
      'two boys',
      'girlfriend'
    ])
  )
    return true
  return (
    saysAny(text, gender === 'male' ? ['pussy', 'vagina', 'clitoris'] : PARTNER_BODY_WORDS) &&
    !saysAny(text, TOY_WORDS)
  )
}

/** One photo request, once the gate has had its say. */
export interface PhotoVerdict {
  /** Whether it is rendered at all. */
  send: boolean
  /** What it will be drawn as — never above what {@link allowedPhotoTier} allows. */
  tier: PhotoTier
  /** Why it was refused or held back, for the log. */
  note?: string
}

/**
 * Settles one reply's photo against the gate. A picture the relationship does not reach is
 * refused outright rather than softened: a girl who would not send it does not send a tamer
 * version of it, she sends nothing, and the reply's own words carry the moment instead.
 */
export function settlePhoto(input: {
  sendPhoto: boolean
  photoPrompt: string
  allowed: PhotoTier
  /**
   * What she says the picture is, where she was asked. It may only *raise* the reading, never
   * lower it: a word list can be written around by a caption nobody anticipated, and a model
   * can under-report what it drew, so whichever of the two says more is the one taken.
   */
  stated?: PhotoTier
  gender?: PhotoGender
  /** A known companion; body pronouns may refer to either of the two, never a third. */
  companionGender?: PhotoGender
}): PhotoVerdict {
  const { sendPhoto, photoPrompt, allowed, stated } = input
  if (!sendPhoto || !photoPrompt.trim()) return { send: false, tier: 'none' }
  if (allowed === 'none') return { send: false, tier: 'none', note: 'she sends him nothing' }
  if (describesSomebodyElse(photoPrompt, input.gender, input.companionGender !== undefined)) {
    return { send: false, tier: 'none', note: 'the picture is not of her alone' }
  }

  const own = describedPhotoTier(photoPrompt, input.gender)
  const companion =
    input.companionGender === undefined
      ? 'none'
      : describedPhotoTier(photoPrompt, input.companionGender)
  const described = rankOf(own) >= rankOf(companion) ? own : companion
  const tier = stated && rankOf(stated) > rankOf(described) ? stated : described
  if (rankOf(tier) > rankOf(allowed)) {
    return {
      send: false,
      tier: 'none',
      note: `read as ${tier} (described ${described}, said ${stated ?? 'nothing'}), allowed ${allowed}`
    }
  }
  return { send: true, tier }
}
