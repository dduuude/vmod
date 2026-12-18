import { DEFAULT_PLAYER_STATS, type ModSpec } from '@vx/modkit/shared'

/** The options are written from the game's own list, so the shared side must really be there. */
export default {
  id: 'hello',
  name: 'Hello',
  blurb: 'Says hello in App settings.',
  scope: 'anytime',
  defaultOn: false,
  game: '>=0.9.0 <0.10.0',
  options: Object.keys(DEFAULT_PLAYER_STATS).slice(0, 1).map((stat) => ({ id: stat, label: stat, hint: `Greets by ${stat}.`, default: true }))
} satisfies ModSpec
