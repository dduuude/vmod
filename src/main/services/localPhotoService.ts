import { sceneDressed, readScenePhoto, sceneFixedOutfit, scenePictured, type ScenePhotoShot } from '../../shared/photoScene'
import { randomBytes, randomUUID } from 'crypto'
import { mkdir, readdir, readFile, rm, stat } from 'fs/promises'
import { dirname, join } from 'path'
import {
  characterLoraOf,
  SAFE_NUMERIC_ID,
  appError,
  imageTypeOf,
  type Character,
  assertSafeCharId,
  assertSafePlaythroughId
} from '@vx/modkit/shared'
import {
  isPhotoFile,
  isPhotoSidecar,
  photoSidecarOf,
  isWebpPhoto,
  pngPhotoOf,
} from '../../shared/photoFiles'
import {
  PHOTO_PROMPT_LIMIT,
  type PhotoInfo,
  type PhotoLoraChange,
  type PhotoPpmState,
  type PhotoOrientation,
  type PhotoRenderOptions,
  type PhotoSidecar
} from '../../shared/photoTypes'
import { photoGenerationOn, photoSwitches, PHOTO_FEATURE_ID } from '../../shared/photoSwitches'
import { isPhotoTier, type PhotoTier } from '../../shared/photoGate'
import { animaFramingTags, buildAnimaPhotoPrompt, buildDuoPhotoPrompt, buildPhotoPrompt, duoOrder, faceHalfOf, sceneDuoParts, scenePhotoSentence, scenePhotoText, sceneShotTags, sceneWardrobeTexts, soloOrientationOf, withAftermathTags } from '../../shared/photoPrompt'
import { unreadPhotoParts } from '../../shared/photoPose'
import {
  beginPhotoFile, copyPhotoFile, dropPhotoTwins, findPhotoImage, findPhotoSidecar,
  getPhotoPath, getPhotosPath, getPhotosRoot, legacyPhotosRoot, movePhotoFiles,
  playerFolder, photoCharacters, photoMoveSettled, photoNames, photoFileRendering, photoPlaythroughPath, photoReferences, readPhotoImage, readPhotoSidecar
} from '../photoFiles'
import {
  parsePlayerLook, parsePlayerPrompts, playerPerson, PLAYER_LOOK_FIELDS, unclothedWordIn, type PlayerPortraitDraw
} from '../../shared/photoPlayerLook'
import { copyPlayerPhotoFolder, keepPlayerPortrait, readPlayerPortrait } from '../photoPlayerPortrait'
import { withBodySetting } from '../bodySetting'
import {
  comfyModelFiles,
  comfyNodePackState,
  renderComfyImage,
  writeAtomicBytes,
  type ComfyRenderRequest
} from '@vx/modkit/main'
import { ANIMA_GROUP_MAX, type PhotoConfiguration, type PhotoSettings } from '../../shared/photoSettings'
import { photoConfiguration, photoRenderConfiguration } from '../photoSettings'
import { ANIMA_PHOTO_NODES, animaWorkflow, configuredSdxlWorkflow, withHalfLoras } from '../photoWorkflows'
import { PPM_PACK } from '../photoNodePack'
import { recoverPhotoSwap, replacePhotoFiles } from '../photoSwap'
import soloWorkflow from '../../../assets/workflows/characterPhoto.json'
import wideDuoWorkflow from '../../../assets/photo/characterPhotoDuoWide.json'
import ppmPortraitWorkflow from '../../../assets/photo/characterPhotoDuoPpm.json'

/**
 * Photo owns its graphs, prompts and playthrough destinations. The kit queues each graph,
 * starts ComfyUI and returns checked image bytes; Photo keeps them atomically. A duo supplies
 * each girl's prompt through extra text nodes, and the renderer handles WebP encoding.
 */

/** Shared node ids filled in Photo’s solo and ppm graphs. */
const DUO_PHOTO_NODE = {
  seed: '14',
  positivePrompt: '4',
  negativePrompt: '5',
  saveImage: '41'
} as const

/** Node ids overwritten in `assets/workflows/characterPhoto.json`. */
const PHOTO_NODE = { ...DUO_PHOTO_NODE, characterLora: '100' } as const

/** The latent node in `assets/workflows/characterPhoto.json`, laid on its side for a wide one. */
const PHOTO_LATENT_NODE = '15'

/** The solo graph at 1216x832, a copy so the imported graph stays as shipped. */
function wideSoloWorkflow(): ComfyRenderRequest['workflow'] {
  const workflow = structuredClone(soloWorkflow) as ComfyRenderRequest['workflow']
  const latent = workflow[PHOTO_LATENT_NODE]
  latent.inputs = { ...latent.inputs, width: 1216, height: 832 }
  return workflow
}

/** Refuses a name this app would not have minted, before it is joined onto a folder path. */
function assertPhotoFile(file: string): void {
  if (!isPhotoFile(file)) {
    throw appError('PHOTO_FILE_INVALID', 'That is not a picture this game would have named.', file)
  }
}

/**
 * Names handed out but not yet on disk. Two pictures reserved in the same tick would otherwise
 * read the same folder and pick the same number; the render that finished second would land on
 * the first one's file and one bubble would show the other's picture.
 */
const reservedPhotoNames = new Map<string, Set<string>>()
/**
 * Every name handed out since launch. A picture can land before any save names it (a save during
 * a scene waits for the next decision), so the sweep leaves these for a later launch.
 */
const mintedThisRun = new Set<string>()
const mintedKey = (pid: string, charId: string, file: string): string =>
  `${pid}/${charId}/${pngPhotoOf(file)}`

/** The names already spoken for in one girl's folder: what is on disk, and what is in flight. */
async function takenPhotoNames(playthroughId: string, charId: string): Promise<string[]> {
  const folder = getPhotosPath(playthroughId, charId)
  await movePhotoFiles(playthroughId)
  const onDisk = [...await photoNames(folder),
    ...await photoNames(join(legacyPhotosRoot(playthroughId), charId))]
  return [...onDisk, ...(reservedPhotoNames.get(folder) ?? [])]
}

/**
 * Reserves a random identity before a waiting bubble is saved. Disk files, checkpoints and
 * other reservations all count as taken, including another image format with the same stem.
 */
export async function reservePhotoName(
  playthroughId: string,
  character: Character,
  inSave: unknown = []
): Promise<string> {
  assertSafeCharId(character.charId)
  assertSafePlaythroughId(playthroughId)
  // The names the save already points at count as taken too, file or no file: a picture that
  // never reached this folder — a render cut short, a save carried over without its pictures —
  // must not have its name handed to the next one, or both bubbles show the new picture.
  const saved = Array.isArray(inSave)
    ? inSave.filter((name): name is string => typeof name === 'string' && isPhotoFile(name))
    : []
  // An unreadable save must not stop new photos: a random name is all but certain to be free anyway.
  const referenced = await photoReferences(playthroughId).then(refs => refs.all, () => new Set<string>())
  const taken = new Set([...(await takenPhotoNames(playthroughId, character.charId)), ...saved,
    ...referenced].map(name => pngPhotoOf(name.replace(/\.json$/, '.png'))))
  const folder = getPhotosPath(playthroughId, character.charId)
  const held = reservedPhotoNames.get(folder) ?? new Set<string>()
  reservedPhotoNames.set(folder, held)
  let file: string
  do {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
    let id = ''
    while (id.length < 10) {
      for (const byte of randomBytes(16)) {
        if (byte < 252 && id.length < 10) id += alphabet[byte % 36]
      }
    }
    file = `${id}.${photoSwitches().webp ? 'webp' : 'png'}`
  } while (taken.has(pngPhotoOf(file)) || [...held].some(name => pngPhotoOf(name) === pngPhotoOf(file)))
  held.add(file)
  mintedThisRun.add(mintedKey(playthroughId, character.charId, file))
  return file
}

const redrawTemps = new Set<string>()

/** Holds a throwaway render until its replacement or cancellation has finished. */
export async function reserveRedrawName(pid: string, character: Character, saved: readonly string[]): Promise<string> {
  const file = await reservePhotoName(pid, character, saved)
  redrawTemps.add(getPhotoPath(pid, character.charId, file))
  return file
}

/** Commits a complete temporary render under the original identity, without changing a save. */
export async function replacePhoto(pid: string, charId: string, file: string, temporary: string, signal?: AbortSignal): Promise<void> {
  assertSafePlaythroughId(pid)
  assertSafeCharId(charId)
  assertPhotoFile(file)
  assertPhotoFile(temporary)
  if (!redrawTemps.has(getPhotoPath(pid, charId, temporary))) {
    throw appError('PHOTO_FILE_INVALID', 'That redraw is no longer waiting.')
  }
  const release = beginPhotoFile(pid, charId, file)
  try {
    await movePhotoFiles(pid)
    await replacePhotoFiles(pid, charId, file, temporary, signal)
  } finally { release() }
}

/**
 * Whether a picture a bubble is still waiting for actually arrived. The renderer asks on load:
 * a render that finished after the last save wrote its file and told nobody, and this is how
 * the bubble finds it again.
 */
export async function photoLanded(
  playthroughId: string,
  charId: string,
  file: string
): Promise<boolean> {
  assertSafeCharId(charId)
  assertSafePlaythroughId(playthroughId)
  if (!isPhotoFile(file)) return false
  // A WebP the renderer never got to encode is still there as its PNG.
  return (await findPhotoImage(playthroughId, charId, file)) !== null
}

/**
 * The bytes of a picture that just landed, for the renderer to encode as WebP: the page may not
 * fetch the mod's own protocol, and a picture drawn from it would taint the canvas it is encoded on.
 */
export async function readPhotoBytes(
  playthroughId: string,
  charId: string,
  file: string
): Promise<Uint8Array> {
  assertSafeCharId(charId)
  assertSafePlaythroughId(playthroughId)
  assertPhotoFile(file)
  return readPhotoImage(playthroughId, charId, file)
}

/**
 * Keeps the WebP the renderer encoded from a picture's PNG, and drops the PNG. Only for a name
 * that asked to be WebP, and only bytes that are one: anything else leaves the PNG standing.
 */
export async function storeWebpPhoto(
  playthroughId: string,
  charId: string,
  file: string,
  bytes: Uint8Array
): Promise<void> {
  assertSafeCharId(charId)
  assertSafePlaythroughId(playthroughId)
  if (!isWebpPhoto(file)) {
    throw appError('PHOTO_FILE_INVALID', 'That picture was not meant to be WebP.', file)
  }
  if (!(bytes instanceof Uint8Array) || imageTypeOf(bytes) !== 'image/webp') {
    throw appError('PHOTO_NOT_WEBP', 'The encoded picture is not a WebP.', file)
  }
  await movePhotoFiles(playthroughId)
  await mkdir(getPhotosPath(playthroughId, charId), { recursive: true })
  const path = getPhotoPath(playthroughId, charId, file)
  await writeAtomicBytes(path, bytes, {
    code: 'PHOTO_WRITE_FAILED',
    message: 'Could not save the photo as WebP.'
  })
  await dropPhotoTwins(path)
}

/** Validates and normalizes a picked or pasted image before keeping it with the thread's photos. */
export async function importChatPhoto(
  playthroughId: string,
  charId: string,
  bytes: Uint8Array
): Promise<{ file: string; data: string }> {
  assertSafePlaythroughId(playthroughId)
  assertSafeCharId(charId)
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > 20 * 1024 * 1024 || !imageTypeOf(bytes)) {
    throw appError('PHOTO_FILE_INVALID', 'Choose a PNG, JPEG or WebP image up to 20 MB.')
  }
  let prepared: Buffer
  try {
    const { default: sharp } = await import('sharp')
    const image = sharp(bytes, { limitInputPixels: 40_000_000 })
    const { width, height, pages } = await image.metadata()
    if (!width || !height || width * height > 40_000_000 || (pages ?? 1) > 1) {
      throw Error('Use a still image of up to 40 megapixels.')
    }
    prepared = await image.autoOrient()
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 90 }).toBuffer()
  } catch {
    throw appError('PHOTO_FILE_INVALID', 'Use a readable still image of up to 40 megapixels.')
  }
  const root = await stat(photoPlaythroughPath(playthroughId)).catch(() => null)
  if (!root?.isDirectory()) throw appError('PHOTO_WRITE_FAILED', 'This playthrough is no longer available.')
  // The numbered form the photo names accept, under a name no picture of hers can have.
  const file = `upload${randomUUID().replaceAll('-', '')}_chat_001.webp`
  // The message naming it may not be saved yet, so this run's sweeps leave it.
  mintedThisRun.add(mintedKey(playthroughId, charId, file))
  await storeWebpPhoto(playthroughId, charId, file, prepared)
  return { file, data: prepared.toString('base64') }
}

/**
 * Copies the pictures each of `charIds` sent in one playthrough into another: a semester
 * continued from the one before carries its threads and feeds over, and the pictures on them
 * are files in the old playthrough's folder. A girl who sent none has nothing to copy, and a
 * picture already there is left as it is. With no `charIds`, every girl with a folder there.
 */
export async function carryPhotos(
  fromPlaythroughId: string,
  toPlaythroughId: string,
  charIds?: readonly string[]
): Promise<void> {
  assertSafePlaythroughId(fromPlaythroughId)
  assertSafePlaythroughId(toPlaythroughId)
  await movePhotoFiles(fromPlaythroughId)
  await movePhotoFiles(toPlaythroughId)
  await copyPlayerPhotoFolder(playerFolder(fromPlaythroughId), playerFolder(toPlaythroughId), true)
  const roots = [getPhotosRoot(fromPlaythroughId), legacyPhotosRoot(fromPlaythroughId)]
  const who = charIds ?? [...new Set((await Promise.all(roots.map(photoCharacters))).flat())]
  for (const charId of who) {
    assertSafeCharId(charId)
    const sources = new Map<string, string>()
    for (const root of roots) {
      for (const file of await photoNames(join(root, charId))) {
        if (!sources.has(file)) sources.set(file, join(root, charId, file))
      }
    }
    for (const [file, source] of sources) {
      if (!isPhotoSidecar(file)) {
        await copyPhotoFile(source, getPhotoPath(toPlaythroughId, charId, file), true)
      }
    }
    for (const [file, source] of sources) {
      if (!isPhotoSidecar(file) || !(await readPhotoSidecar(source))) continue
      const stem = file.replace(/\.json$/, '')
      const targetImage = await findPhotoImage(toPlaythroughId, charId, `${stem}.png`)
      if (!targetImage) continue
      let matched = false
      for (const name of [`${stem}.webp`, `${stem}.png`]) {
        const sourceImage = sources.get(name)
        if (sourceImage && (await readFile(sourceImage)).equals(await readFile(targetImage))) {
          matched = true
          break
        }
      }
      if (matched) await copyPhotoFile(source, getPhotoPath(toPlaythroughId, charId, file), true)
    }
  }
}

/** Whether an override value is a plain record of fields. */
function isOverrideRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Refuses malformed redraw overrides before a render is queued or started. */
export function validatePhotoOverrides(
  value: unknown,
  duo: boolean
): asserts value is PhotoRenderOptions {
  const invalid = (): never => {
    throw appError('PHOTO_OVERRIDE_INVALID', 'The photo seed, prompts, orientation or couple method are invalid.')
  }
  if (!isOverrideRecord(value)) invalid()
  const overrides = value as Record<string, unknown>
  if (Object.keys(overrides).some((key) => !['seed', 'prompts', 'orientation', 'couple', 'engine', 'noLora'].includes(key))) {
    invalid()
  }
  if (
    overrides.seed !== undefined &&
    (!Number.isSafeInteger(overrides.seed) || (overrides.seed as number) < 0)
  ) {
    invalid()
  }
  if (
    overrides.orientation !== undefined &&
    overrides.orientation !== 'portrait' &&
    overrides.orientation !== 'wide'
  ) {
    invalid()
  }
  if (overrides.engine !== undefined && overrides.engine !== 'anima') invalid()
  if (overrides.noLora !== undefined && overrides.noLora !== true) invalid()
  if (overrides.couple !== undefined &&
      (!duo || overrides.couple !== 'ppm' || overrides.engine === 'anima')) invalid()
  if (overrides.prompts === undefined) return
  if (!isOverrideRecord(overrides.prompts)) invalid()
  const prompts = overrides.prompts as Record<string, unknown>
  const keys = duo && overrides.engine !== 'anima' ? ['positive', 'negative', 'left', 'right'] : ['positive', 'negative']
  if (Object.keys(prompts).some((key) => !keys.includes(key))) invalid()
  // A photo of two may leave out its halves: a friend the poster drew alone has none.
  for (const key of keys) {
    if (prompts[key] === undefined && (key === 'left' || key === 'right')) continue
    if (typeof prompts[key] !== 'string' || prompts[key].length > PHOTO_PROMPT_LIMIT) invalid()
  }
  if (!(prompts.positive as string).trim()) invalid()
}

/**
 * The shape a new photo of her alone is drawn in, settled before it is drawn so the screen can
 * hold its place in that shape. Read off the prompt the photo will be drawn from.
 */
export async function soloPhotoOrientation(
  character: Character,
  tier: string,
  photoPrompt: string
): Promise<PhotoOrientation> {
  if (!isPhotoTier(tier) || !photoPrompt.trim()) return 'portrait'
  const { engine } = await photoConfiguration()
  const person = await withBodySetting(character)
  return soloOrientationOf(engine === 'anima'
    ? animaFramingTags(person, tier, photoPrompt).join(', ')
    : buildPhotoPrompt(person, tier, photoPrompt).positive, Math.random())
}

/** A scene picture retains its ending's engine even if Configure changes before it draws. */
async function scenePhotoConfiguration(shot: ScenePhotoShot): Promise<PhotoConfiguration> {
  // Drawn only on the engine in use now, so a redraw never makes ComfyUI load the other model.
  const config = await photoConfiguration(false, true)
  if (config.engine !== shot.engine) {
    const name = shot.engine === 'anima' ? 'Anima' : 'SDXL'
    throw appError('PHOTO_ENGINE_UNAVAILABLE', `Drawn with ${name}. Switch to ${name} in Photo Feature’s Configure dialog to redraw it.`)
  }
  return config
}

/**
 * A scene picture's shot, and who it draws: everyone passed in, or the others alone where the
 * poster, passed first for the folder it is kept in, took it.
 */
function checkedScenePhoto(
  value: ScenePhotoShot | undefined, people: readonly [Character, ...Character[]]
): { shot?: ScenePhotoShot; pictured: Character[] } {
  if (value === undefined) return { pictured: [...people] }
  const shot = readScenePhoto(value)
  const pictured = shot ? scenePictured(shot, people) : []
  if (!shot || !pictured.length || shot.people.length !== pictured.length ||
      pictured.some(person => !shot.people.some(moment => moment.key === person.charId))) {
    throw appError('PHOTO_GROUP_INVALID', 'The scene photo’s people do not match.')
  }
  return { shot, pictured }
}

function sceneDuoDescriptions(shot: ScenePhotoShot | undefined, left: Character, right: Character):
  [string, string] | undefined {
  if (!shot || shot.framing) return
  const people = [left, right]
  return [scenePhotoSentence(shot, left.charId, people), scenePhotoSentence(shot, right.charId, people)]
}

/**
 * Renders one picture she texted the reader, into the playthrough's own photo folder.
 *
 * The tier has already been settled against the save by `photoGate`; nothing here re-opens it.
 *
 * `file` is the name {@link reservePhotoName} already handed the bubble that is waiting for
 * this picture, so the two agree before the render starts rather than after it lands.
 */
export async function generatePhoto(
  playthroughId: string,
  character: Character,
  tier: string,
  photoPrompt: string,
  file: string,
  options: { signal?: AbortSignal; onProgress?: (step: string) => void } = {},
  overrides: PhotoRenderOptions = {},
  checkedConfiguration?: PhotoConfiguration,
  sceneInput?: ScenePhotoShot
): Promise<string> {
  validatePhotoOverrides(overrides, false)
  assertSafeCharId(character.charId)
  assertSafePlaythroughId(playthroughId)
  if (!isPhotoTier(tier)) {
    throw appError('PHOTO_TIER_UNKNOWN', `"${String(tier)}" is not a photo tier.`, tier)
  }
  if (!photoPrompt.trim()) {
    throw appError('PHOTO_PROMPT_MISSING', 'There is nothing to take a picture of.')
  }
  if (options.signal?.aborted) throw appError('CANCELLED', 'Generation was cancelled.')
  options.onProgress?.('Preparing')

  assertPhotoFile(file)
  const { shot, pictured: [subject] } = checkedScenePhoto(sceneInput, [character])
  return soloPhoto(playthroughId, character.charId, subject, tier, photoPrompt, file, options, overrides,
    checkedConfiguration, shot)
}

/** Draws one person into `folder`: her own photo, or a friend the poster took a picture of. */
async function soloPhoto(
  playthroughId: string,
  folder: string,
  character: Character,
  tier: PhotoTier,
  photoPrompt: string,
  file: string,
  options: { signal?: AbortSignal; onProgress?: (step: string) => void },
  overrides: PhotoRenderOptions,
  checkedConfiguration: PhotoConfiguration | undefined,
  shot: ScenePhotoShot | undefined
): Promise<string> {
  // Each photo gets its own seed; her tags and LoRA hold her together.
  const seed = overrides.seed ?? Math.floor(Math.random() * Number.MAX_SAFE_INTEGER)
  const config = shot ? await scenePhotoConfiguration(shot) : checkedConfiguration ?? await photoRenderConfiguration()
  if (shot) photoPrompt = scenePhotoText(shot, [character])
  if (config.engine === 'anima') {
    return generateAnimaPhoto(playthroughId, [character], tier, photoPrompt, file, options,
      config.settings.anima, seed, overrides, shot, folder)
  }
  if (overrides.engine === 'anima') overrides = { ...overrides, prompts: undefined }

  const lora = overrides.noLora ? null : characterLoraOf(character)
  const prompts = overrides.prompts
    ? { positive: overrides.prompts.positive, negative: overrides.prompts.negative }
    : withAftermathTags(buildPhotoPrompt(await withBodySetting(sceneDressed(character, shot, tier)), tier, photoPrompt), shot, tier)
  if (!overrides.prompts) {
    const unread = unreadPhotoParts(photoPrompt, tier)
    if (unread.length > 0) console.log(`[photo] no tags read for ${unread.join(' or ')}: "${photoPrompt}"`)
  }

  // A new photo takes its shape off its prompt; a redraw keeps the one asked for, or the
  // portrait every redraw had before shapes, when its prompts come without one.
  const wide = overrides.orientation
    ? overrides.orientation === 'wide'
    : !overrides.prompts && soloOrientationOf(prompts.positive, Math.random()) === 'wide'
  await renderPhotoImage(playthroughId, folder, file,
    sdxlSoloRequest(config.settings.sdxl, wide, prompts, seed, lora), {
    schemaVersion: 1, seed, tier, ...prompts, ...(lora ? { lora } : {}),
    ...(wide ? { orientation: 'wide' as const } : {}),
    ...(checkedConfiguration || folder !== character.charId ? { people: [character.charId] } : {})
  }, options)

  return finishPhoto(playthroughId, folder, file)
}

/** Builds the same SDXL solo graph for a photo and a reader portrait. */
function sdxlSoloRequest(
  settings: PhotoSettings['sdxl'], wide: boolean, prompts: ComfyRenderRequest['prompts'],
  seed: number, lora: ComfyRenderRequest['lora']
): ComfyRenderRequest {
  return {
    workflow: configuredSdxlWorkflow(wide ? wideSoloWorkflow() : soloWorkflow, settings),
    nodes: PHOTO_NODE, prompts, seed, lora
  }
}

/** Builds an Anima request with only the engine's own style adapter. */
function animaPhotoRequest(
  settings: PhotoSettings['anima'], group: boolean, orientation: PhotoOrientation,
  prompts: ComfyRenderRequest['prompts'], seed: number
): ComfyRenderRequest {
  return { workflow: animaWorkflow(settings, group, orientation), nodes: ANIMA_PHOTO_NODES, prompts, seed }
}

/** Checks the renderer and its available LoRAs without starting a render. */
export async function playerPortraitSetup() {
  const config = await photoConfiguration()
  try {
    return { configured: config.settings.engine, engine: config.engine, loras: await comfyModelFiles('loras', true) }
  } catch {
    return { configured: config.settings.engine, engine: config.engine, loras: null }
  }
}

/** Checks the recorded portrait against the adapter the active engine would now use. */
export async function playerPortraitLoraChange(pid: string, draw: PlayerPortraitDraw): Promise<PhotoLoraChange | null> {
  const previous = (await readPlayerPortrait(pid))?.info
  const config = await photoRenderConfiguration()
  if (!previous || (previous.engine ?? 'sdxl') !== config.engine) return null
  const drawn = previous.lora?.name
  const now = config.engine === 'anima' ? config.settings.anima.lora : draw.look?.lora?.name
  return drawn ? loraChange(config.engine, drawn, now ?? null) : missingLora(config.engine, [now])
}

/** Draws a clothed portrait using Photo's solo graph and commits it to the reader's folder. */
export async function drawPlayerPortrait(
  pid: string, input: PlayerPortraitDraw, options: { signal: AbortSignal; onProgress?: (step: string) => void }
): Promise<string> {
  assertSafePlaythroughId(pid)
  const look = parsePlayerLook(input?.look)
  const edited = input?.prompts === undefined ? undefined : parsePlayerPrompts(input.prompts)
  if (edited === null) {
    const word = unclothedWordIn(String((input.prompts as { positive?: unknown })?.positive ?? ''))
    throw appError('PHOTO_LOOK_INVALID', word
      ? `Your portrait is always clothed, so “${word}” can’t be used.`
      : 'Enter a prompt for your portrait.')
  }
  if (!look || (input.gender !== 'male' && input.gender !== 'female') ||
      typeof input.name !== 'string' || input.name.length > 160 || typeof input.sameSeed !== 'boolean') {
    throw appError('PHOTO_LOOK_INVALID', 'Enter clothing and appearance tags for your portrait.')
  }
  if (!photoGenerationOn()) throw appError('PHOTO_DISABLED', 'Photo generation is switched off.')
  options.signal.throwIfAborted()
  options.onProgress?.('Preparing')
  const config = await photoRenderConfiguration()
  const was = input.sameSeed ? (await readPlayerPortrait(pid))?.info : null
  if (input.sameSeed && (!was || (was.engine ?? 'sdxl') !== config.engine)) {
    throw appError('PHOTO_ENGINE_CHANGED', 'The photo engine changed. Redraw with a new seed.')
  }
  const seed = was?.seed ?? Math.floor(Math.random() * Number.MAX_SAFE_INTEGER)
  const person = playerPerson(look, input.gender, input.name)
  const scene = 'A waist-up portrait in everyday clothes, looking at the viewer on campus with a softly blurred background.'
  const anima = config.engine === 'anima'
  const style = config.settings.anima
  const lora = anima
    ? !input.skipLora && style.lora ? { name: style.lora, weight: style.loraWeight } : null
    : input.skipLora ? null : characterLoraOf(person)
  const prompts = edited
    ?? (anima ? buildAnimaPhotoPrompt([person], 'everyday', scene) : buildPhotoPrompt(person, 'everyday', scene))
  const request = anima
    ? animaPhotoRequest(input.skipLora ? { ...style, lora: null } : style, false, 'portrait', prompts, seed)
    : sdxlSoloRequest(config.settings.sdxl, false, prompts, seed, lora)
  const bytes = await renderComfyImage(PHOTO_FEATURE_ID, request, options)
  const { lowerBody: _lowerBody, nudeBody: _nudeBody, locks, ...portraitLook } = look
  const portraitLocks = Object.fromEntries(PLAYER_LOOK_FIELDS.flatMap(field =>
    locks[field] === undefined ? [] : [[field, locks[field]]]
  ))
  const revision = await keepPlayerPortrait(pid, bytes, {
    schemaVersion: 1, seed, tier: 'everyday', ...prompts, look: { ...portraitLook, locks: portraitLocks },
    ...(anima ? { engine: 'anima' as const } : {}),
    ...(lora ? { lora } : {})
  }, options.signal)
  return revision
}

/** A rendered name only needs a separate reservation while a redraw swap is pending. */
function finishPhoto(playthroughId: string, charId: string, file: string): string {
  const destination = getPhotoPath(playthroughId, charId, file)
  if (!redrawTemps.has(destination)) {
    reservedPhotoNames.get(getPhotosPath(playthroughId, charId))?.delete(file)
  }
  return file
}

/** The two people's own prompt nodes, the same ids in the portrait and the wide graph. */
const DUO_GIRL_NODE = { left: '50', right: '51' } as const

/** The face pass of a photo of two: one detailer over the whole picture, a prompt per face. */
const DUO_FACE_PASS = '58'

/**
 * A graph for a photo of two with its face pass told whose face is whose: faces taken left to
 * right, each redrawn under its own person's prompt. Over cut halves, a face across the middle
 * was redrawn twice and seamed, so the pass runs on the whole picture, in a tight crop per face.
 */
function withFacePrompts(workflow: ComfyRenderRequest['workflow'], left: string, right: string): ComfyRenderRequest['workflow'] {
  const graph = structuredClone(workflow)
  graph[DUO_FACE_PASS].inputs.wildcard = `[ASC]${left}[SEP]${right}`
  return graph
}
/** Where the pack needed for every photo of two stands on the selected ComfyUI. */
export async function photoPpmState(): Promise<PhotoPpmState> {
  return comfyNodePackState(PHOTO_FEATURE_ID, PPM_PACK.id)
}

/** Keeps the original two-person entry point for existing callers. */
export async function generateDuoPhoto(
  playthroughId: string,
  character: Character,
  friend: Character,
  tier: string,
  photoPrompt: string,
  file: string,
  options: { signal?: AbortSignal; onProgress?: (step: string) => void } = {},
  overrides: PhotoRenderOptions = {}
): Promise<string> {
  return generateGroupPhoto(playthroughId, character, [friend], tier, photoPrompt, file, options, overrides)
}

export async function generateGroupPhoto(
  playthroughId: string,
  character: Character,
  companions: readonly Character[],
  tier: string,
  photoPrompt: string,
  file: string,
  options: { signal?: AbortSignal; onProgress?: (step: string) => void } = {},
  overrides: PhotoRenderOptions = {},
  sceneInput?: ScenePhotoShot
): Promise<string> {
  if (!Array.isArray(companions) || companions.length < 1 || companions.length >= ANIMA_GROUP_MAX) {
    throw appError('PHOTO_GROUP_SIZE_INVALID', 'That many people cannot share this photo.')
  }
  validatePhotoOverrides(overrides, true)
  assertSafeCharId(character.charId)
  for (const person of companions) assertSafeCharId(person.charId)
  if (new Set([character.charId, ...companions.map(person => person.charId)]).size !== companions.length + 1) {
    throw appError('PHOTO_GROUP_INVALID', 'Each person can only appear once in the photo.')
  }
  assertSafePlaythroughId(playthroughId)
  if (!isPhotoTier(tier)) {
    throw appError('PHOTO_TIER_UNKNOWN', `"${String(tier)}" is not a photo tier.`, tier)
  }
  if (!photoPrompt.trim()) {
    throw appError('PHOTO_PROMPT_MISSING', 'There is nothing to take a picture of.')
  }
  if (options.signal?.aborted) throw appError('CANCELLED', 'Generation was cancelled.')
  options.onProgress?.('Preparing')

  assertPhotoFile(file)
  const { shot, pictured } = checkedScenePhoto(sceneInput, [character, ...companions])
  // A friend the poster took a picture of alone is a photo of one, kept in the poster's folder.
  if (pictured.length === 1) {
    return soloPhoto(playthroughId, character.charId, pictured[0], tier, photoPrompt, file, options,
      { ...overrides, couple: undefined }, undefined, shot)
  }
  const seed = overrides.seed ?? Math.floor(Math.random() * Number.MAX_SAFE_INTEGER)
  const config = shot ? await scenePhotoConfiguration(shot) : await photoRenderConfiguration()
  if (shot) photoPrompt = scenePhotoText(shot, pictured)
  if (config.engine === 'anima') {
    return generateAnimaPhoto(playthroughId, pictured as [Character, ...Character[]], tier, photoPrompt, file, options,
      config.settings.anima, seed, overrides, shot, character.charId)
  }
  if (await photoPpmState() !== 'installed' || pictured.length !== 2) {
    if (!shot && config.settings.engine === 'anima') {
      return generatePhoto(playthroughId, character, tier, photoPrompt, file, options,
        { seed, orientation: overrides.orientation ?? 'wide', ...(overrides.noLora ? { noLora: true as const } : {}),
          ...(overrides.prompts && overrides.engine !== 'anima' ? { prompts: { positive: overrides.prompts.positive, negative: overrides.prompts.negative } } : {}) },
        config)
    }
    throw appError(
      'PHOTO_WIDE_NEEDS_PPM',
      'This photo of two needs the ComfyUI-ppm node pack. Install it from Photo Feature’s Configure dialog under Two in one photo, or on your own ComfyUI if you use one.'
    )
  }
  const recorded = await recordedPhotoInfo(playthroughId, character.charId, file)
  const supplied = overrides.engine !== 'anima' && overrides.prompts
    ? overrides.prompts
    : recorded?.engine === undefined ? recorded : undefined
  const suppliedPpm = (overrides.couple ?? recorded?.couple) === 'ppm'
  // Each half is drawn on the side its person stands.
  const [left, right] = duoOrder(shot, [pictured[0], pictured[1]])
  const parts = sceneDuoParts(shot, left, right)
  const built = !supplied || !suppliedPpm
    ? withAftermathTags(buildDuoPhotoPrompt(
        await withBodySetting(sceneDressed(left, shot, tier)),
        await withBodySetting(sceneDressed(right, shot, tier)), tier, photoPrompt, 'ppm',
        parts?.individual ?? sceneDuoDescriptions(shot, left, right), sceneFixedOutfit(shot), shot?.framing === 'together',
        parts
      ), shot, tier)
    : undefined
  const prompts = {
    positive: supplied?.positive ?? built!.scene,
    negative: supplied?.negative ?? built!.negative,
    left: suppliedPpm && supplied ? supplied.left ?? '' : built!.left,
    right: suppliedPpm && supplied ? supplied.right ?? '' : built!.right
  }
  // A saved photo without an orientation is portrait, as every photo of two was before ppm. Only a
  // brand-new photo of two starts wide.
  // A pair seen head to feet stands in a portrait picture.
  const orientation = overrides.orientation ??
    (recorded ? recorded.orientation ?? 'portrait' : shot?.frame === 'full body' ? 'portrait' : 'wide')
  const wide = orientation === 'wide'
  const workflow = withFacePrompts(
    configuredSdxlWorkflow(wide ? wideDuoWorkflow : ppmPortraitWorkflow, config.settings.sdxl),
    faceHalfOf(prompts.left, left),
    faceHalfOf(prompts.right, right)
  )
  // Each half is refined with its own person's LoRA, as a photo of one is drawn with hers.
  const halfLoras = overrides.noLora ? [null, null] : [characterLoraOf(left), characterLoraOf(right)]
  await renderPhotoImage(playthroughId, character.charId, file, {
    workflow: overrides.noLora ? workflow : withHalfLoras(workflow, halfLoras),
    nodes: DUO_PHOTO_NODE,
    prompts: { positive: prompts.positive, negative: prompts.negative },
    texts: { [DUO_GIRL_NODE.left]: prompts.left, [DUO_GIRL_NODE.right]: prompts.right },
    seed
  }, {
    schemaVersion: 1, seed, tier, ...prompts, couple: 'ppm', people: [left.charId, right.charId],
    // Kept even when empty, so a later redraw still checks the adapters each half would ask for.
    halfLoras: halfLoras.map(lora => lora ?? null),
    ...(wide ? { orientation: 'wide' as const } : {})
  }, options)

  return finishPhoto(playthroughId, character.charId, file)
}

async function generateAnimaPhoto(
  playthroughId: string,
  people: [Character, ...Character[]],
  tier: PhotoTier,
  scene: string,
  file: string,
  options: { signal?: AbortSignal; onProgress?: (step: string) => void },
  settings: PhotoSettings['anima'],
  seed: number,
  overrides: PhotoRenderOptions,
  shot?: ScenePhotoShot,
  folder = people[0].charId
): Promise<string> {
  const [character, ...companions] = people
  const group = companions.length > 0
  const body = await photoPeopleWithBody(sceneDressed(character, shot, tier),
    companions.map(person => sceneDressed(person, shot, tier)))
  const prompts = overrides.engine === 'anima' && overrides.prompts
    ? { positive: overrides.prompts.positive, negative: overrides.prompts.negative }
    : withAftermathTags(buildAnimaPhotoPrompt(body, tier, scene, sceneFixedOutfit(shot), Boolean(shot && !shot.framing),
      sceneShotTags(shot, people.length), sceneWardrobeTexts(shot, people)), shot, tier)
  const orientation = overrides.orientation ?? (group ? 'wide'
    : soloOrientationOf(animaFramingTags(body[0], tier, scene).join(', '), Math.random()))
  const lora = settings.lora && !overrides.noLora ? { name: settings.lora, weight: settings.loraWeight } : undefined
  await renderPhotoImage(playthroughId, folder, file,
    animaPhotoRequest(overrides.noLora ? { ...settings, lora: null } : settings, group, orientation, prompts, seed), {
    schemaVersion: 1, engine: 'anima', seed, tier, ...prompts,
    people: people.map(person => person.charId),
    ...(lora ? { lora } : {}),
    ...(orientation === 'wide' ? { orientation: 'wide' as const } : {})
  }, options)
  return finishPhoto(playthroughId, folder, file)
}

async function photoPeopleWithBody(
  character: Character, companions: readonly Character[]
): Promise<[Character, ...Character[]]> {
  return [await withBodySetting(character), ...await Promise.all(companions.map(withBodySetting))]
}

/** Keeps returned image bytes and their request, removing a cancelled write before it settles. */
async function renderPhotoImage(
  playthroughId: string,
  charId: string,
  file: string,
  request: ComfyRenderRequest,
  sidecar: PhotoSidecar,
  options: { signal?: AbortSignal; onProgress?: (step: string) => void }
): Promise<void> {
  const release = beginPhotoFile(playthroughId, charId, file)
  try {
    await movePhotoFiles(playthroughId)
    const signal = options.signal ?? new AbortController().signal
    const check = (): void => {
      if (signal.aborted) throw appError('CANCELLED', 'Generation was cancelled.')
    }
    const bytes = await renderComfyImage(PHOTO_FEATURE_ID, request, {
      signal,
      onProgress: options.onProgress
    })
    check()
    const dest = getPhotoPath(playthroughId, charId, pngPhotoOf(file))
    await mkdir(getPhotosPath(playthroughId, charId), { recursive: true })
    check()
    let written = false
    try {
      await writeAtomicBytes(dest, bytes, {
        code: 'PHOTO_WRITE_FAILED',
        message: 'Could not save the photo.'
      })
      written = true
      check()
      await dropPhotoTwins(dest)
      check()
      await keepPhotoSidecar(playthroughId, charId, file, sidecar)
      check()
    } catch (error) {
      if (written && signal.aborted) {
        await rm(dest, { force: true })
        await rm(getPhotoPath(playthroughId, charId, photoSidecarOf(file)), { force: true })
      }
      check()
      throw error
    }
  } finally {
    release()
  }
}

/** Keeps the request next to its landed picture; metadata failure leaves the picture usable. */
async function keepPhotoSidecar(
  playthroughId: string,
  charId: string,
  file: string,
  info: PhotoSidecar
): Promise<void> {
  try {
    await writeAtomicBytes(
      getPhotoPath(playthroughId, charId, photoSidecarOf(file)),
      Buffer.from(JSON.stringify(info)),
      {
        code: 'PHOTO_SIDECAR_WRITE_FAILED',
        message: 'Could not save the photo prompt.'
      }
    )
  } catch (error) {
    console.warn(`[photo] could not keep the prompt for ${file}:`, error)
  }
}

/** Reads only the complete versioned shape; old or broken metadata falls back to a build. */
async function recordedPhotoInfo(
  playthroughId: string,
  charId: string,
  file: string
): Promise<PhotoSidecar | undefined> {
  return findPhotoSidecar(playthroughId, charId, photoSidecarOf(file))
}

/** A LoRA name as ComfyUI lists it, whichever way its folder separator was written. */
function loraKey(name: string): string {
  return name.replace(/\\/g, '/').toLowerCase()
}

/**
 * The LoRA a redraw would lose, read off the picture's record: one it was drawn with that is no
 * longer on ComfyUI, or that the redraw would swap for another or for none. Only for a redraw by
 * the engine that drew it, and never for a picture drawn without one. Null where nothing is lost,
 * or where ComfyUI cannot be asked.
 */
export async function photoLoraChange(
  playthroughId: string,
  character: Character,
  file: string,
  companions: readonly Character[] = []
): Promise<PhotoLoraChange | null> {
  assertSafePlaythroughId(playthroughId)
  assertSafeCharId(character.charId)
  if (!Array.isArray(companions)) throw appError('PHOTO_GROUP_INVALID', 'The photo’s people are invalid.')
  for (const person of companions) assertSafeCharId(person.charId)
  assertPhotoFile(file)
  const recorded = await recordedPhotoInfo(playthroughId, character.charId, file)
  if (!recorded) return null
  const config = await photoRenderConfiguration()
  if ((recorded.engine ?? 'sdxl') !== config.engine) return null
  // A photo of two drew each half with its own person's LoRA.
  if (recorded.halfLoras && config.engine === 'sdxl') {
    const people = [character, ...companions]
    const changes: PhotoLoraChange[] = []
    const unused: (string | undefined)[] = []
    for (const [index, lora] of recorded.halfLoras.entries()) {
      const person = people.find(one => one.charId === recorded.people?.[index])
      const now = person ? characterLoraOf(person)?.name ?? null : null
      if (!lora) { unused.push(now ?? undefined); continue }
      const change = await loraChange('sdxl', lora.name, now)
      if (change) changes.push(change)
    }
    // A missing adapter comes first: only its warning redraws without the LoRAs it cannot load.
    return changes.find(change => change.missing) ?? await missingLora('sdxl', unused) ?? changes[0] ?? null
  }
  const drawn = recorded.lora?.name
  // A friend the poster drew alone was drawn with her own LoRA, not the poster's.
  const [only] = recorded.people?.length === 1 ? recorded.people : []
  const subject = [character, ...companions].find(person => person.charId === only) ?? character
  if (config.engine === 'anima') {
    const now = config.settings.anima.lora ?? null
    return drawn ? loraChange('anima', drawn, now) : missingLora('anima', [now])
  }
  if (drawn) return loraChange('sdxl', drawn, characterLoraOf(subject)?.name ?? null)
  // A photo of two from before per-half LoRAs asks for both people's adapters on its redraw.
  if ((recorded.people?.length ?? 1) > 1 || recorded.couple === 'ppm') {
    return missingLora('sdxl', [character, ...companions].map(person => characterLoraOf(person)?.name))
  }
  // A solo picture redrawn without its LoRA asks for the adapter again next time.
  return missingLora('sdxl', [characterLoraOf(subject)?.name])
}

/** Warns when an adapter the next render asks for, rather than the drawn one, is missing. */
async function missingLora(engine: PhotoConfiguration['engine'], wanted: readonly (string | null | undefined)[]): Promise<PhotoLoraChange | null> {
  const names = wanted.filter((name): name is string => !!name)
  if (names.length === 0) return null
  try {
    const loras = await comfyModelFiles('loras', true)
    const gone = names.find(name => !loras.some(file => loraKey(file) === loraKey(name)))
    return gone ? { engine, drawn: gone, now: null, missing: true, unused: true } : null
  } catch {
    return null
  }
}

/** Warns when the drawn adapter is missing or would be replaced. */
async function loraChange(engine: PhotoConfiguration['engine'], drawn: string, now: string | null): Promise<PhotoLoraChange | null> {
  if (now === null || loraKey(now) !== loraKey(drawn)) {
    return (now !== null && await missingLora(engine, [now])) || { engine, drawn, now, missing: false }
  }
  try {
    const loras = await comfyModelFiles('loras', true)
    return loras.some(name => loraKey(name) === loraKey(drawn))
      ? null
      : { engine, drawn, now: null, missing: true }
  } catch {
    return null
  }
}

/** The recorded request, or today's prompt built from her current tags and body setting. */
export async function photoInfo(
  playthroughId: string,
  character: Character,
  companionInput: Character | readonly Character[] | undefined,
  tier: string,
  scene: string,
  file: string,
  rebuild = false,
  orientation?: PhotoOrientation,
  sceneInput?: ScenePhotoShot
): Promise<PhotoInfo> {
  assertSafePlaythroughId(playthroughId)
  assertSafeCharId(character.charId)
  const companions = Array.isArray(companionInput) ? companionInput as readonly Character[]
    : companionInput ? [companionInput as Character] : []
  for (const person of companions) assertSafeCharId(person.charId)
  const [friend] = companions
  assertPhotoFile(file)
  if (!isPhotoTier(tier))
    throw appError('PHOTO_TIER_UNKNOWN', `"${String(tier)}" is not a photo tier.`, tier)
  if (orientation !== undefined && orientation !== 'portrait' && orientation !== 'wide') {
    throw appError('PHOTO_OVERRIDE_INVALID', 'The photo seed, prompts, orientation or couple method are invalid.')
  }
  const saved = await recordedPhotoInfo(playthroughId, character.charId, file)
  const savedOrientation: PhotoOrientation = saved?.orientation ?? 'portrait'
  if (saved && !rebuild && (!friend || saved.couple === 'ppm' || saved.engine === 'anima' || saved.people?.length === 1)) {
    const { orientation: _shape, ...request } = saved
    return { ...request, recorded: true, orientation: orientation ?? savedOrientation }
  }
  const seed = saved?.seed
  const shape = orientation ?? savedOrientation
  const { shot, pictured } = checkedScenePhoto(sceneInput, [character, ...companions])
  const [subject, ...others] = pictured as [Character, ...Character[]]
  if (shot) scene = scenePhotoText(shot, pictured)
  const config = rebuild || shot ? await photoConfiguration(false, false, shot?.engine) : undefined
  if ((shot?.engine ?? config?.engine) === 'anima') {
    const { lora, loraWeight } = config!.settings.anima
    return {
      recorded: false, engine: 'anima', seed, tier, orientation: shape,
      ...withAftermathTags(buildAnimaPhotoPrompt(await photoPeopleWithBody(sceneDressed(subject, shot, tier),
        others.map(person => sceneDressed(person, shot, tier))), tier, scene,
        sceneFixedOutfit(shot), Boolean(shot && !shot.framing), sceneShotTags(shot, pictured.length),
        sceneWardrobeTexts(shot, [subject, ...others])), shot, tier),
      ...(lora ? { lora: { name: lora, weight: loraWeight } } : {})
    }
  }
  if (others.length) {
    const [left, right] = duoOrder(shot, [subject, others[0]])
    const parts = sceneDuoParts(shot, left, right)
    const prompts = withAftermathTags(buildDuoPhotoPrompt(
      await withBodySetting(sceneDressed(left, shot, tier)),
      await withBodySetting(sceneDressed(right, shot, tier)),
      tier,
      scene,
      'ppm',
      parts?.individual ?? sceneDuoDescriptions(shot, left, right), sceneFixedOutfit(shot), shot?.framing === 'together',
      parts
    ), shot, tier)
    return {
      recorded: false,
      seed,
      tier,
      orientation: shape,
      couple: 'ppm',
      people: [left.charId, right.charId],
      positive: !rebuild && saved && !saved.engine ? saved.positive : prompts.scene,
      negative: !rebuild && saved && !saved.engine ? saved.negative : prompts.negative,
      left: prompts.left,
      right: prompts.right
    }
  }
  const lora = characterLoraOf(subject)
  return {
    recorded: false,
    seed,
    tier,
    orientation: shape,
    ...withAftermathTags(buildPhotoPrompt(await withBodySetting(sceneDressed(subject, shot, tier)), tier, scene), shot, tier),
    ...(lora ? { lora } : {}),
    ...(friend ? { people: [subject.charId] } : {})
  }
}

/** Deletes both image formats and the request that belongs to this photo name. */
export async function dropPhoto(
  playthroughId: string,
  charId: string,
  file: string
): Promise<void> {
  assertSafePlaythroughId(playthroughId)
  assertSafeCharId(charId)
  assertPhotoFile(file)
  // A move running now could copy the old file across after this drop: let it finish first.
  await photoMoveSettled(playthroughId)
  try {
    if ((await photoReferences(playthroughId)).all.has(pngPhotoOf(file))) return
  } catch {
    return
  }
  await removePhotoFiles(playthroughId, charId, file)
  reservedPhotoNames.get(getPhotosPath(playthroughId, charId))?.delete(file)
  redrawTemps.delete(getPhotoPath(playthroughId, charId, file))
}

/** Removes the image formats and sidecar after saved references have been checked. */
async function removePhotoFiles(playthroughId: string, charId: string, file: string): Promise<void> {
  const png = pngPhotoOf(file)
  for (const root of [getPhotosRoot(playthroughId), legacyPhotosRoot(playthroughId)]) {
    for (const name of [png, png.replace(/\.png$/, '.webp'), photoSidecarOf(file)]) {
      await rm(join(root, charId, name), { force: true })
    }
  }
}

const sweeps = new Map<string, Promise<number>>()

/** Removes only files no checkpoint or replay names, after migration has finished. */
export async function sweepPhotos(pid: string): Promise<number> {
  assertSafePlaythroughId(pid)
  const previous = sweeps.get(pid)
  if (previous) return previous
  const running = sweepPhotoFiles(pid)
  sweeps.set(pid, running)
  try { return await running }
  finally { if (sweeps.get(pid) === running) sweeps.delete(pid) }
}

async function sweepPhotoFiles(pid: string): Promise<number> {
  await movePhotoFiles(pid)
  const refs = await photoReferences(pid)
  let removed = 0
  for (const root of [getPhotosRoot(pid), legacyPhotosRoot(pid)]) {
    for (const charId of await photoCharacters(root)) {
      const folder = join(root, charId)
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        const sidecar = entry.name.replace(/^\.redraw-/, '')
        if (entry.isFile() && entry.name.startsWith('.redraw-') && isPhotoSidecar(sidecar)) {
          await recoverPhotoSwap(folder, sidecar.replace(/\.json$/, '.png'))
        }
      }
      for (const file of await photoNames(folder)) {
        const png = pngPhotoOf(file.replace(/\.json$/, '.png'))
        if (refs.all.has(png) || photoFileRendering(pid, charId, file)) continue
        if (mintedThisRun.has(mintedKey(pid, charId, png))) continue
        const held = reservedPhotoNames.get(getPhotosPath(pid, charId))
        if (held && [...held].some(name => pngPhotoOf(name) === png)) continue
        try {
          await rm(join(folder, file))
          removed++
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
      }
    }
  }
  console.info(`[photo] orphan sweep ${pid}: removed ${removed} files`)
  return removed
}

let launchSweepStarted = false

/** One background pass per launch, including playthroughs the player never opens. */
export function sweepAllPhotos(): void {
  if (launchSweepStarted) return
  launchSweepStarted = true
  void (async () => {
    const root = dirname(photoPlaythroughPath('1'))
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !SAFE_NUMERIC_ID.test(entry.name)) continue
      await sweepPhotos(entry.name).catch(error => console.warn('[photo] sweep skipped:', entry.name, error))
    }
  })().catch(error => console.warn('[photo] launch sweep skipped:', error))
}
