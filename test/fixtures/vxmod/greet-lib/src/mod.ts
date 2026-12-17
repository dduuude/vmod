import type { ModSpec } from '@vx/modkit/shared'

export default {
  id: 'greet-lib',
  name: 'Greet library',
  blurb: 'A greeting for other mods.',
  scope: 'anytime',
  defaultOn: true,
  library: true,
  exports: ['greet', 'GREETINGS']
} satisfies ModSpec
