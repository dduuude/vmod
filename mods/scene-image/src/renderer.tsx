import { useEffect, useRef, useState, type CSSProperties, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'motion/react'
import { character, invoke, noNsfwImages, rosterIds, sceneExchangeContext } from '@vx/modkit/renderer'
import { READER_SPEAKER, imageTypeOf } from '@vx/modkit/shared'
import {
  CheckField,
  SelectField,
  TextField,
  TitleTab,
  gestures,
  lift,
  press,
  panelUnderTab,
  quietLift,
  quietPress,
  registerHooks,
  useModalShell,
  useScene,
  veilIn,
  type ScenePanelProps,
  type SceneSeatProps,
  type SceneView,
  type SceneViewLine,
  type ModDetailProps
} from '@vx/modkit/renderer'
import type { CharacterLook } from './characterLooks'
import {
  dismissSceneImage,
  setSceneImage,
  setSceneImageMode,
  useSceneImage
} from './sceneImageStore'
import { lookOfCharacter } from './looks'
import {
  momentCharactersOf,
  momentSummary,
  type MomentReaders
} from './momentCharacters'
import {
  makeSceneImagePrompt,
  visibleSceneLines,
  type SceneImagePrompt
} from './sceneImagePrompt'
import {
  DEFAULT_SCENE_IMAGE_SETTINGS,
  isCameraStyle,
  isImageQuality,
  type SceneImageSettings
} from './sceneImageSettings'

const selectScene = (view: SceneView | null): SceneView | null => view
const sceneText = (lines: readonly SceneViewLine[]): string =>
  lines.map(({ text }) => text).join('\n\n')

/** The ids of the characters the visible moment involves, the latest speaker first. */
function momentCharIds(view: SceneView | null): string[] {
  if (!view) return []
  const speakers = visibleSceneLines(view)
    .map(({ speaker }) => speaker)
    .reverse()
    .filter((speaker) => speaker !== '' && speaker !== READER_SPEAKER)
  const staged = view.stage.filter((charId): charId is string => charId !== null)
  return [...speakers, ...view.present, ...staged]
}

function lookOf(found: NonNullable<ReturnType<typeof character>>): CharacterLook {
  return lookOfCharacter(found, found.charId) ?? { charId: found.charId, name: found.firstName, fullName: found.firstName, appearance: [], outfits: [] }
}

const momentReaders: MomentReaders = {
  character: (charId) => {
    const found = character(charId)
    return found ? lookOf(found) : undefined
  },
  nameOf: (charId) => {
    try {
      return sceneExchangeContext().people.find((person) => person.id === charId)?.profile
    } catch {
      return undefined
    }
  }
}

let rememberedRoster = ''

/** Saves the looks of the whole roster, so a created scene can find any of them by name. */
function rememberRoster(): void {
  const ids = rosterIds({ alumni: true })
  const key = ids.join(',')
  if (ids.length === 0 || key === rememberedRoster) return
  const looks = ids.flatMap((charId) => {
    const found = character(charId)
    return found ? [lookOf(found)] : []
  })
  if (looks.length === 0) return
  rememberedRoster = key
  void invoke('scene-image', 'remember-characters', [looks])
    .then((result) => {
      if (!result.ok) rememberedRoster = ''
    })
    .catch(() => {
      rememberedRoster = ''
    })
}

function SceneImageSeat({ Seat, visible, open }: SceneSeatProps): JSX.Element {
  const view = useScene(selectScene)

  useEffect(() => {
    if (visible) rememberRoster()
  }, [visible])

  return (
    <Seat
      label="Scene Image: show scene"
      state={visible && view ? 'shown' : 'gone'}
      onClick={() => {
        const text = sceneText(visibleSceneLines(view))
        console.log('[scene-image] Current scene text:', text)
        open()
      }}
    >
      <span className="scene-image-seat-label">Scene Image: show scene</span>
    </Seat>
  )
}

function SceneImageSettingsPage({ mod }: ModDetailProps): JSX.Element {
  const [settings, setSettings] = useState<SceneImageSettings>(DEFAULT_SCENE_IMAGE_SETTINGS)
  const [savedSettings, setSavedSettings] = useState<SceneImageSettings>(DEFAULT_SCENE_IMAGE_SETTINGS)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [settingsStatus, setSettingsStatus] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void invoke<SceneImageSettings>('scene-image', 'get-settings', [])
      .then((result) => {
        if (!active) return
        if (!result.ok) {
          setLoadError(result.error.message)
          return
        }
        setSettings(result.data)
        setSavedSettings(result.data)
        setLoadError(null)
      })
      .catch((error: unknown) => {
        if (!active) return
        setLoadError(
          error instanceof Error ? error.message : 'Scene Image settings could not be loaded.'
        )
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])


  const dirty =
    settings.styleLoraStrength !== savedSettings.styleLoraStrength ||
    settings.extraPositiveTags !== savedSettings.extraPositiveTags ||
    settings.cameraStyle !== savedSettings.cameraStyle ||
    settings.imageQuality !== savedSettings.imageQuality ||
    settings.sceneTagsFirst !== savedSettings.sceneTagsFirst ||
    settings.saveImages !== savedSettings.saveImages

  const updateSettings = (next: SceneImageSettings): void => {
    setSettings(next)
    setSaveError(null)
    setSettingsStatus(null)
  }

  const saveSettings = async (): Promise<void> => {
    setSaving(true)
    setSaveError(null)
    setSettingsStatus(null)
    try {
      const result = await invoke<SceneImageSettings>(
        'scene-image',
        'save-settings',
        [settings]
      )
      if (!result.ok) {
        setSaveError(result.error.message)
        return
      }
      setSettings(result.data)
      setSavedSettings(result.data)
      setSettingsStatus('Settings saved.')
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : 'Scene Image settings could not be saved.'
      )
    } finally {
      setSaving(false)
    }
  }

  const disabled = loading || saving || loadError !== null
  const rangeStyle = {
    '--range-fill': `${(settings.styleLoraStrength / 1.2) * 100}%`
  } as CSSProperties

  return (
    <section className="scene-image-mod-settings">
      <h4 className="vu-mods-label">{mod.name} options</h4>
      {loading && <p className="scene-image-settings-status" role="status">Loading settings…</p>}
      <div className="scene-image-setting-range">
        <div className="vu-range-row">
          <label className="vu-range-label" htmlFor="scene-image-style-strength">
            Style LoRA strength
          </label>
          <input
            id="scene-image-style-strength"
            className="vu-range"
            type="range"
            min="0"
            max="1.2"
            step="0.01"
            value={settings.styleLoraStrength}
            aria-valuetext={settings.styleLoraStrength.toFixed(2)}
            disabled={disabled}
            style={rangeStyle}
            onChange={(event) =>
              updateSettings({
                ...settings,
                styleLoraStrength: Number(event.currentTarget.value)
              })
            }
          />
          <span className="vu-range-reading">{settings.styleLoraStrength.toFixed(2)}</span>
        </div>
        <p className="vu-field-hint">Controls the workflow's model and CLIP strength.</p>
      </div>
      <TextField
        id="scene-image-extra-tags"
        label="Extra tags always added to the positive prompt"
        hint="Separate tags with commas."
        value={settings.extraPositiveTags}
        onChange={(extraPositiveTags) => updateSettings({ ...settings, extraPositiveTags })}
        multiline
        disabled={disabled}
      />
      <SelectField
        id="scene-image-camera-style"
        label="Camera style"
        hint="Auto chooses framing for each moment; the other choices guide shot size."
        value={settings.cameraStyle}
        options={[
          { value: 'auto', label: 'Auto' },
          { value: 'wide', label: 'Wide' },
          { value: 'medium', label: 'Medium' },
          { value: 'close', label: 'Close' }
        ]}
        onChange={(cameraStyle) => {
          if (!isCameraStyle(cameraStyle)) {
            setSaveError('Choose a listed camera style.')
            return
          }
          updateSettings({ ...settings, cameraStyle })
        }}
        disabled={disabled}
      />
      <SelectField
        id="scene-image-quality"
        label="Image quality"
        hint="Faces fixed adds the game's face fixer to a normal render and costs a few seconds. High also upscales the whole image and takes much longer."
        value={settings.imageQuality}
        options={[
          { value: 'fast', label: 'Fast' },
          { value: 'faces', label: 'Faces fixed' },
          { value: 'high', label: 'High' }
        ]}
        onChange={(imageQuality) => {
          if (!isImageQuality(imageQuality)) {
            setSaveError('Choose a listed image quality.')
            return
          }
          updateSettings({ ...settings, imageQuality })
        }}
        disabled={disabled}
      />
      <CheckField
        id="scene-image-save-images"
        label="Save every image (data/mod-data/scene-image/images)"
        checked={settings.saveImages}
        onChange={(saveImages) => updateSettings({ ...settings, saveImages })}
        disabled={disabled}
      />
      <CheckField
        id="scene-image-scene-tags-first"
        label="Put the scene tags before the characters' looks"
        checked={settings.sceneTagsFirst}
        onChange={(sceneTagsFirst) => updateSettings({ ...settings, sceneTagsFirst })}
        disabled={disabled}
      />
      {(loadError || saveError) && (
        <p className="scene-image-settings-error" role="alert">
          {loadError ?? saveError}
        </p>
      )}
      {settingsStatus && (
        <p className="scene-image-settings-status" role="status">
          {settingsStatus}
        </p>
      )}
      <motion.button
        className="vu-btn vu-btn--quiet"
        type="button"
        disabled={disabled || !dirty}
        aria-busy={saving}
        {...gestures(false, quietLift, quietPress)}
        onClick={() => void saveSettings()}
      >
        Save settings
      </motion.button>
    </section>
  )
}

interface CachedPrompt {
  key: string
  text: string
  prompt: SceneImagePrompt
  moment: string
  /** The first names of the characters drawn, for naming a saved image. */
  label: string
}

// The last prompt made, kept so the same scene line is not sent to the AI twice.
let cachedPrompt: CachedPrompt | null = null

function promptKeyOf(text: string, settings: SceneImageSettings, allowNude: boolean): string {
  return JSON.stringify([
    text,
    settings.cameraStyle,
    settings.extraPositiveTags,
    settings.sceneTagsFirst,
    settings.styleLoraStrength,
    allowNude
  ])
}

function SceneImagePanel({ theme, onClose }: ScenePanelProps): JSX.Element | null {
  const view = useScene(selectScene)
  const [showFullScene, setShowFullScene] = useState(false)
  const [prompt, setPrompt] = useState<SceneImagePrompt | null>(() =>
    cachedPrompt && cachedPrompt.text === sceneText(visibleSceneLines(view)) ? cachedPrompt.prompt : null
  )
  const [advanced, setAdvanced] = useState(false)
  const sceneImage = useSceneImage()
  const advancedRef = useRef(false)
  const [promptError, setPromptError] = useState<string | null>(null)
  const [makingPrompt, setMakingPrompt] = useState(false)
  const [rendering, setRendering] = useState(false)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [renderStep, setRenderStep] = useState<string | null>(null)
  const [renderNote, setRenderNote] = useState<string | null>(null)
  const [promptMoment, setPromptMoment] = useState<string | null>(() =>
    cachedPrompt && cachedPrompt.text === sceneText(visibleSceneLines(view)) ? cachedPrompt.moment : null
  )
  const [renderElapsed, setRenderElapsed] = useState(0)
  const renderController = useRef<AbortController | null>(null)
  const { host, overlayProps } = useModalShell(onClose)

  useEffect(() => {
    return () => {
      renderController.current?.abort()
    }
  }, [])

  useEffect(() => {
    advancedRef.current = advanced
  }, [advanced])

  if (!host) return null

  const lines = showFullScene ? (view?.lines ?? []) : visibleSceneLines(view)
  const visibleText = sceneText(visibleSceneLines(view))

  const loadSettings = async (): Promise<SceneImageSettings> => {
    const result = await invoke<SceneImageSettings>('scene-image', 'get-settings', [])
    if (!result.ok) throw new Error(result.error.message)
    return result.data
  }

  const buildPrompt = async (settings: SceneImageSettings): Promise<CachedPrompt> => {
    const allowNude = !noNsfwImages()
    const remembered = await invoke<CharacterLook[]>('scene-image', 'get-characters', [])
    const moment = momentCharactersOf(
      momentCharIds(view),
      remembered.ok ? remembered.data : [],
      momentReaders
    )
    const looks = moment.flatMap((one) => (one.look ? [one.look] : []))
    const made = await makeSceneImagePrompt(view, looks, settings, allowNude)
    const fromGame = moment.flatMap((one) =>
      one.source === 'game' && one.look ? [one.look] : []
    )
    if (fromGame.length > 0) {
      void invoke('scene-image', 'remember-characters', [fromGame]).catch(() => undefined)
    }
    return {
      key: promptKeyOf(visibleText, settings, allowNude),
      text: visibleText,
      prompt: made,
      moment: momentSummary(moment),
      label: looks.map((look) => look.name).join('-')
    }
  }

  const showPrompt = (next: CachedPrompt): void => {
    cachedPrompt = next
    setPrompt(next.prompt)
    setPromptMoment(next.moment)
  }

  const editPrompt = (next: SceneImagePrompt): void => {
    setPrompt(next)
    if (cachedPrompt) cachedPrompt = { ...cachedPrompt, prompt: next }
  }

  const makePrompt = async (): Promise<void> => {
    setMakingPrompt(true)
    setPromptError(null)
    setPrompt(null)
    setPromptMoment(null)
    try {
      showPrompt(await buildPrompt(await loadSettings()))
    } catch (error) {
      setPromptError(
        error instanceof Error ? error.message : 'The image prompt could not be made.'
      )
    } finally {
      setMakingPrompt(false)
    }
  }

  const makeImage = async (): Promise<void> => {
    if (makingPrompt || rendering) return
    setPromptError(null)
    setRenderError(null)
    let target: SceneImagePrompt
    setMakingPrompt(true)
    try {
      const settings = await loadSettings()
      const key = promptKeyOf(visibleText, settings, !noNsfwImages())
      if (cachedPrompt?.key === key) {
        target = cachedPrompt.prompt
        showPrompt(cachedPrompt)
      } else {
        const built = await buildPrompt(settings)
        showPrompt(built)
        target = built.prompt
      }
    } catch (error) {
      setPromptError(
        error instanceof Error ? error.message : 'The image prompt could not be made.'
      )
      return
    } finally {
      setMakingPrompt(false)
    }
    await testRender(target)
  }

  const testRender = async (target: SceneImagePrompt | null): Promise<void> => {
    const imageLabel = cachedPrompt?.label ?? ''
    if (!target || rendering) return
    setRendering(true)
    setRenderError(null)
    setRenderStep(null)
    setRenderNote(null)
    setRenderElapsed(0)
    const controller = new AbortController()
    renderController.current = controller
    const startedAt = Date.now()
    let polling = false
    const elapsedTimer = window.setInterval(
      () => setRenderElapsed(Math.floor((Date.now() - startedAt) / 1000)),
      500
    )
    const progressTimer = window.setInterval(() => {
      if (polling || controller.signal.aborted) return
      polling = true
      void invoke<{ step: string | null; note: string | null }>(
        'scene-image',
        'progress',
        [],
        { signal: controller.signal }
      ).then((result) => {
        if (!result.ok) return
        setRenderStep(result.data.step)
        if (result.data.note) setRenderNote(result.data.note)
      }).finally(() => {
        polling = false
      })
    }, 500)

    try {
      const result = await invoke<Uint8Array>(
        'scene-image',
        'render',
        [
          target.positivePrompt,
          target.negativePrompt,
          target.styleLoraStrength,
          imageLabel
        ],
        { signal: controller.signal }
      )
      if (!result.ok) {
        setRenderError(result.error.message)
        return
      }
      const mimeType = imageTypeOf(result.data)
      if (!mimeType) {
        setRenderError('ComfyUI returned an image format the preview cannot display.')
        return
      }
      const imageUrl = URL.createObjectURL(new Blob([result.data.slice()], { type: mimeType }))
      setSceneImage(imageUrl)
      if (!advancedRef.current) onClose()
    } catch (error) {
      setRenderError(
        error instanceof Error ? error.message : 'The scene image could not be rendered.'
      )
    } finally {
      window.clearInterval(elapsedTimer)
      window.clearInterval(progressTimer)
      renderController.current = null
      setRendering(false)
    }
  }

  return createPortal(
    <motion.div
      className="vu-veil"
      data-theme={theme}
      variants={veilIn}
      initial="hidden"
      animate="shown"
      exit="gone"
      {...overlayProps}
    >
      <motion.div
        className="scene-image-panel vu-paper"
        role="dialog"
        aria-modal="true"
        aria-label="Scene image"
        variants={panelUnderTab}
      >
        <TitleTab>Scene image</TitleTab>
        <div className="scene-image-main-actions">
          <motion.button
            className="vu-btn"
            type="button"
            disabled={makingPrompt || rendering || !visibleText.trim()}
            aria-busy={makingPrompt || rendering}
            {...gestures(false, lift, press)}
            onClick={() => void makeImage()}
          >
            Make image
          </motion.button>
          {prompt && (
            <motion.button
              className="vu-btn vu-btn--quiet"
              type="button"
              disabled={makingPrompt || rendering || !prompt.positivePrompt.trim()}
              {...gestures(false, quietLift, quietPress)}
              onClick={() => void testRender(prompt)}
            >
              Try again
            </motion.button>
          )}
          {sceneImage.url && sceneImage.mode === 'hidden' && (
            <motion.button
              className="vu-btn vu-btn--quiet"
              type="button"
              {...gestures(false, quietLift, quietPress)}
              onClick={() => {
                setSceneImageMode('background')
                onClose()
              }}
            >
              Show last image
            </motion.button>
          )}
        </div>
        {(makingPrompt || rendering) && (
          <p className="scene-image-progress" role="status" aria-live="polite">
            <span className="scene-image-spinner" aria-hidden="true" />
            {makingPrompt
              ? 'Writing the prompt…'
              : renderStep
                ? `${renderStep} · ${renderElapsed}s`
                : `Rendering… ${renderElapsed}s`}
          </p>
        )}
        {promptError && (
          <p className="scene-image-error" role="alert">
            Could not make image prompt: {promptError}
          </p>
        )}
        {renderError && (
          <p className="scene-image-error" role="alert">
            Could not render image: {renderError}
          </p>
        )}
        {renderNote && (
          <p className="scene-image-progress" role="status">
            {renderNote}
          </p>
        )}
        {promptMoment && promptMoment.includes('not known yet') && (
          <p className="scene-image-progress">{promptMoment}</p>
        )}
        <CheckField
          id="scene-image-advanced"
          label="Advanced: scene text and prompts"
          checked={advanced}
          onChange={setAdvanced}
        />
        {advanced && (
          <>
            <CheckField
              id="scene-image-show-full"
              label="Show full scene (debug, spoilers)"
              checked={showFullScene}
              onChange={setShowFullScene}
            />
            <div className="scene-image-lines">
              {lines.length > 0 ? (
                lines.map((line, index) => (
                  <p className="scene-image-line" key={`${index}-${line.speaker}`}>
                    {line.text}
                  </p>
                ))
              ) : (
                <p className="vu-empty">No scene text yet.</p>
              )}
            </div>
            <div className="scene-image-prompt-actions">
              <motion.button
                className="vu-btn vu-btn--quiet"
                type="button"
                disabled={makingPrompt || rendering || !visibleText.trim()}
                {...gestures(false, quietLift, quietPress)}
                onClick={() => void makePrompt()}
              >
                Make image prompt
              </motion.button>
              {prompt && (
                <motion.button
                  className="vu-btn vu-btn--quiet"
                  type="button"
                  disabled={makingPrompt || rendering || !prompt.positivePrompt.trim()}
                  {...gestures(false, quietLift, quietPress)}
                  onClick={() => void testRender(prompt)}
                >
                  Render this prompt
                </motion.button>
              )}
            </div>
            {prompt && (
              <div className="scene-image-prompt-fields">
                <label className="scene-image-prompt-field" htmlFor="scene-image-description">
                  Visual description
                  <textarea
                    id="scene-image-description"
                    className="vu-input vu-input--multiline"
                    rows={3}
                    value={prompt.visualDescription}
                    onChange={(event) =>
                      editPrompt({ ...prompt, visualDescription: event.currentTarget.value })
                    }
                  />
                </label>
                <label className="scene-image-prompt-field" htmlFor="scene-image-positive">
                  Positive prompt
                  <textarea
                    id="scene-image-positive"
                    className="vu-input vu-input--multiline"
                    rows={4}
                    value={prompt.positivePrompt}
                    onChange={(event) =>
                      editPrompt({ ...prompt, positivePrompt: event.currentTarget.value })
                    }
                  />
                </label>
                <label className="scene-image-prompt-field" htmlFor="scene-image-negative">
                  Negative prompt
                  <textarea
                    id="scene-image-negative"
                    className="vu-input vu-input--multiline"
                    rows={3}
                    value={prompt.negativePrompt}
                    onChange={(event) =>
                      editPrompt({ ...prompt, negativePrompt: event.currentTarget.value })
                    }
                  />
                </label>
              </div>
            )}
            {prompt && prompt.peopleNotes.length > 0 && (
              <p className="scene-image-progress">
                Who does what: {prompt.peopleNotes.join(' | ')}
              </p>
            )}
            {prompt && (
              <p className="scene-image-progress">
                {promptMoment ? `In this moment: ${promptMoment}. ` : ''}
                {prompt.outfitsUsed.length > 0
                  ? `Outfits: ${prompt.outfitsUsed.join(', ')}. `
                  : ''}
                {prompt.droppedCharacterTags.length > 0
                  ? `Left out because they conflict with the scene: ${prompt.droppedCharacterTags.join(', ')}.`
                  : ''}
              </p>
            )}
          </>
        )}
        <div className="vu-foot">
          <motion.button
            className="vu-btn vu-btn--quiet"
            type="button"
            {...gestures(false, quietLift, quietPress)}
            onClick={onClose}
          >
            Close
          </motion.button>
        </div>
      </motion.div>
    </motion.div>,
    host
  )
}

/** The picture behind the sprites, or over them in full screen; drawn on the game's stage. */
function SceneImageLayer({
  sceneMode,
  cinematic
}: {
  sceneMode: boolean
  cinematic: boolean
}): JSX.Element | null {
  const image = useSceneImage()
  const inScene = sceneMode || cinematic

  // The picture belongs to the scene it was made in: it goes once the scene has been over a while.
  useEffect(() => {
    if (inScene) return
    const timer = window.setTimeout(dismissSceneImage, 2000)
    return () => window.clearTimeout(timer)
  }, [inScene])

  if (!image.url || image.mode === 'hidden' || !inScene) return null
  return (
    <img
      className={`scene-image-stage scene-image-stage--${image.mode}`}
      src={image.url}
      alt=""
      onClick={image.mode === 'full' ? () => setSceneImageMode('background') : undefined}
    />
  )
}

/** Hide, full screen and dismiss for the picture on the stage, shown only while there is one. */
function SceneImageControls({
  covered,
  blocked,
  uiHidden,
  panelOpen
}: {
  covered: boolean
  blocked: boolean
  uiHidden: boolean
  panelOpen: boolean
}): JSX.Element | null {
  const image = useSceneImage()
  if (!image.url || covered || blocked || uiHidden || panelOpen) return null
  const hidden = image.mode === 'hidden'
  const full = image.mode === 'full'
  return (
    <div className="scene-image-controls" role="group" aria-label="Scene image">
      <motion.button
        className="vu-btn vu-btn--quiet"
        type="button"
        {...gestures(false, quietLift, quietPress)}
        onClick={() => setSceneImageMode(hidden ? 'background' : 'hidden')}
      >
        {hidden ? 'Show image' : 'Hide image'}
      </motion.button>
      {!hidden && (
        <motion.button
          className="vu-btn vu-btn--quiet"
          type="button"
          {...gestures(false, quietLift, quietPress)}
          onClick={() => setSceneImageMode(full ? 'background' : 'full')}
        >
          {full ? 'Exit full screen' : 'Full screen'}
        </motion.button>
      )}
      <motion.button
        className="vu-btn vu-btn--quiet"
        type="button"
        {...gestures(false, quietLift, quietPress)}
        onClick={dismissSceneImage}
      >
        Dismiss
      </motion.button>
    </div>
  )
}

console.log('[scene-image] Mod loaded')

registerHooks('scene-image', {
  modDetail: (mod) => mod.id === 'scene-image' ? SceneImageSettingsPage : undefined,
  stageLayer: SceneImageLayer,
  panelLayer: SceneImageControls,
  scenePlay: {
    creator: true,
    Seat: SceneImageSeat,
    Panel: SceneImagePanel
  }
})
