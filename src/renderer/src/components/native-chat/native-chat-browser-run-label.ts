import { translate } from '@/i18n/i18n'

/** Settled and live sentences for a run whose every call drove the built-in browser. */
export function nativeChatBrowserRunLabel(count: number, live: boolean): string {
  if (live && count === 1) {
    return translate('components.native-chat.tool.runLiveBrowserOne', 'Using the browser')
  }
  if (live) {
    return translate(
      'components.native-chat.tool.runLiveBrowser',
      'Using the browser {{count}} times',
      { count }
    )
  }
  if (count === 1) {
    return translate('components.native-chat.tool.runBrowserOne', 'Used the browser')
  }
  return translate('components.native-chat.tool.runBrowser', 'Used the browser {{count}} times', {
    count
  })
}
