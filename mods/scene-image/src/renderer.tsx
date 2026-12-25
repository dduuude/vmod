import { useState } from 'react'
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

const selectScene = (view: SceneView | null): SceneView | null => view
const emptyLines: readonly SceneViewLine[] = Object.freeze([])
const sceneText = (lines: readonly SceneViewLine[]): string =>
  lines.map(({ text }) => text).join('\n\n')
function visibleLines(view: SceneView | null): readonly SceneViewLine[] {
  const currentLine = view?.line
  if (!view || !currentLine) return emptyLines

  const referenceIndex = view.lines.indexOf(currentLine)
  const lineIndex = referenceIndex >= 0
    ? referenceIndex
    : view.lines.findIndex(
        (line) => line.speaker === currentLine.speaker && line.text === currentLine.text
      )

  return lineIndex >= 0 ? view.lines.slice(0, lineIndex + 1) : emptyLines
}

function SceneImageSeat({ Seat, visible, open }: SceneSeatProps): JSX.Element {
  const view = useScene(selectScene)

  return (
    <Seat
      label="Scene Image: show scene"
      state={visible && view ? 'shown' : 'gone'}
      onClick={() => {
        const text = sceneText(visibleLines(view))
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
  const { host, overlayProps } = useModalShell(onClose)

  if (!host) return null

  const lines = showFullScene ? (view?.lines ?? emptyLines) : visibleLines(view)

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
