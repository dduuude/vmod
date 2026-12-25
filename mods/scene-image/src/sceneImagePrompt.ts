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

function isSceneImagePrompt(value: unknown): value is SceneImagePrompt {
  return (
    typeof value === 'object' &&
    value !== null &&
    'visualDescription' in value &&
    typeof value.visualDescription === 'string' &&
    value.visualDescription.trim() !== '' &&
    'positivePrompt' in value &&
    typeof value.positivePrompt === 'string' &&
    value.positivePrompt.trim() !== '' &&
    'negativePrompt' in value &&
    typeof value.negativePrompt === 'string' &&
    value.negativePrompt.trim() !== ''
  )
}

export async function makeSceneImagePrompt(view: SceneView | null): Promise<SceneImagePrompt> {
  const sourceText = visibleSceneText(view)
  if (!sourceText.trim()) throw new Error('There is no visible scene text to make a prompt from.')

  const result = await completeStructured<unknown>(
    'scene-image',
    {
      system: [
        'Turn only the supplied visible scene text into a concise visual description and image prompts for Nova Anime XL (Illustrious XL).',
        'The visual description should briefly cover the setting, characters clearly present, what they are doing, and the mood.',
        'Do not invent characters, actions, or visual details unsupported by the text.',
        'Write both image prompts as comma-separated booru-style tags, not sentences; use lowercase tags and underscores for multiword tags.',
        'Include the usual quality tags in the positive prompt (masterpiece, best_quality, very_aesthetic) and common quality exclusions in the negative prompt (worst_quality, bad_quality, lowres).',
        'Return all three non-empty string fields.'
      ].join(' '),
      user: `Visible scene text:\n${sourceText}`,
      schema: objectSchema(
        'scene_image_prompt',
        ['visualDescription', 'positivePrompt', 'negativePrompt'],
        {
          visualDescription: { type: 'string' },
          positivePrompt: { type: 'string' },
          negativePrompt: { type: 'string' }
        }
      )
    },
    { group: 'image-prompt' }
  )

  if (!result.ok) throw new Error(result.error.message)
  if (!isSceneImagePrompt(result.data)) {
    throw new Error('The model did not return a complete scene image prompt.')
  }

  return {
    visualDescription: result.data.visualDescription.trim(),
    positivePrompt: result.data.positivePrompt.trim(),
    negativePrompt: result.data.negativePrompt.trim()
  }
}
