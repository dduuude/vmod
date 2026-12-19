import { useState, type JSX } from 'react'
import { registerHooks, useModOn } from '@vx/modkit/renderer'

function SceneImageSection(): JSX.Element {
  const on = useModOn('scene-image')
  const [clicked, setClicked] = useState(false)

  return (
    <button
      id="scene-image-load-test"
      className="vu-btn vu-btn--quiet"
      type="button"
      onClick={() => {
        setClicked(true)
        console.log('[scene-image] Button loaded and clicked')
      }}
    >
      {clicked ? 'Scene Image mod loaded!' : on ? 'Scene Image: test button' : 'Scene Image is off'}
    </button>
  )
}

console.log('[scene-image] Mod loaded')

registerHooks('scene-image', {
  settingsSection: SceneImageSection
})
