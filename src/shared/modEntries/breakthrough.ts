import type { ModDef } from '@vx/modkit/shared'

const mod: ModDef = {
  id: 'breakthrough', name: 'Breakthrough', author: 'Maestro Leeds', version: '1.0.0', game: '>=0.9.2 <=0.9.3',
  scope: 'anytime', defaultOn: true,
  blurb: 'Build spirit with each character and spend a full bar for a strong, grounded narrative opportunity.',
  offNote: 'Keeps saved spirit and outcomes. Stops earning, activation, and extra continuity prompts.'
}
export default mod
