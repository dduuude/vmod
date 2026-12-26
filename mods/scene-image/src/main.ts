import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  modDataPath,
  readJsonFile,
  renderComfyImage,
  writeAtomicJson,
  type InvokeContext
} from '@vx/modkit/main'
import {
  DEFAULT_SCENE_IMAGE_SETTINGS,
  isSceneImageSettings,
  isStyleLoraStrength,
  type SceneImageSettings
} from './sceneImageSettings'

const progressBySender = new Map<number, string | null>()
const workflowPath = join(__dirname, 'assets', 'scene-image.json')

async function getSceneImageSettings(): Promise<SceneImageSettings> {
  const path = join(modDataPath('scene-image'), 'settings.json')
  const result = await readJsonFile<unknown>(path, {
    malformed: {
      code: 'SCENE_IMAGE_SETTINGS_INVALID',
      message: 'Scene Image settings could not be parsed.'
    },
    unreadable: {
      code: 'SCENE_IMAGE_SETTINGS_UNREADABLE',
      message: 'Scene Image settings could not be read.'
    },
    onMissing: () => DEFAULT_SCENE_IMAGE_SETTINGS
  })
  const settings = result.kind === 'missing' ? result.value : result.parsed
  if (!isSceneImageSettings(settings)) {
    throw new Error('The saved Scene Image settings are invalid.')
  }
  return settings
}

export const invoke = {
  progress: ({ senderId }: InvokeContext) => ({
    step: progressBySender.get(senderId) ?? null
  }),
  'get-settings': (_context: InvokeContext) => getSceneImageSettings(),
  'save-settings': async (_context: InvokeContext, value: unknown) => {
    if (!isSceneImageSettings(value)) {
      throw new Error('The submitted Scene Image settings are invalid.')
    }
    const path = join(modDataPath('scene-image'), 'settings.json')
    await writeAtomicJson(path, value, {
      code: 'SCENE_IMAGE_SETTINGS_WRITE_FAILED',
      message: 'Scene Image settings could not be saved.'
    })
    return value
  },
  render: async (
    { id, senderId, signal }: InvokeContext,
    positive: unknown,
    negative: unknown,
    styleLoraStrength: unknown
  ): Promise<Uint8Array> => {
    if (typeof positive !== 'string' || !positive.trim()) {
      throw new Error('A positive prompt is required.')
    }
    if (typeof negative !== 'string') {
      throw new Error('The negative prompt must be text.')
    }
    if (!isStyleLoraStrength(styleLoraStrength)) {
      throw new Error('The Style LoRA strength must be between 0 and 1.2.')
    }

    progressBySender.set(senderId, null)
    try {
      const workflow = JSON.parse(await readFile(workflowPath, 'utf8'))
      const styleLora = workflow['3']
      if (!styleLora || !styleLora.inputs) {
        throw new Error('The Style LoRA node is missing from the scene workflow.')
      }
      styleLora.inputs.strength_model = styleLoraStrength
      styleLora.inputs.strength_clip = styleLoraStrength
      return await renderComfyImage(
        id,
        {
          workflow,
          nodes: {
            saveImage: '41',
            positivePrompt: '4',
            negativePrompt: '5',
            seed: '14'
          },
          prompts: { positive, negative },
          seed: Math.floor(Math.random() * Number.MAX_SAFE_INTEGER)
        },
        {
          signal,
          onProgress: (step) => progressBySender.set(senderId, step)
        }
      )
    } finally {
      progressBySender.delete(senderId)
    }
  }
}
