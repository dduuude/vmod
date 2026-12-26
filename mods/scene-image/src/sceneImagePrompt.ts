import {
  completeStructured,
  objectSchema,
  type SceneView,
  type SceneViewLine
} from '@vx/modkit/renderer'

export interface SceneImagePrompt {
  visualDescription: string
  positivePrompt: string
  negativePrompt: string
}

const qualityTags = ['masterpiece', 'best_quality', 'very_aesthetic'] as const
const negativeTags = ['worst_quality', 'bad_quality', 'lowres'] as const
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
    value.sceneTags.trim() !== ''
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

function joinTagGroups(groups: readonly (readonly string[])[]): string {
  return groups
    .map((group) => group.filter((tag) => tag.length > 0).join(', '))
    .filter((group) => group.length > 0)
    .join(',\n\n')
}

export async function makeSceneImagePrompt(
  view: SceneView | null,
  characterTagGroups: readonly (readonly string[])[] = []
): Promise<SceneImagePrompt> {
  const sourceText = visibleSceneText(view)
  if (!sourceText.trim()) throw new Error('There is no visible scene text to make a prompt from.')

  const result = await completeStructured<unknown>(
    'scene-image',
    {
      system: [
        'Use only the supplied visible scene text to describe the scene for an anime illustration.',
        'Write a concise visual description and comma-separated tags for scene details only: location, props, action, mood, and lighting.',
        'Do not generate character count, gender, identity, appearance, clothing, quality, or negative tags. Character appearance is supplied by the game and is not yours to alter.',
        'Do not invent details unsupported by the scene. Write tags in lowercase booru style, using underscores for multiword tags, with no alternatives.',
        'Return non-empty visualDescription and sceneTags strings.'
      ].join(' '),
      user: [
        `Visible scene text:\n${sourceText}`,
        `Present characters' game-authored appearance tags (fixed, not to be regenerated):\n${characterTagGroups
          .map((tags) => tags.join(', '))
          .filter(Boolean)
          .join('\n') || 'No character appearance tags are available.'}`
      ].join('\n\n'),
      schema: objectSchema(
        'scene_image_prompt',
        ['visualDescription', 'sceneTags'],
        {
          visualDescription: { type: 'string' },
          sceneTags: { type: 'string' }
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
  return {
    visualDescription: result.data.visualDescription.trim(),
    positivePrompt: joinTagGroups([qualityTags, characterTags, sceneTags]),
    negativePrompt: negativeTags.join(', ')
  }
}
