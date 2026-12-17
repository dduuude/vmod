import type { ScenePhotoShot } from '../../shared/photoScene'
import { refreshPhotoPpm } from './photoPpm'
import { photoInvoke } from './photoInvoke'
import { rememberPhotoOrientation } from './photoOrientation'
import { isWebpPhoto, photoUrl, WEBP_QUALITY } from '../../shared/photoFiles'
import type { PhotoRenderOptions } from '../../shared/photoTypes'
import type { Result, Character } from '@vx/modkit/shared'

/**
 * Renders one picture, and stores it as WebP where its name asks for that.
 *
 * ComfyUI only saves PNG, and main has no image encoder, so the renderer does it with
 * Chromium's own: main reads it the PNG that just landed, it encodes that, and hands the bytes
 * back to be kept in its place. The bytes come over IPC rather than from the mod's protocol: the
 * page's policy refuses that fetch, and a canvas drawn from another origin cannot be encoded.
 *
 * A failed encode is not a failed photo: the PNG stays, and every reader takes whichever of the
 * two is on disk.
 */
export async function renderPhoto(
  playthroughId: string,
  character: Character,
  tier: string,
  scene: string,
  file: string,
  companions: readonly Character[] = [],
  options?: PhotoRenderOptions,
  sceneShot?: ScenePhotoShot
): Promise<Result<string>> {
  // A new photo of her alone is given its shape first, so its waiting frame already has it.
  if (!sceneShot && !companions.length && !options?.orientation && !options?.prompts) {
    const shape = await photoInvoke('soloOrientation', [character, tier, scene])
    if (shape.ok) {
      rememberPhotoOrientation(photoUrl(playthroughId, character.charId, file), shape.data)
      options = { ...options, orientation: shape.data }
    }
  }
  const renderOptions: [PhotoRenderOptions?, ScenePhotoShot?] = sceneShot ? [options, sceneShot] : [options]
  const result = companions.length
    ? await photoInvoke('generateGroup', [playthroughId, character, companions, tier, scene, file, ...renderOptions])
    : await photoInvoke('generate', [playthroughId, character, tier, scene, file, ...renderOptions])
  if (companions.length && !result.ok) await refreshPhotoPpm()
  if (result.ok && isWebpPhoto(file)) await encodeWebp(playthroughId, character.charId, file)
  return result
}

async function encodeWebp(playthroughId: string, charId: string, file: string): Promise<void> {
  try {
    const png = await photoInvoke('read', [playthroughId, charId, file])
    if (!png.ok) throw new Error(`could not read it back: ${png.error.code}`)
    const bytes = await encodePhotoWebp(png.data)
    const stored = await photoInvoke('storeWebp', [playthroughId, charId, file, bytes])
    if (!stored.ok) throw new Error(`${stored.error.code}: ${stored.error.message}`)
  } catch (error) {
    console.warn(`[photo] kept ${file} as PNG: ${String(error)}`)
  }
}

/** Encodes photo bytes with Chromium, leaving the caller's original on refusal. */
export async function encodePhotoWebp(png: Uint8Array): Promise<Uint8Array> {
  const blob = new Blob([new Uint8Array(png)], { type: 'image/png' })
  const bitmap = await createImageBitmap(blob)
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  try {
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not open an image canvas.')
    context.drawImage(bitmap, 0, 0)
  } finally {
    bitmap.close()
  }
  const webp = await canvas.convertToBlob({ type: 'image/webp', quality: WEBP_QUALITY })
  if (webp.type !== 'image/webp') throw new Error(`the encoder gave ${webp.type}`)
  return new Uint8Array(await webp.arrayBuffer())
}
