import { useEffect, useRef, useState, type ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'

import { useAppStore } from '../store'
import { i18n, setRendererPluginLanguagePacks } from './i18n'
import { resolveUiLocale } from './supported-languages'
import { isPluginUiLanguage } from '../../../shared/ui-language'
import { usePluginLanguagePacks } from '../store/plugin-language-packs'

export function I18nProvider({ children }: { children: ReactNode }): React.JSX.Element {
  // Why: settings arrive async over IPC; until they load we must not apply any
  // language. Falling back to 'system' here used to kick off an OS-locale
  // changeLanguage that raced with (and could permanently override) the
  // persisted preference applied moments later.
  const uiLanguage = useAppStore((state) => state.settings?.uiLanguage ?? null)
  const pluginLanguagePacks = usePluginLanguagePacks()
  const selectedPluginLanguage = pluginLanguagePacks.find((pack) => pack.id === uiLanguage)
  const locale =
    uiLanguage === null
      ? null
      : (selectedPluginLanguage?.resourceLanguage ??
        (isPluginUiLanguage(uiLanguage) ? 'en' : resolveUiLocale(uiLanguage)))
  const requestedLocale = useRef<string | null>(null)
  const [loadedLocale, setLoadedLocale] = useState<string | null>(null)

  useEffect(() => {
    setRendererPluginLanguagePacks(pluginLanguagePacks)
    requestedLocale.current = null
  }, [pluginLanguagePacks])

  useEffect(() => {
    if (locale === null) {
      setLoadedLocale(null)
      return
    }

    // Why: imperative translate() consumers do not subscribe to i18next's
    // languageChanged event. Keep the tree unmounted until a lazy catalog is
    // ready so the first render cannot permanently capture English fallbacks.
    let active = true
    setLoadedLocale(null)

    // Why: track the last *requested* locale instead of checking i18n.language —
    // an in-flight lazy catalog load leaves i18n.language stale, which made the
    // guard skip corrections back to the persisted language.
    if (requestedLocale.current === locale && i18n.language === locale) {
      setLoadedLocale(locale)
      return () => {
        active = false
      }
    }

    requestedLocale.current = locale

    void (async () => {
      try {
        // changeLanguage triggers the lazy backend load for non-English
        // locales and resolves once the catalog is in memory.
        await i18n.changeLanguage(locale)
      } catch {
        // Keep the shell mountable with i18next's fallback catalog if a local
        // lazy import fails; the next explicit language change can retry it.
      } finally {
        if (active) {
          setLoadedLocale(locale)
        }
      }
    })()

    return () => {
      active = false
    }
  }, [locale, pluginLanguagePacks])

  const catalogReady = locale === null || loadedLocale === locale

  return <I18nextProvider i18n={i18n}>{catalogReady ? children : null}</I18nextProvider>
}
