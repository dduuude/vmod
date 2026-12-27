import { useEffect, useRef, useState, type CSSProperties, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'motion/react'
import { character, invoke, Lightbox, sceneExchangeContext } from '@vx/modkit/renderer'
import { READER_SPEAKER, characterLoraOf, imageTypeOf } from '@vx/modkit/shared'
import {
  CheckField,
  SelectField,
  TextField,
  TitleTab,
  gestures,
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
import { parseCharacterPresets } from './characterPresets'
import {
  mainLoraOf,
  momentCharactersOf,
  momentSummary,
  presetLineOf,
  type MomentReaders
} from './momentCharacters'
import {
  makeSceneImagePrompt,
  visibleSceneLines,
  type SceneImagePrompt
} from './sceneImagePrompt'
import {
  DEFAULT_SCENE_IMAGE_SETTINGS,
  MAX_CHARACTER_PRESETS_LENGTH,
  isCameraStyle,
  isImageQuality,
  type SceneImageSettings
} from './sceneImageSettings'

const selectScene = (view: SceneView | null): SceneView | null => view
const sceneText = (lines: readonly SceneViewLine[]): string =>
  lines.map(({ text }) => text).join('\n\n')

interface DrawnCharacterLora {
  name: string
  weight: number
  owner: string
}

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

const momentReaders: MomentReaders = {
  character: (charId) => {
    const found = character(charId)
    if (!found) return undefined
    const lora = characterLoraOf(found)
    return {
      firstName: found.firstName,
      baseAppearance: found.baseAppearance,
      lora: lora ? { name: lora.name, weight: lora.weight } : null
    }
  },
  nameOf: (charId) => {
    try {
      return sceneExchangeContext().people.find((person) => person.id === charId)?.profile
    } catch {
      return undefined
    }
  }
}

function SceneImageSeat({ Seat, visible, open }: SceneSeatProps): JSX.Element {
  const view = useScene(selectScene)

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

  const presetProblems = parseCharacterPresets(settings.characterPresets).problems

  const dirty =
    settings.styleLoraStrength !== savedSettings.styleLoraStrength ||
    settings.extraPositiveTags !== savedSettings.extraPositiveTags ||
    settings.cameraStyle !== savedSettings.cameraStyle ||
    settings.imageQuality !== savedSettings.imageQuality ||
    settings.useCharacterLora !== savedSettings.useCharacterLora ||
    settings.characterPresets !== savedSettings.characterPresets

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
        id="scene-image-character-lora"
        label="Use the main character's LoRA"
        checked={settings.useCharacterLora}
        onChange={(useCharacterLora) => updateSettings({ ...settings, useCharacterLora })}
        disabled={disabled}
      />
      <TextField
        id="scene-image-character-presets"
        label="Character presets"
        hint="For scenes where the game does not share its characters, such as single scenes. One line each: Name: tag, tag | lora=file.safetensors:0.8. Characters the game does share use its own data instead."
        value={settings.characterPresets}
        onChange={(characterPresets) => updateSettings({ ...settings, characterPresets })}
        multiline
        rows={6}
        maxLength={MAX_CHARACTER_PRESETS_LENGTH}
        disabled={disabled}
      />
      {presetProblems.map((problem) => (
        <p key={problem} className="vu-field-hint" role="status">
          {problem}
        </p>
      ))}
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

function SceneImagePanel({ theme, onClose }: ScenePanelProps): JSX.Element | null {
  const view = useScene(selectScene)
  const [showFullScene, setShowFullScene] = useState(false)
  const [prompt, setPrompt] = useState<SceneImagePrompt | null>(null)
  const [promptError, setPromptError] = useState<string | null>(null)
  const [makingPrompt, setMakingPrompt] = useState(false)
  const [rendering, setRendering] = useState(false)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [renderStep, setRenderStep] = useState<string | null>(null)
  const [renderNote, setRenderNote] = useState<string | null>(null)
  const [promptLora, setPromptLora] = useState<DrawnCharacterLora | null>(null)
  const [promptMoment, setPromptMoment] = useState<string | null>(null)
  const [presetLines, setPresetLines] = useState<string[]>([])
  const [renderElapsed, setRenderElapsed] = useState(0)
  const [renderedImage, setRenderedImage] = useState<string | null>(null)
  const renderController = useRef<AbortController | null>(null)
  const { host, overlayProps } = useModalShell(onClose)

  useEffect(() => {
    return () => {
      renderController.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (!renderedImage) return
    return () => URL.revokeObjectURL(renderedImage)
  }, [renderedImage])

  if (!host) return null

  const lines = showFullScene ? (view?.lines ?? []) : visibleSceneLines(view)
  const visibleText = sceneText(visibleSceneLines(view))

  const makePrompt = async (): Promise<void> => {
    setMakingPrompt(true)
    setPromptError(null)
    setPrompt(null)
    setPromptLora(null)
    setPromptMoment(null)
    setPresetLines([])
    try {
      const settingsResult = await invoke<SceneImageSettings>(
        'scene-image',
        'get-settings',
        []
      )
      if (!settingsResult.ok) throw new Error(settingsResult.error.message)
      const moment = momentCharactersOf(
        momentCharIds(view),
        parseCharacterPresets(settingsResult.data.characterPresets).presets,
        momentReaders
      )
      const characterTagGroups = moment.map((one) => one.tags).filter((tags) => tags.length > 0)
      setPrompt(await makeSceneImagePrompt(view, characterTagGroups, settingsResult.data))
      setPromptMoment(momentSummary(moment))
      setPresetLines(
        moment.filter((one) => one.source === 'game' && one.tags.length > 0).map(presetLineOf)
      )
      setPromptLora(settingsResult.data.useCharacterLora ? mainLoraOf(moment) : null)
    } catch (error) {
      setPromptError(
        error instanceof Error ? error.message : 'The image prompt could not be made.'
      )
    } finally {
      setMakingPrompt(false)
    }
  }

  const testRender = async (): Promise<void> => {
    if (!prompt || rendering) return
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
          prompt.positivePrompt,
          prompt.negativePrompt,
          prompt.styleLoraStrength,
          promptLora ? { name: promptLora.name, weight: promptLora.weight } : null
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
      setRenderedImage(imageUrl)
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
        aria-label="Current scene text"
        variants={panelUnderTab}
      >
        <TitleTab>Current scene</TitleTab>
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
            disabled={makingPrompt || !visibleText.trim()}
            aria-busy={makingPrompt}
            {...gestures(false, quietLift, quietPress)}
            onClick={() => void makePrompt()}
          >
            Make image prompt
          </motion.button>
          {makingPrompt && (
            <p className="scene-image-progress" role="status">
              Making image prompt…
            </p>
          )}
        </div>
        {promptError && (
          <p className="scene-image-error" role="alert">
            Could not make image prompt: {promptError}
          </p>
        )}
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
                  setPrompt({ ...prompt, visualDescription: event.currentTarget.value })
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
                  setPrompt({ ...prompt, positivePrompt: event.currentTarget.value })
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
                  setPrompt({ ...prompt, negativePrompt: event.currentTarget.value })
                }
              />
            </label>
          </div>
        )}
        {prompt && (
          <p className="scene-image-progress">
            {promptMoment ? `In this moment: ${promptMoment}. ` : ''}
            {promptLora
              ? `Character LoRA used: ${promptLora.owner} (${promptLora.name}, weight ${promptLora.weight}).`
              : 'No character LoRA used.'}
            {prompt.droppedCharacterTags.length > 0
              ? ` Left out because they conflict with the scene: ${prompt.droppedCharacterTags.join(', ')}.`
              : ''}
          </p>
        )}
        {prompt && presetLines.length > 0 && (
          <>
            <p className="scene-image-progress">
              For single scenes, copy these lines into the mod options under Character presets:
            </p>
            <code className="scene-image-preset">{presetLines.join('\n')}</code>
          </>
        )}
        {prompt && (
          <div className="scene-image-render-actions">
            <motion.button
              className="vu-btn vu-btn--quiet"
              type="button"
              disabled={rendering || !prompt.positivePrompt.trim()}
              aria-busy={rendering}
              {...gestures(false, quietLift, quietPress)}
              onClick={() => void testRender()}
            >
              Test render
            </motion.button>
            {rendering && (
              <p className="scene-image-progress" role="status" aria-live="polite">
                {renderStep ? (
                  `${renderStep} · ${renderElapsed}s`
                ) : (
                  <>
                    <span className="scene-image-spinner" aria-hidden="true" />
                    Rendering… {renderElapsed}s
                  </>
                )}
              </p>
            )}
          </div>
        )}
        {renderNote && (
          <p className="scene-image-progress" role="status">
            {renderNote}
          </p>
        )}
        {renderError && (
          <p className="scene-image-error" role="alert">
            Could not render image: {renderError}
          </p>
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
        {renderedImage && (
          <Lightbox src={renderedImage} onClose={() => setRenderedImage(null)} />
        )}
      </motion.div>
    </motion.div>,
    host
  )
}

console.log('[scene-image] Mod loaded')

registerHooks('scene-image', {
  modDetail: (mod) => mod.id === 'scene-image' ? SceneImageSettingsPage : undefined,
  scenePlay: {
    creator: true,
    Seat: SceneImageSeat,
    Panel: SceneImagePanel
  }
})
