import type { ModHooks } from '@vx/modkit/renderer'

/** Every hooks object `modId` has registered since the last reset, in order. */
export declare function registeredHooks(modId: string): ModHooks[]
/** Forgets every registration. Modules stay imported: reset those with the test runner. */
export declare function resetRegisteredHooks(): void
