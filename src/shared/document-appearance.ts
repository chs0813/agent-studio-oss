import type { GlobalSettings } from './global-settings-types'

export type DocumentThemePreference = GlobalSettings['theme']

/** Matches `:root` and `.dark` background tokens in the renderer stylesheet. */
export const DOCUMENT_LIGHT_BACKGROUND = '#ffffff'
export const DOCUMENT_DARK_BACKGROUND = '#0a0a0a'

/**
 * One resolution for the main process and the renderer.
 * An explicit light or dark choice wins. Anything else, including a missing
 * value, follows the system appearance bit the caller already measured.
 */
export function resolveDocumentThemeIsDark(
  theme: DocumentThemePreference | null | undefined,
  systemPrefersDark: boolean
): boolean {
  if (theme === 'dark') {
    return true
  }
  if (theme === 'light') {
    return false
  }
  return systemPrefersDark
}

export function documentThemeBackgroundColor(
  theme: DocumentThemePreference | null | undefined,
  systemPrefersDark: boolean
): string {
  return resolveDocumentThemeIsDark(theme, systemPrefersDark)
    ? DOCUMENT_DARK_BACKGROUND
    : DOCUMENT_LIGHT_BACKGROUND
}
