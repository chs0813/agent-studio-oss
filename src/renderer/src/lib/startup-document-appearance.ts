import type { GlobalSettings } from '../../../shared/global-settings-types'
import { useAppStore } from '../store'
import { buildAppFontFamily } from './app-font-family'
import { applyDocumentTheme, type DocumentThemePreference } from './document-theme'

type StartupAppearanceDeps = {
  readSettings?: () => GlobalSettings | null
  seedSettings?: (settings: GlobalSettings) => void
  systemPrefersDark?: () => boolean
}

function systemMatcher(systemPrefersDark: (() => boolean) | undefined) {
  if (!systemPrefersDark) {
    return undefined
  }
  const matches = systemPrefersDark()
  return () => ({ matches })
}

/** Applies the saved theme and font. A null snapshot follows the system theme. */
export function applySavedDocumentAppearance(
  settings: GlobalSettings | null,
  systemPrefersDark?: () => boolean
): void {
  const theme: DocumentThemePreference = settings?.theme ?? 'system'
  applyDocumentTheme(theme, {
    disableTransitions: false,
    matchMedia: systemMatcher(systemPrefersDark)
  })
  document.documentElement.style.setProperty(
    '--app-font-family',
    buildAppFontFamily(settings?.appFontFamily)
  )
}

/**
 * Sync settings, then paint the root class. A failed read leaves the store
 * empty and applies the system theme so the async settings path can correct it.
 */
export function applyStartupDocumentAppearance(deps: StartupAppearanceDeps = {}): void {
  const readSettings = deps.readSettings ?? (() => window.api.settings.getSync())
  let settings: GlobalSettings | null = null
  try {
    settings = readSettings() ?? null
  } catch {
    settings = null
  }
  if (settings) {
    const seed =
      deps.seedSettings ??
      ((value: GlobalSettings) => {
        useAppStore.setState({ settings: value })
      })
    seed(settings)
  }
  applySavedDocumentAppearance(settings, deps.systemPrefersDark)
}

/** The main window calls this so the root class exists before the first render. */
export function renderAfterStartupAppearance(
  render: () => void,
  deps: StartupAppearanceDeps = {}
): void {
  applyStartupDocumentAppearance(deps)
  render()
}
