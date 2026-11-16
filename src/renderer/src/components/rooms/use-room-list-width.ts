import { useEffect, useRef, useState } from 'react'
/** Exported so the shell can seed the collection column with the width the list paints at. */
export const DEFAULT_ROOM_LIST_WIDTH = 300
const MIN_LIST_WIDTH = 220
const MAX_LIST_WIDTH = 520

export function useRoomListWidth() {
  const [listWidth, setListWidth] = useState(() => readListWidth())
  const resizeCleanupRef = useRef<() => void>(() => undefined)
  useEffect(() => () => resizeCleanupRef.current(), [])
  // Why the element type is open: the handle is a button inside the list's own edge rather than a
  // separator between two columns, and only the drag geometry matters here.
  const beginResize = (event: React.PointerEvent<HTMLElement>): void => {
    resizeCleanupRef.current()
    event.currentTarget.setPointerCapture(event.pointerId)
    const startX = event.clientX
    const startWidth = listWidth
    let nextWidth = startWidth
    const move = (moveEvent: PointerEvent): void => {
      nextWidth = clampListWidth(startWidth + moveEvent.clientX - startX)
      setListWidth(nextWidth)
    }
    const stop = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      try {
        localStorage.setItem('agent-studio.room-list-width', String(nextWidth))
      } catch {
        /* best-effort UI preference */
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop, { once: true })
    window.addEventListener('pointercancel', stop, { once: true })
    resizeCleanupRef.current = stop
  }

  return { listWidth, beginResize }
}

function readListWidth(): number {
  try {
    const stored = Number(localStorage.getItem('agent-studio.room-list-width'))
    return Number.isFinite(stored) && stored > 0 ? clampListWidth(stored) : DEFAULT_ROOM_LIST_WIDTH
  } catch {
    return DEFAULT_ROOM_LIST_WIDTH
  }
}

function clampListWidth(width: number): number {
  return Math.min(MAX_LIST_WIDTH, Math.max(MIN_LIST_WIDTH, width))
}
