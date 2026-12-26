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
}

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
    typeof value.negativeTags === 'string'
  )
}

function sceneTagsOf(text: string): string[] {
  return [...new Set(
    text
      .split(',')
      .map((tag) => tag.trim().toLowerCase().replace(/\s+/g, '_'))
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
        'Add camera-angle tags such as from_above, from_behind, or over_the_shoulder only when the text implies that viewpoint.',
        "Derive each character's gaze direction or target and expression from the story; do not default to smiling at the viewer.",
        'Keep the action and the setting cues that matter to the moment visible in the composition.',
        'Avoid generic pose or viewer-facing tags such as standing, dynamic_pose, looking_at_viewer, or portrait unless the visible text calls for them.',
        'Write concise comma-separated positive tags for the moment: action, gaze, expression, framing, camera angle, location, props, mood, and lighting.',
        'Also return comma-separated negativeTags for generic viewer-facing posing, portrait framing, or a simple background only when those conflict with the moment; do not negate anything the text calls for. Use only looking_at_viewer, posing, portrait, and simple_background, or an empty string.',
        'Do not generate character count, gender, identity, appearance, clothing, or quality tags. Character appearance is supplied by the game and is not yours to alter.',
        'Do not invent details unsupported by the scene. Write tags in lowercase booru style, using underscores for multiword tags, with no alternatives.',
        'Return non-empty visualDescription and sceneTags strings, and a negativeTags string.'
      ].join(' '),
      user: [
        `Visible scene text:\n${sourceText}`,
        `Camera style preference: ${settings.cameraStyle}`,
        `Extra positive tags to always add:\n${settings.extraPositiveTags.trim() || 'None.'}`,
        `Present characters' game-authored appearance tags (fixed, not to be regenerated):\n${characterTagGroups
          .map((tags) => tags.join(', '))
          .filter(Boolean)
          .join('\n') || 'No character appearance tags are available.'}`
      ].join('\n\n'),
      schema: objectSchema(
        'scene_image_prompt',
        ['visualDescription', 'sceneTags', 'negativeTags'],
        {
          visualDescription: { type: 'string' },
          sceneTags: { type: 'string' },
          negativeTags: { type: 'string' }
        }
      )
    },
    { group: 'image-prompt' }
  )

  if (!result.ok) throw new Error(result.error.message)
  if (!isGeneratedSceneDescription(result.data)) {
    throw new Error('The model did not return a complete scene description.')
  }

  const characterTags = [...new Set(characterTagGroups.flat())]
  const sceneTags = sceneTagsOf(result.data.sceneTags)
  const extraTags = extraTagsOf(settings.extraPositiveTags)
  const positiveTags = new Set([...characterTags, ...sceneTags, ...extraTags])
  const generatedNegatives = generatedNegativeTagsOf(result.data.negativeTags)
    .filter((tag) => !positiveTags.has(tag))
  return {
    visualDescription: result.data.visualDescription.trim(),
    positivePrompt: joinTagGroups([qualityTags, characterTags, sceneTags, extraTags]),
    negativePrompt: [...qualityNegativeTags, ...generatedNegatives].join(', '),
    styleLoraStrength: settings.styleLoraStrength
  }
}
