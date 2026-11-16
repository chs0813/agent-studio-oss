import type { EaselAccountPlatform } from '../../shared/media/easel-platform-accounts'

/** Evaluated only in the selected platform tab; all helpers stay inside the serialized function. */
export async function observeEaselAccountPage(platform: EaselAccountPlatform): Promise<{
  status: 'logged_in' | 'logged_out' | 'unverifiable'
  name: string
  avatar: string
}> {
  const unknown = { status: 'unverifiable' as const, name: '', avatar: '' }
  if (location.protocol !== 'https:' || !platform.allowedOrigins.includes(location.hostname)) {
    return unknown
  }
  const visible = (element: Element): boolean =>
    Boolean(element.getClientRects().length) && getComputedStyle(element).visibility !== 'hidden'
  const find = (selectors: string[]): Element | undefined => {
    for (const selector of selectors.flatMap((value) => value.split(','))) {
      try {
        const text = /^([^:]+):has-text\(['"]([^'"]+)['"]\)$/.exec(selector.trim())
        const candidates = [...document.querySelectorAll(text ? text[1] : selector)]
        const match = candidates.find(
          (element) => visible(element) && (!text || element.textContent?.includes(text[2]))
        )
        if (match) {
          return match
        }
      } catch {
        // A changed selector cannot prove account identity.
      }
    }
    return undefined
  }
  const avatarUrl = (value: string): string => {
    if (!value.trim() || value.startsWith('#')) {
      return ''
    }
    try {
      const url = new URL(value, location.href)
      return url.protocol === 'https:' ? url.href.slice(0, 2048) : ''
    } catch {
      return ''
    }
  }
  if (platform.platform === 'bilibili') {
    try {
      const response = await fetch('https://api.bilibili.com/x/web-interface/nav', {
        credentials: 'include',
        signal: AbortSignal.timeout(10_000)
      })
      if (!response.ok) {
        return unknown
      }
      const value = await response.json()
      if (value?.code !== 0 || typeof value.data?.isLogin !== 'boolean') {
        return unknown
      }
      return {
        status: value.data.isLogin ? 'logged_in' : 'logged_out',
        name: typeof value.data.uname === 'string' ? value.data.uname.slice(0, 80) : '',
        avatar: typeof value.data.face === 'string' ? avatarUrl(value.data.face) : ''
      }
    } catch {
      return unknown
    }
  }
  if (
    /\/(?:login|signin|passport)(?:[/.?]|$)/i.test(location.pathname) ||
    find(platform.logoutSelectors)
  ) {
    return { status: 'logged_out', name: '', avatar: '' }
  }
  if (!find(platform.loginSelectors)) {
    return unknown
  }
  return {
    status: 'logged_in',
    name: (find(platform.nameSelectors)?.textContent ?? '').trim().slice(0, 80),
    avatar: avatarUrl(find(platform.avatarSelectors)?.getAttribute('src') ?? '')
  }
}

export function easelAccountPageExpression(platform: EaselAccountPlatform): string {
  return `(${observeEaselAccountPage.toString()})(${JSON.stringify(platform)})`
}
