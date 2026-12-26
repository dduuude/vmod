import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renderComfyImage, type InvokeContext } from '@vx/modkit/main'

const progressBySender = new Map<number, string | null>()
const workflowPath = join(__dirname, 'assets', 'scene-image.json')

export const invoke = {
  progress: ({ senderId }: InvokeContext) => ({
    step: progressBySender.get(senderId) ?? null
  }),
  render: async (
    { id, senderId, signal }: InvokeContext,
    positive: unknown,
    negative: unknown
  ): Promise<Uint8Array> => {
    if (typeof positive !== 'string' || !positive.trim()) {
      throw new Error('A positive prompt is required.')
    }
    if (typeof negative !== 'string') {
      throw new Error('The negative prompt must be text.')
    }

    progressBySender.set(senderId, null)
    try {
      const workflow = JSON.parse(await readFile(workflowPath, 'utf8'))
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
