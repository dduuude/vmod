import { greet } from 'vxmod:greet-lib'
import * as library from 'vxmod:greet-lib'
import { registerHooks } from '@vx/modkit/renderer'

// Read off the library as the file is imported.
const words = library.GREETINGS.map((word) => word.toUpperCase())

registerHooks('uses-greet', { prompts: { dm: { lines: () => [greet(words[0])] } } })
