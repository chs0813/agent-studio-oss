/** High-frequency status sources share one trailing refresh. Not a queue or scheduler. */
export const STUDIO_STATUS_REFRESH_MS = 250

export type StudioStatusReason = 'hooks' | 'queue' | 'global' | { roomId: string }

export type StudioStatusFlushReasons = {
  hooks: boolean
  queue: boolean
  rooms: Set<string> | 'all' | null
}

const listeners = new Set<(reasons: StudioStatusFlushReasons) => void>()
let timer: ReturnType<typeof setTimeout> | null = null
let flushing = false
let reasons: StudioStatusFlushReasons = { hooks: false, queue: false, rooms: null }

function note(reason: StudioStatusReason = 'global'): void {
  if (reason === 'global') {
    reasons = { hooks: true, queue: true, rooms: 'all' }
    return
  }
  if (reason === 'hooks') {
    reasons.hooks = true
    return
  }
  if (reason === 'queue') {
    reasons.queue = true
    return
  }
  if (reasons.rooms === 'all') {
    return
  }
  const rooms = reasons.rooms ?? new Set<string>()
  rooms.add(reason.roomId)
  reasons.rooms = rooms
}

function arm(): void {
  if (timer || flushing) {
    return
  }
  timer = setTimeout(() => {
    timer = null
    const scheduled = reasons
    reasons = { hooks: false, queue: false, rooms: null }
    flushing = true
    try {
      const current = Array.from(listeners)
      for (const listener of current) {
        listener(scheduled)
      }
    } finally {
      flushing = false
    }
    // A source that fired during refresh keeps its trailing window.
    if (reasons.hooks || reasons.queue || reasons.rooms) {
      arm()
    }
  }, STUDIO_STATUS_REFRESH_MS)
  timer.unref?.()
}

/** One trailing window. Events inside it do not reset the deadline or drop the latest state. */
export function scheduleStudioStatusFlush(reason: StudioStatusReason = 'global'): void {
  note(reason)
  arm()
}

export function subscribeStudioStatusFlush(
  listener: (reasons: StudioStatusFlushReasons) => void
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer) {
      clearTimeout(timer)
      timer = null
      reasons = { hooks: false, queue: false, rooms: null }
    }
  }
}

export function resetStudioStatusFlushForTests(): void {
  if (timer) {
    clearTimeout(timer)
  }
  timer = null
  flushing = false
  reasons = { hooks: false, queue: false, rooms: null }
  listeners.clear()
}
