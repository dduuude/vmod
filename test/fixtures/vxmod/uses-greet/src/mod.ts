import type { ModSpec } from '@vx/modkit/shared'

export default {
  id: 'uses-greet',
  name: 'Uses greet',
  blurb: 'Greets with the library.',
  scope: 'anytime',
  defaultOn: true,
  requires: { 'greet-lib': '^1.0.0' }
} satisfies ModSpec
