import { useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'motion/react'
import {
  CheckField,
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
  type SceneViewLine
} from '@vx/modkit/renderer'
import {
  makeSceneImagePrompt,
  visibleSceneLines,
  type SceneImagePrompt
} from './sceneImagePrompt'

const selectScene = (view: SceneView | null): SceneView | null => view
const sceneText = (lines: readonly SceneViewLine[]): string =>
  lines.map(({ text }) => text).join('\n\n')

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

function SceneImagePanel({ theme, onClose }: ScenePanelProps): JSX.Element | null {
  const view = useScene(selectScene)
  const [showFullScene, setShowFullScene] = useState(false)
  const [prompt, setPrompt] = useState<SceneImagePrompt | null>(null)
  const [promptError, setPromptError] = useState<string | null>(null)
  const [makingPrompt, setMakingPrompt] = useState(false)
  const { host, overlayProps } = useModalShell(onClose)

  if (!host) return null

  const lines = showFullScene ? (view?.lines ?? []) : visibleSceneLines(view)
  const visibleText = sceneText(visibleSceneLines(view))

  const makePrompt = async (): Promise<void> => {
    setMakingPrompt(true)
    setPromptError(null)
    setPrompt(null)
    try {
      setPrompt(await makeSceneImagePrompt(view))
    } catch (error) {
      setPromptError(
        error instanceof Error ? error.message : 'The image prompt could not be made.'
      )
    } finally {
      setMakingPrompt(false)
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

console.log('[scene-image] Mod loaded')

registerHooks('scene-image', {
  scenePlay: {
    creator: true,
    Seat: SceneImageSeat,
    Panel: SceneImagePanel
  }
})
