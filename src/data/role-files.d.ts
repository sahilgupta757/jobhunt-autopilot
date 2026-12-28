// The module the role-files plugin in vite.config.ts builds.
declare module 'virtual:role-files' {
  export const missing: Record<string, import('../../process/lib/rolesMarkdown.ts').MissingKeyword[]>
  export const pdfs: string[]
}
