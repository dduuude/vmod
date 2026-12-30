import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  modDataPath,
  readJsonFile,
  renderComfyImage,
  writeAtomicJson,
  type InvokeContext
} from '@vx/modkit/main'
import { imageTypeOf } from '@vx/modkit/shared'
import { isCharacterLook, withLook, type CharacterLook } from './characterLooks'
import { lookOfCharacter } from './looks'
import {
  DEFAULT_SCENE_IMAGE_SETTINGS,
  isStyleLoraStrength,
  sceneImageSettingsOf,
  type ImageQuality,
  type SceneImageSettings
} from './sceneImageSettings'

interface Progress {
  step: string | null
  note: string | null
}

type Workflow = Record<string, { class_type: string; inputs: Record<string, unknown> }>

const progressBySender = new Map<number, Progress>()
const workflowPath = join(__dirname, 'assets', 'scene-image.json')

const refineSettings = {
  steps: 12,
  cfg: 4,
  sampler_name: 'dpmpp_2m_sde',
  scheduler: 'simple'
} as const

/**
 * Adds the game's own detail passes after the first render. Faces fixes the faces on the render
 * as it is; high first upscales the image with an anime upscaler, shrinks it back to about one and
 * a half times the first size and runs a light second pass over it, then fixes the faces.
 */
function addQualityPass(workflow: Workflow, quality: ImageQuality): void {
  if (quality === 'fast') return
  const fixerImage: [string, number] = quality === 'high' ? ['26', 0] : ['8', 0]
  if (quality === 'high') addUpscalePass(workflow)
  workflow['33'] = {
    class_type: 'UltralyticsDetectorProvider',
    inputs: { model_name: 'segm/Anzhc%20Face%20seg%20640%20v2%20y8n.pt' }
  }
  workflow['20'] = {
    class_type: 'FaceDetailer',
    inputs: {
      image: fixerImage,
      model: ['100', 0],
      clip: ['100', 1],
      vae: ['1', 2],
      positive: ['4', 0],
      negative: ['5', 0],
      bbox_detector: ['33', 0],
      segm_detector_opt: ['33', 1],
      guide_size: 512,
      guide_size_for: true,
      max_size: 1024,
      seed: ['14', 0],
      ...refineSettings,
      denoise: 0.3,
      feather: 5,
      noise_mask: true,
      force_inpaint: true,
      bbox_threshold: 0.5,
      bbox_dilation: 10,
      bbox_crop_factor: 3,
      sam_detection_hint: 'center-1',
      sam_dilation: 0,
      sam_threshold: 0.93,
      sam_bbox_expansion: 0,
      sam_mask_hint_threshold: 0.7,
      sam_mask_hint_use_negative: 'False',
      drop_size: 10,
      wildcard: '',
      cycle: 1,
      inpaint_model: false,
      noise_mask_feather: 20,
      tiled_encode: false,
      tiled_decode: false
    }
  }
  workflow['41'].inputs.images = ['20', 0]
}

function addUpscalePass(workflow: Workflow): void {
  workflow['17'] = {
    class_type: 'UpscaleModelLoader',
    inputs: { model_name: 'RealESRGAN_x4plus_anime_6B.pth' }
  }
  workflow['16'] = {
    class_type: 'ImageUpscaleWithModel',
    inputs: { upscale_model: ['17', 0], image: ['8', 0] }
  }
  workflow['19'] = {
    class_type: 'ImageScaleBy',
    inputs: { image: ['16', 0], upscale_method: 'nearest-exact', scale_by: 0.35 }
  }
  workflow['25'] = {
    class_type: 'VAEEncode',
    inputs: { pixels: ['19', 0], vae: ['1', 2] }
  }
  workflow['23'] = {
    class_type: 'KSampler',
    inputs: {
      model: ['100', 0],
      positive: ['4', 0],
      negative: ['5', 0],
      latent_image: ['25', 0],
      seed: ['14', 0],
      ...refineSettings,
      denoise: 0.3
    }
  }
  workflow['26'] = {
    class_type: 'VAEDecode',
    inputs: { samples: ['23', 0], vae: ['1', 2] }
  }
}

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
  const settings = sceneImageSettingsOf(
    result.kind === 'missing' ? result.value : result.parsed
  )
  if (!settings) throw new Error('The saved Scene Image settings are invalid.')
  return settings
}

async function getRememberedLooks(): Promise<CharacterLook[]> {
  const path = join(modDataPath('scene-image'), 'characters.json')
  const result = await readJsonFile<unknown>(path, {
    malformed: {
      code: 'SCENE_IMAGE_CHARACTERS_INVALID',
      message: 'The remembered characters could not be parsed.'
    },
    unreadable: {
      code: 'SCENE_IMAGE_CHARACTERS_UNREADABLE',
      message: 'The remembered characters could not be read.'
    },
    onMissing: () => ({ looks: [] })
  })
  const value = result.kind === 'missing' ? result.value : result.parsed
  const looks =
    typeof value === 'object' && value !== null && 'looks' in value ? value.looks : []
  return Array.isArray(looks) ? looks.filter(isCharacterLook) : []
}

const MAX_GAME_CHARACTERS = 400

/**
 * The looks of every character the game keeps on disk: the player's own under data/characters and
 * the shipped cast beside the app, where an edited copy under data wins. Anything unreadable is
 * left out, so a layout this does not know yields no characters and nothing else breaks.
 */
async function getGameLooks(): Promise<CharacterLook[]> {
  try {
    const dataDir = dirname(dirname(modDataPath('scene-image')))
    const resources = (process as { resourcesPath?: string }).resourcesPath
    const roots = [
      join(dataDir, 'characters'),
      ...(resources ? [join(resources, 'assets', 'characters')] : []),
      join(dirname(dataDir), 'assets', 'characters')
    ]
    const files = new Map<string, string>()
    for (const root of roots) {
      let ids: string[]
      try {
        ids = await readdir(root)
      } catch {
        continue
      }
      for (const id of ids) {
        if (!files.has(id) && /^[A-Za-z0-9_-]+$/.test(id)) {
          files.set(id, join(root, id, 'character.json'))
        }
      }
    }
    const looks: CharacterLook[] = []
    for (const [id, file] of [...files].slice(0, MAX_GAME_CHARACTERS)) {
      try {
        const record: unknown = JSON.parse(await readFile(file, 'utf8'))
        if (typeof record !== 'object' || record === null) continue
        const look = lookOfCharacter(record, id)
        if (look && isCharacterLook(look)) looks.push(look)
      } catch {
        // A folder with no readable character.json is not a character.
      }
    }
    return looks
  } catch {
    return []
  }
}

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp'
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

/** Writes a finished image into the mod's images folder, named for when it was made and who is in it. */
async function keepImage(image: Uint8Array, label: unknown): Promise<void> {
  const type = imageTypeOf(image)
  const extension = (type && IMAGE_EXTENSIONS[type]) || 'img'
  const now = new Date()
  const stamp =
    `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}_` +
    `${twoDigits(now.getHours())}-${twoDigits(now.getMinutes())}-${twoDigits(now.getSeconds())}`
  const who = typeof label === 'string' ? label.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) : ''
  const folder = join(modDataPath('scene-image'), 'images')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, `${stamp}${who ? `_${who}` : ''}.${extension}`), image, {
    flag: 'wx'
  })
}

function errorCodeOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null
  return typeof error.code === 'string' ? error.code : null
}

export const invoke = {
  progress: ({ senderId }: InvokeContext) =>
    progressBySender.get(senderId) ?? { step: null, note: null },
  'get-settings': (_context: InvokeContext) => getSceneImageSettings(),
  'get-characters': async (_context: InvokeContext) => {
    let looks = await getGameLooks()
    for (const look of await getRememberedLooks()) looks = withLook(looks, look)
    return looks
  },
  'remember-characters': async (_context: InvokeContext, value: unknown) => {
    if (!Array.isArray(value) || !value.every(isCharacterLook)) {
      throw new Error('The characters to remember are not valid.')
    }
    let looks = await getRememberedLooks()
    for (const look of value) looks = withLook(looks, look)
    await writeAtomicJson(
      join(modDataPath('scene-image'), 'characters.json'),
      { looks },
      {
        code: 'SCENE_IMAGE_CHARACTERS_WRITE_FAILED',
        message: 'The remembered characters could not be saved.'
      }
    )
    return null
  },
  'save-settings': async (_context: InvokeContext, value: unknown) => {
    const settings = sceneImageSettingsOf(value)
    if (!settings) throw new Error('The submitted Scene Image settings are invalid.')
    const path = join(modDataPath('scene-image'), 'settings.json')
    await writeAtomicJson(path, settings, {
      code: 'SCENE_IMAGE_SETTINGS_WRITE_FAILED',
      message: 'Scene Image settings could not be saved.'
    })
    return settings
  },
  render: async (
    { id, senderId, signal }: InvokeContext,
    positive: unknown,
    negative: unknown,
    styleLoraStrength: unknown,
    label?: unknown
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

    const progress: Progress = { step: null, note: null }
    progressBySender.set(senderId, progress)
    try {
      const settings = await getSceneImageSettings()
      let quality = settings.imageQuality
      const template = await readFile(workflowPath, 'utf8')

      for (;;) {
        const workflow = JSON.parse(template) as Workflow
        const styleLora = workflow['3']
        if (!styleLora || !styleLora.inputs) {
          throw new Error('The Style LoRA node is missing from the scene workflow.')
        }
        styleLora.inputs.strength_model = styleLoraStrength
        styleLora.inputs.strength_clip = styleLoraStrength
        addQualityPass(workflow, quality)

        try {
          const image = await renderComfyImage(
            id,
            {
              workflow,
              nodes: {
                saveImage: '41',
                positivePrompt: '4',
                negativePrompt: '5',
                seed: '14',
                characterLora: '100'
              },
              prompts: { positive, negative },
              seed: Math.floor(Math.random() * Number.MAX_SAFE_INTEGER),
              lora: null
            },
            {
              signal,
              onProgress: (step) => {
                progress.step = step
              }
            }
          )
          if (settings.saveImages) {
            try {
              await keepImage(image, label)
            } catch {
              // A picture that could not be saved is still shown.
            }
          }
          return image
        } catch (error) {
          const code = errorCodeOf(error)
          if (
            quality !== 'fast' &&
            (code === 'COMFY_NODES_MISSING' || code === 'COMFY_MODEL_MISSING')
          ) {
            quality = 'fast'
            progress.note =
              'The face fixer needs ComfyUI nodes or models this install lacks, so Fast was used.'
          } else {
            throw error
          }
          progress.step = null
        }
      }
    } finally {
      progressBySender.delete(senderId)
    }
  }
}
