import { useEffect } from 'react'

/**
 * Provider approval ids whose card is rendered inside an open chat right now. The pending
 * notice skips these, so one request never shows two answer surfaces at once.
 */
const onScreen = new Map<string, number>()

export function isNativeApprovalOnScreen(approvalId: string): boolean {
  return (
    (onScreen.get(approvalId) ?? 0) > 0 &&
    (typeof document === 'undefined' || document.visibilityState === 'visible')
  )
}

export function useNativeApprovalsOnScreen(ids: readonly string[], active: boolean): void {
  const key = active ? ids.join('\n') : ''
  useEffect(() => {
    const shown = key ? key.split('\n') : []
    for (const id of shown) {
      onScreen.set(id, (onScreen.get(id) ?? 0) + 1)
    }
    return () => {
      for (const id of shown) {
        const left = (onScreen.get(id) ?? 1) - 1
        if (left > 0) {
          onScreen.set(id, left)
        } else {
          onScreen.delete(id)
        }
      }
    }
  }, [key])
}
