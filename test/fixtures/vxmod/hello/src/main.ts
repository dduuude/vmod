import { join } from 'path'
import { modIsOn } from '@vx/modkit/main'
import { sharedModOn } from '@vx/modkit/shared'

export const invoke = {
  greet: async () => ({ on: await modIsOn('hello'), path: join('a', 'b') })
}

export const protocols = [{ route: 'on', handle: () => String(sharedModOn('hello')) }]
