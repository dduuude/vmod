/** What an author writes for a library whose own types are not at hand. */
declare module 'vxmod:greet-lib' {
  export const GREETINGS: string[]
  export function greet(name: string): string
}
