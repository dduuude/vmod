import { modState, registerHooks } from '@vx/modkit/renderer'
import { Section } from './Section'

// Asked for as the file is imported, as mods do.
const state = modState('hello', { initial: { greeted: false }, lifetime: 'game' })

registerHooks('hello', {
  settingsSection: Section,
  prompts: { dm: { lines: () => (state.get().greeted ? ['She has been greeted.'] : []) } }
})
