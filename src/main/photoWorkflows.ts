import type { ComfyRenderRequest } from '@vx/modkit/main'
import {
  GAME_PHOTO_CHECKPOINT, GAME_PHOTO_LORA, type PhotoSampler, type PhotoSettings
} from '../shared/photoSettings'
import type { PhotoOrientation } from '../shared/photoTypes'
import animaSoloWorkflow from '../../assets/photo/characterPhotoAnima.json'
import animaGroupWorkflow from '../../assets/photo/characterPhotoAnimaDuo.json'

type Workflow = ComfyRenderRequest['workflow']

export const ANIMA_PHOTO_NODES = { saveImage: '41', positivePrompt: '4', negativePrompt: '5', seed: '7' } as const

function tuneSampler(workflow: Workflow, sampling: PhotoSampler): void {
  const { steps, cfg, sampler, scheduler } = sampling
  Object.assign(workflow['7'].inputs, { steps, cfg, sampler_name: sampler, scheduler })
}

function setStyleLora(workflow: Workflow, name: string, weight: number): void {
  Object.assign(workflow['3'].inputs, { lora_name: name, strength_model: weight, strength_clip: weight })
}

/** Removes the style adapter and connects each consumer to the matching upstream output. */
function withoutStyleLora(workflow: Workflow): void {
  const { model, clip } = workflow['3'].inputs
  const inputs = [model, clip]
  delete workflow['3']
  for (const node of Object.values(workflow)) {
    for (const [key, value] of Object.entries(node.inputs)) {
      if (Array.isArray(value) && value[0] === '3' && (value[1] === 0 || value[1] === 1)) {
        node.inputs[key] = inputs[value[1]]
      }
    }
  }
}

export function configuredSdxlWorkflow(graph: Workflow, settings: PhotoSettings['sdxl']): Workflow {
  const workflow = structuredClone(graph)
  if (settings.checkpoint && settings.checkpoint !== GAME_PHOTO_CHECKPOINT) {
    workflow['1'].inputs.ckpt_name = settings.checkpoint
  }
  if (settings.lora === '') withoutStyleLora(workflow)
  else if (settings.lora && settings.lora !== GAME_PHOTO_LORA) {
    setStyleLora(workflow, settings.lora, settings.loraWeight)
  }
  tuneSampler(workflow, settings.sampling)
  return workflow
}

/**
 * Refines the ppm composition with each character's LoRA under their own existing half mask.
 * ppm uses one model for the base composition, so each adapter gets a separate masked sampler.
 */
export function withHalfLoras(
  workflow: Workflow, loras: readonly ComfyRenderRequest['lora'][]
): Workflow {
  let latent = workflow['8'].inputs.samples
  for (const [index, lora] of loras.entries()) {
    if (!lora) continue
    const half = index === 0 ? '50' : '51'
    const mask = index === 0 ? '74' : '75'
    const loader = String(101 + index * 3)
    const masked = String(102 + index * 3)
    const sample = String(103 + index * 3)
    workflow[loader] = {
      class_type: 'LoraLoader',
      inputs: {
        model: workflow['70'].inputs.model, clip: workflow[half].inputs.clip,
        lora_name: lora.name, strength_model: lora.weight, strength_clip: lora.weight
      }
    }
    workflow[half].inputs.clip = [loader, 1]
    workflow[masked] = {
      class_type: 'SetLatentNoiseMask',
      inputs: { samples: latent, mask: [mask, 0] }
    }
    workflow[sample] = {
      class_type: 'KSampler',
      inputs: {
        ...workflow['7'].inputs, model: [loader, 0], positive: [half, 0],
        latent_image: [masked, 0], denoise: 0.35
      }
    }
    latent = [sample, 0]
  }
  workflow['8'].inputs.samples = latent
  return workflow
}

export function animaWorkflow(
  settings: PhotoSettings['anima'],
  group: boolean,
  orientation: PhotoOrientation
): Workflow {
  const workflow = structuredClone(group ? animaGroupWorkflow : animaSoloWorkflow) as Workflow
  workflow['1'].inputs.unet_name = settings.diffusionModel
  workflow['2'].inputs.clip_name = settings.textEncoder
  workflow['6'].inputs.vae_name = settings.vae
  if (settings.lora) setStyleLora(workflow, settings.lora, settings.loraWeight)
  else withoutStyleLora(workflow)
  tuneSampler(workflow, settings.sampling)
  const [width, height] = orientation === 'wide' ? [1216, 832] : [832, 1216]
  Object.assign(workflow['15'].inputs, { width, height })
  return workflow
}
