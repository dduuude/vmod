import {
  completeStructured,
  objectSchema,
  type SceneView,
  type SceneViewLine
} from '@vx/modkit/renderer'
import type { CharacterLook, OutfitOption } from './characterLooks'
import {
  DEFAULT_SCENE_IMAGE_SETTINGS,
  type SceneImageSettings
} from './sceneImageSettings'

export interface SceneImagePrompt {
  visualDescription: string
  positivePrompt: string
  negativePrompt: string
  styleLoraStrength: number
  droppedCharacterTags: string[]
  outfitsUsed: string[]
  /** One line per person: what they do and where, the player's included though never drawn. */
  peopleNotes: string[]
}

const qualityTags = ['masterpiece', 'best quality', 'very aesthetic', 'game_cg'] as const
const qualityNegativeTags = ['worst quality', 'bad quality', 'lowres', 'backlighting'] as const
// Keeps the picture steady and eye-level, like a visual novel's event art, not a dynamic illustration.
const styleNegativeTags = ['dynamic_pose', 'dynamic_angle', 'foreshortening'] as const
const generatedNegativeTags = new Set([
  'looking_at_viewer',
  'posing',
  'portrait',
  'simple_background'
])
const excludedSubjectTags = new Set([
  '1boy',
  '1girl',
  'boy',
  'girl',
  'male',
  'female',
  'male_focus',
  'mature_female'
])

const emptyLines: readonly SceneViewLine[] = Object.freeze([])

export function visibleSceneLines(view: SceneView | null): readonly SceneViewLine[] {
  const currentLine = view?.line
  if (!view || !currentLine) return emptyLines

  const referenceIndex = view.lines.indexOf(currentLine)
  const lineIndex =
    referenceIndex >= 0
      ? referenceIndex
      : view.lines.findIndex(
          (line) => line.speaker === currentLine.speaker && line.text === currentLine.text
        )

  return lineIndex >= 0 ? view.lines.slice(0, lineIndex + 1) : emptyLines
}

function visibleSceneText(view: SceneView | null): string {
  return visibleSceneLines(view)
    .map(({ text }) => text)
    .join('\n\n')
}

interface GeneratedSceneDescription {
  people: string
  visualDescription: string
  sceneTags: string
  negativeTags: string
  outfits: string
}

const tagAliases = new Map([
  ['wide', 'wide_shot'],
  ['medium', 'cowboy_shot'],
  ['medium_shot', 'cowboy_shot'],
  ['close', 'close-up'],
  ['close_up', 'close-up'],
  ['closeup', 'close-up']
])

// Attitude and showcase tags from a character's game tags that fight a candid moment.
// A tag in her appearance that names clothes, left out when she wears something other than her default.
const clothingTag =
  /shirt|blouse|skirt|(^|_)top$|dress|uniform|shorts|pants|jeans|jacket|coat|hoodie|sweater|cardigan|bra$|panties|swimsuit|bikini|leotard|bodysuit|lingerie|heels|boots|shoes|socks|thighhighs|stockings|pantyhose|clothes|clothing|outfit|cleavage/
// Tags that say how many people are drawn; the prompt states the count once for everyone.
const subjectTag = /^(\d+(girl|girls|boy|boys|other|others)|solo|multiple_girls|multiple_boys)$/
const showcaseTags = new Set([
  'seductive',
  'seductive_smile',
  'seductive_pose',
  'sexy',
  'sultry',
  'alluring',
  'posing',
  'presenting'
])

function isGeneratedSceneDescription(value: unknown): value is GeneratedSceneDescription {
  return (
    typeof value === 'object' &&
    value !== null &&
    'people' in value &&
    typeof value.people === 'string' &&
    'visualDescription' in value &&
    typeof value.visualDescription === 'string' &&
    value.visualDescription.trim() !== '' &&
    'sceneTags' in value &&
    typeof value.sceneTags === 'string' &&
    value.sceneTags.trim() !== '' &&
    'negativeTags' in value &&
    typeof value.negativeTags === 'string' &&
    'outfits' in value &&
    typeof value.outfits === 'string'
  )
}

function sceneTagsOf(text: string): string[] {
  return [...new Set(
    text
      .split(',')
      .map((tag) => tag.trim().toLowerCase().replace(/\s+/g, '_'))
      .map((tag) => tagAliases.get(tag) ?? tag)
      .filter(
        (tag) =>
          tag !== '' &&
          tag !== 'or' &&
          !tag.startsWith('or_') &&
          !tag.includes('_or_') &&
          !excludedSubjectTags.has(tag)
      )
  )]
}

function extraTagsOf(text: string): string[] {
  return [...new Set(
    text
      .split(/[,\n]/)
      .map((tag) => tag.trim().toLowerCase().replace(/\s+/g, '_'))
      .filter(Boolean)
  )]
}

function generatedNegativeTagsOf(text: string): string[] {
  return [...new Set(
    text
      .split(',')
      .map((tag) => tag.trim().toLowerCase().replace(/\s+/g, '_'))
      .filter((tag) => generatedNegativeTags.has(tag))
  )]
}

/** One character's tags for the outfit she wears now, minus the attitude tags that would turn a candid moment into a pose. */
function characterTagsFor(
  look: CharacterLook,
  outfit: OutfitOption
): { kept: string[]; dropped: string[] } {
  const kept: string[] = []
  const dropped: string[] = []
  const changed = outfit.key !== 'default'
  for (const tag of look.appearance) {
    const key = tag.trim().toLowerCase().replace(/\s+/g, '_')
    if (subjectTag.test(key)) continue
    ;(showcaseTags.has(key) || (changed && clothingTag.test(key)) ? dropped : kept).push(tag)
  }
  return { kept: [...kept, ...outfit.tags], dropped }
}

/** The people-count tags for the characters drawn: 2girls, or 1boy, 1girl. */
function countTagsOf(looks: readonly CharacterLook[]): string[] {
  let boys = 0
  let girls = 0
  for (const look of looks) {
    const tags = look.appearance.map((tag) => tag.trim().toLowerCase())
    if (tags.some((tag) => tag === '1boy')) boys += 1
    else girls += 1
  }
  const tags: string[] = []
  if (boys > 0) tags.push(boys === 1 ? '1boy' : `${boys}boys`)
  if (girls > 0) tags.push(girls === 1 ? '1girl' : `${girls}girls`)
  return tags
}

function normalName(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** The outfit the model chose for each character; her default where it chose none or an unknown one. */
function outfitChoicesOf(
  text: string,
  looks: readonly CharacterLook[],
  options: (look: CharacterLook) => readonly OutfitOption[]
): OutfitOption[] {
  const chosen = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const colon = line.indexOf(':')
    if (colon === -1) continue
    chosen.set(normalName(line.slice(0, colon)), normalName(line.slice(colon + 1)))
  }
  return looks.map((look) => {
    const choices = options(look)
    const label = chosen.get(normalName(look.name)) ?? chosen.get(normalName(look.fullName))
    return choices.find((one) => normalName(one.label) === label) ?? choices[0]
  })
}

function joinTagGroups(groups: readonly (readonly string[])[]): string {
  return groups
    .map((group) => group.filter((tag) => tag.length > 0).join(', '))
    .filter((group) => group.length > 0)
    .join(',\n\n')
}

export async function makeSceneImagePrompt(
  view: SceneView | null,
  looks: readonly CharacterLook[] = [],
  settings: SceneImageSettings = DEFAULT_SCENE_IMAGE_SETTINGS,
  allowNude = true
): Promise<SceneImagePrompt> {
  const optionsOf = (look: CharacterLook): readonly OutfitOption[] => {
    const options = look.outfits.filter((one) => allowNude || one.key !== 'nude')
    return options.length > 0 ? options : [{ key: 'default', label: 'default', tags: [] }]
  }
  const sourceText = visibleSceneText(view)
  if (!sourceText.trim()) throw new Error('There is no visible scene text to make a prompt from.')

  const result = await completeStructured<unknown>(
    'scene-image',
    {
      system: [
        'Use only the supplied visible scene text to describe the scene for an anime illustration.',
        'Illustrate a candid still from the ongoing story, not a posed character showcase, composed like a visual novel event picture: steady, eye-level framing with the characters staged naturally in the setting and no exaggerated perspective.',
        'First write people: one line for each character in the moment, written Name: what they are doing right now, and where they are (for example Sophie: walks in through the door, at the door). If the player takes part, add a line written You: what the player is doing. Then write the scene tags so that each person has their own action, posture and place from these lines.',
        'Focus on the last few visible lines as the moment being illustrated; use earlier lines only as context.',
        'Work out what is happening now and which characters are acting or reacting, and make their action or interaction explicit in the scene tags.',
        'When Camera style is auto, choose framing that suits the moment: close for an emotional beat, medium for a conversation, or wide for movement or a location reveal. Otherwise, prefer the requested wide, medium, or close framing.',
        'Use only tags that exist on Danbooru and that an anime image model knows; never invent compound tags such as looking_towards_barista or clutching_planner. Prefer these where they fit: framing wide_shot, full_body, cowboy_shot, upper_body, close-up; angle from_side, from_behind, from_above, from_below, from_outside, over_the_shoulder, dutch_angle; gaze looking_to_the_side, looking_at_another, looking_away, looking_back, looking_down, looking_up; posture standing, sitting, walking, running, leaning_forward, kneeling, lying; and plain tags for objects and places such as holding, window, door, indoors, outdoors, cafe.',
        "For every character who is drawn, give one posture tag that matches the text, and a gaze and an expression from the story; do not default to smiling at the viewer. Never use sitting, kneeling or lying unless the text says so.",
        'Keep the action and the setting cues that matter to the moment visible in the composition, and keep the list focused: about twelve to eighteen scene tags, most important first.',
        'Other people in the scene who are not among the characters drawn, such as a barista or a passer-by, are background figures: give them only plain tags such as faceless_female or faceless_male, and never a hair colour, clothing or any colour tag for them, because the image model would put it on the drawn characters.',
        'Avoid viewer-facing tags such as dynamic_pose, looking_at_viewer, or portrait unless the visible text calls for them.',
        "Outfits: each character's outfit tags are added for you, so never repeat them. Choose one outfit name per character from her list: pe only for gym or sports class, swim only at a pool or beach or when the text puts her in swimwear, nude only when the text clearly shows her undressed, a custom outfit only when the text fits its name, and default otherwise or when unsure. Return outfits as one line per character, written Name: outfit. Add clothing tags only for extra items the text states, such as a towel or a coat; never invent clothes.",
        'Return negativeTags as comma-separated tags for generic viewer-facing posing, portrait framing, or a simple background only when those conflict with the moment; do not negate anything the text calls for. Use only looking_at_viewer, posing, portrait, and simple_background, or an empty string.',
        'Do not generate character count, gender, identity, or quality tags. Do not invent details unsupported by the scene. Write tags in lowercase booru style, using underscores for multiword tags, with no alternatives.',
        'Return non-empty people, visualDescription and sceneTags strings, a negativeTags string and an outfits string.'
      ].join(' '),
      user: [
        `Visible scene text:\n${sourceText}`,
        `Camera style preference: ${settings.cameraStyle}`,
        `Extra positive tags to always add:\n${settings.extraPositiveTags.trim() || 'None.'}`,
        `Characters drawn: ${looks.map((look) => look.name).join(', ') || 'none known'}. The player is called You and is never drawn.`,
        `Characters' outfits to choose from (their appearance tags are already in the prompt):\n${looks
          .map(
            (look) =>
              `${look.name}: ${optionsOf(look)
                .map((one) => (one.tags.length > 0 ? `${one.label} (${one.tags.join(', ')})` : one.label))
                .join(' | ')}`
          )
          .join('\n') || 'No characters are known.'}`
      ].join('\n\n'),
      schema: objectSchema(
        'scene_image_prompt',
        ['people', 'visualDescription', 'sceneTags', 'negativeTags', 'outfits'],
        {
          people: { type: 'string' },
          visualDescription: { type: 'string' },
          sceneTags: { type: 'string' },
          negativeTags: { type: 'string' },
          outfits: { type: 'string' }
        }
      )
    },
    { group: 'image-prompt' }
  )

  if (!result.ok) throw new Error(result.error.message)
  if (!isGeneratedSceneDescription(result.data)) {
    throw new Error('The model did not return a complete scene description.')
  }

  const characterTags: string[] = []
  const droppedCharacterTags: string[] = []
  const outfitsUsed: string[] = []
  const outfitChoices = outfitChoicesOf(result.data.outfits, looks, optionsOf)
  looks.forEach((look, index) => {
    const outfit = outfitChoices[index]
    if (!outfit) return
    const { kept, dropped } = characterTagsFor(look, outfit)
    characterTags.push(...kept)
    droppedCharacterTags.push(...dropped)
    if (look.outfits.length > 1) outfitsUsed.push(`${look.name}: ${outfit.label}`)
  })
  const keptCharacterTags = [...new Set(characterTags)]
  const countTags = countTagsOf(looks)
  const sceneTags = sceneTagsOf(result.data.sceneTags).filter(
    (tag) => !keptCharacterTags.includes(tag)
  )
  const extraTags = extraTagsOf(settings.extraPositiveTags)
  const positiveTags = new Set([...countTags, ...keptCharacterTags, ...sceneTags, ...extraTags])
  const generatedNegatives = generatedNegativeTagsOf(result.data.negativeTags)
    .filter((tag) => !positiveTags.has(tag))
  return {
    visualDescription: result.data.visualDescription.trim(),
    positivePrompt: settings.sceneTagsFirst
      ? joinTagGroups([qualityTags, countTags, sceneTags, keptCharacterTags, extraTags])
      : joinTagGroups([qualityTags, countTags, keptCharacterTags, sceneTags, extraTags]),
    negativePrompt: [
      ...qualityNegativeTags,
      ...generatedNegatives,
      ...styleNegativeTags.filter((tag) => !positiveTags.has(tag))
    ].join(', '),
    styleLoraStrength: settings.styleLoraStrength,
    droppedCharacterTags: [...new Set(droppedCharacterTags)],
    outfitsUsed,
    peopleNotes: result.data.people
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '')
  }
}
