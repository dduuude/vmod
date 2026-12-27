import {
  completeStructured,
  objectSchema,
  type SceneView,
  type SceneViewLine
} from '@vx/modkit/renderer'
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
}

const qualityTags = ['masterpiece', 'best quality', 'very aesthetic'] as const
const qualityNegativeTags = ['worst quality', 'bad quality', 'lowres', 'backlighting'] as const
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
  visualDescription: string
  sceneTags: string
  negativeTags: string
  dropCharacterTags: string
}

const tagAliases = new Map([
  ['wide', 'wide_shot'],
  ['medium', 'cowboy_shot'],
  ['medium_shot', 'cowboy_shot'],
  ['close', 'close-up'],
  ['close_up', 'close-up'],
  ['closeup', 'close-up']
])

// A character tag that describes who she is, not what she is doing or wearing in the moment.
const identityTag =
  /hair|skin|breasts|hips|thighs|waist|freckles|mole|height|body|(^|_)(blue|green|red|brown|purple|pink|yellow|orange|black|white|grey|gray|golden|amber|aqua|heterochromia)_eyes$/
const protectedLeadingTags = 3

function isGeneratedSceneDescription(value: unknown): value is GeneratedSceneDescription {
  return (
    typeof value === 'object' &&
    value !== null &&
    'visualDescription' in value &&
    typeof value.visualDescription === 'string' &&
    value.visualDescription.trim() !== '' &&
    'sceneTags' in value &&
    typeof value.sceneTags === 'string' &&
    value.sceneTags.trim() !== '' &&
    'negativeTags' in value &&
    typeof value.negativeTags === 'string' &&
    'dropCharacterTags' in value &&
    typeof value.dropCharacterTags === 'string'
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

/**
 * One character's tags without the ones the model asked to drop for this moment. The first few
 * tags (her subject tag and the LoRA's trigger word) and any tag that describes who she is are
 * always kept, whatever was asked.
 */
function characterTagsFor(
  tags: readonly string[],
  asked: ReadonlySet<string>
): { kept: string[]; dropped: string[] } {
  const kept: string[] = []
  const dropped: string[] = []
  tags.forEach((tag, index) => {
    const key = tag.trim().toLowerCase().replace(/\s+/g, '_')
    const droppable =
      index >= protectedLeadingTags && !identityTag.test(key) && asked.has(key)
    ;(droppable ? dropped : kept).push(tag)
  })
  return { kept, dropped }
}

function joinTagGroups(groups: readonly (readonly string[])[]): string {
  return groups
    .map((group) => group.filter((tag) => tag.length > 0).join(', '))
    .filter((group) => group.length > 0)
    .join(',\n\n')
}

export async function makeSceneImagePrompt(
  view: SceneView | null,
  characterTagGroups: readonly (readonly string[])[] = [],
  settings: SceneImageSettings = DEFAULT_SCENE_IMAGE_SETTINGS
): Promise<SceneImagePrompt> {
  const sourceText = visibleSceneText(view)
  if (!sourceText.trim()) throw new Error('There is no visible scene text to make a prompt from.')

  const result = await completeStructured<unknown>(
    'scene-image',
    {
      system: [
        'Use only the supplied visible scene text to describe the scene for an anime illustration.',
        'Illustrate a candid still from the ongoing story, not a posed character showcase.',
        'Focus on the last few visible lines as the moment being illustrated; use earlier lines only as context.',
        'Work out what is happening now and which characters are acting or reacting, and make their action or interaction explicit in the scene tags.',
        'When Camera style is auto, choose framing that suits the moment: close for an emotional beat, medium for a conversation, or wide for movement or a location reveal. Otherwise, prefer the requested wide, medium, or close framing.',
        'Use only tags that exist on Danbooru and that an anime image model knows; never invent compound tags such as looking_towards_barista or clutching_planner. Prefer these where they fit: framing wide_shot, full_body, cowboy_shot, upper_body, close-up; angle from_side, from_behind, from_above, from_below, from_outside, over_the_shoulder, dutch_angle; gaze looking_to_the_side, looking_at_another, looking_away, looking_back, looking_down, looking_up; posture standing, sitting, walking, running, leaning_forward, kneeling, lying; and plain tags for objects and places such as holding, window, door, indoors, outdoors, cafe.',
        "For every character who is drawn, give one posture tag that matches the text, and a gaze and an expression from the story; do not default to smiling at the viewer. Never use sitting, kneeling or lying unless the text says so.",
        'Keep the action and the setting cues that matter to the moment visible in the composition, and keep the list focused: about twelve to eighteen scene tags, most important first.',
        'Avoid viewer-facing tags such as dynamic_pose, looking_at_viewer, or portrait unless the visible text calls for them.',
        'Clothing: add clothing tags only for what the visible text states (for example school_uniform); never invent clothes.',
        'Return negativeTags as comma-separated tags for generic viewer-facing posing, portrait framing, or a simple background only when those conflict with the moment; do not negate anything the text calls for. Use only looking_at_viewer, posing, portrait, and simple_background, or an empty string.',
        'Return dropCharacterTags as a comma-separated list copied exactly from the supplied character tags: only the tags that contradict this moment, namely expression, attitude or personality tags that do not fit what the text shows, poses, and clothing or accessories the text replaces with something else. Never list tags for hair, eyes, skin or body, and never list a tag that does not contradict the text. Use an empty string if none do.',
        'Do not generate character count, gender, identity, or quality tags. Do not invent details unsupported by the scene. Write tags in lowercase booru style, using underscores for multiword tags, with no alternatives.',
        'Return non-empty visualDescription and sceneTags strings, and negativeTags and dropCharacterTags strings.'
      ].join(' '),
      user: [
        `Visible scene text:\n${sourceText}`,
        `Camera style preference: ${settings.cameraStyle}`,
        `Extra positive tags to always add:\n${settings.extraPositiveTags.trim() || 'None.'}`,
        `Characters' game-authored tags (already in the prompt; you may only list some of them in dropCharacterTags):\n${characterTagGroups
          .map((tags) => tags.join(', '))
          .filter(Boolean)
          .join('\n') || 'No character appearance tags are available.'}`
      ].join('\n\n'),
      schema: objectSchema(
        'scene_image_prompt',
        ['visualDescription', 'sceneTags', 'negativeTags', 'dropCharacterTags'],
        {
          visualDescription: { type: 'string' },
          sceneTags: { type: 'string' },
          negativeTags: { type: 'string' },
          dropCharacterTags: { type: 'string' }
        }
      )
    },
    { group: 'image-prompt' }
  )

  if (!result.ok) throw new Error(result.error.message)
  if (!isGeneratedSceneDescription(result.data)) {
    throw new Error('The model did not return a complete scene description.')
  }

  const asked = new Set(extraTagsOf(result.data.dropCharacterTags))
  const characterTags: string[] = []
  const droppedCharacterTags: string[] = []
  for (const group of characterTagGroups) {
    const { kept, dropped } = characterTagsFor(group, asked)
    characterTags.push(...kept)
    droppedCharacterTags.push(...dropped)
  }
  const keptCharacterTags = [...new Set(characterTags)]
  const sceneTags = sceneTagsOf(result.data.sceneTags)
  const extraTags = extraTagsOf(settings.extraPositiveTags)
  const positiveTags = new Set([...keptCharacterTags, ...sceneTags, ...extraTags])
  const generatedNegatives = generatedNegativeTagsOf(result.data.negativeTags)
    .filter((tag) => !positiveTags.has(tag))
  return {
    visualDescription: result.data.visualDescription.trim(),
    positivePrompt: joinTagGroups([qualityTags, keptCharacterTags, sceneTags, extraTags]),
    negativePrompt: [...qualityNegativeTags, ...generatedNegatives].join(', '),
    styleLoraStrength: settings.styleLoraStrength,
    droppedCharacterTags: [...new Set(droppedCharacterTags)]
  }
}
