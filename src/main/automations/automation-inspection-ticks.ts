/** Subscriptions only: AutomationService owns the sole clock and supplies every pulse. */
export class AutomationInspectionTicks {
  onChanged: (() => void) | null = null
  private readonly listeners = new Map<() => void, { interval: () => number; next?: number }>()

  subscribeTick(listener: () => void, interval: () => number = () => 60_000): () => void {
    this.listeners.set(listener, { interval })
    this.onChanged?.()
    return () => {
      this.listeners.delete(listener)
      this.onChanged?.()
    }
  }

  wake(listener: () => void): void {
    const state = this.listeners.get(listener)
    if (state) {
      state.next = undefined
      this.onChanged?.()
    }
  }

  nextDelay(now = Date.now(), ceiling = 60_000): number {
    let delay = ceiling
    for (const state of this.listeners.values()) {
      delay = Math.min(delay, Math.max(0, (state.next ?? now) - now))
    }
    return delay
  }

  pulse(now = Date.now()): void {
    for (const [listener, state] of this.listeners) {
      if (state.next !== undefined && now < state.next) {
        continue
      }
      try {
        listener()
      } catch (error) {
        console.error('[automations] inspection failed', error)
      } finally {
        state.next = now + state.interval()
      }
    }
  }
}
