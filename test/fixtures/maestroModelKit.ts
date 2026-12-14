import { vi } from 'vitest'

// These tests have no Electron host. Exercise the real kit model-call, invoke, calendar,
// hook, switch, data and motion functions without initializing unrelated UI stores.
// The kit contract suite checks that these are the public exports. The scene view's
// names call through once a test has awaited loadSceneView (see kitScene).
vi.mock('@vx/modkit/renderer', async () => ({
  ...await import('../../src/renderer/mods/llm'),
  ...await import('../../src/renderer/prompts/feedRandoms'),
  ...await import('../../src/renderer/prompts/graduation'),
  ...await import('../../src/renderer/mods/readers'),
  ...await import('../../src/renderer/mods/invoke'),
  ...await import('../../src/renderer/mods/hooks'),
  ...await import('../../packages/modkit/src/renderer/saveField'),
  ...await import('../../packages/modkit/src/renderer/sceneField'),
  ...await import('../../packages/modkit/src/renderer/modState'),
  ...await import('../../src/renderer/views/motion'),
  ...Object.fromEntries(Object.entries(await import('../../src/renderer/stores/modsStore'))
    .filter(([name]) => ['modIsOn', 'useModOn', 'useModOption', 'modOptionOn'].includes(name))),
  ...await (await import('./kitScene')).kitScene(),
  // Photo follows the clock from load; these tests never move it.
  subscribeClock: () => () => {}
}))
