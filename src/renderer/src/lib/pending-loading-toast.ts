import { toast } from 'sonner'

const SHOW_AFTER_MS = 300

/**
 * A loading toast for work that is usually instant. It appears only if the work is slow, and the
 * returned `done` always removes it.
 *
 * Why: sonner adds a toast on a timer but applies a dismiss on the next animation frame, so a
 * dismiss issued right after `toast.loading` can land first. The toast then shows up afterwards
 * and, being a loading toast, never expires.
 */
export function pendingLoadingToast(message: string): () => void {
  let id: string | number | undefined
  const timer = setTimeout(() => {
    id = toast.loading(message)
  }, SHOW_AFTER_MS)
  return () => {
    clearTimeout(timer)
    const shown = id
    if (shown === undefined) {
      return
    }
    toast.dismiss(shown)
    // Runs after sonner's pending add, so this dismiss cannot be overtaken by it.
    setTimeout(() => toast.dismiss(shown), 0)
  }
}
