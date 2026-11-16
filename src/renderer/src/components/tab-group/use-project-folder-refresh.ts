import { useEffect, useRef, type RefObject } from 'react'

/** How often a shown file home re-reads its folder; one directory read, so cheap on SSH too. */
export const PROJECT_FOLDER_REFRESH_MS = 4000

/**
 * Keeps a project's file home current with files made outside it (an agent, a terminal, Finder).
 * Why not the explorer's fs watcher: that watch is owned by the sidebar and open editors and only
 * runs while one of them needs it; the home must not start or stop it. Instead the home re-reads
 * its one folder when it comes into view, when the window regains focus, and on a short timer
 * while it is on screen. A hidden home (another tab in front, window in the background) reads
 * nothing.
 */
export function useProjectFolderRefresh(
  elementRef: RefObject<HTMLElement | null>,
  refresh: () => void
): void {
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh

  useEffect(() => {
    const element = elementRef.current
    if (!element) {
      return
    }
    let shown = false
    const active = (): boolean => shown && document.visibilityState === 'visible'
    const refreshIfShown = (): void => {
      if (active()) {
        refreshRef.current()
      }
    }
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((records) => {
            const appeared = !shown && records.some((record) => record.isIntersecting)
            shown = records.some((record) => record.isIntersecting)
            if (appeared) {
              refreshIfShown()
            }
          })
    if (observer) {
      observer.observe(element)
    } else {
      shown = true
    }
    const timer = setInterval(refreshIfShown, PROJECT_FOLDER_REFRESH_MS)
    window.addEventListener('focus', refreshIfShown)
    document.addEventListener('visibilitychange', refreshIfShown)
    return () => {
      clearInterval(timer)
      observer?.disconnect()
      window.removeEventListener('focus', refreshIfShown)
      document.removeEventListener('visibilitychange', refreshIfShown)
    }
  }, [elementRef])
}
