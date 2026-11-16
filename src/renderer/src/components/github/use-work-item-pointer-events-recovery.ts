import { useEffect } from 'react'
import type { GitHubWorkItem } from '../../../../shared/github/work-item-types'

export function useWorkItemPointerEventsRecovery(workItem: GitHubWorkItem | null): void {
  // Why: a closing Radix overlay can leave the body locked when a review surface opens.
  useEffect(() => {
    if (!workItem) {
      return
    }
    let cancelled = false
    let count = 0
    let frameId: number | null = null
    const tick = (): void => {
      frameId = null
      if (cancelled) {
        return
      }
      if (document.body.style.pointerEvents === 'none') {
        document.body.style.pointerEvents = ''
      }
      if (count++ < 5) {
        frameId = requestAnimationFrame(tick)
      }
    }
    tick()
    return () => {
      cancelled = true
      if (frameId !== null) {
        cancelAnimationFrame(frameId)
      }
    }
  }, [workItem])
}
