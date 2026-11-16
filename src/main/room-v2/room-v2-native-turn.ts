import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'

/** Buffer synchronous frames until send identifies THIS turn; a session match alone is insufficient. */
export class RoomV2NativeTurn {
  turnId: string | null = null
  private resolveReady!: () => void
  readonly ready = new Promise<void>((resolve) => {
    this.resolveReady = resolve
  })
  private pending: NativeSessionEvent[] = []
  private bytes = 0

  constructor(
    private readonly consume: (frame: NativeSessionEvent) => void,
    private readonly acceptEarlyWorking = false
  ) {}

  receive(frame: NativeSessionEvent): void {
    if (frame.correlation === 'session') {
      return
    }
    if (!frame.lifecycle && !frame.error) {
      return
    }
    if (this.turnId) {
      if (!frame.lifecycle || frame.lifecycle.turnId === this.turnId) {
        this.consume(frame)
      }
      return
    }
    if (this.acceptEarlyWorking && frame.lifecycle?.state === 'working') {
      // Why: an exact serialized adapter may call a host tool before its terminal send receipt returns.
      this.bind(frame.lifecycle.turnId)
      this.receive(frame)
      return
    }
    this.bytes +=
      frame.message?.blocks.reduce(
        (count, block) => count + (block.type === 'text' ? block.text.length : 0),
        0
      ) ?? 0
    if (this.pending.length >= 128 || this.bytes > 128_000) {
      throw new Error('room_native_early_frame_limit')
    }
    this.pending.push(frame)
  }

  acknowledge(turnId: string): void {
    if (this.turnId) {
      if (this.turnId !== turnId) {
        throw new Error('room_native_turn_unconfirmed')
      }
      this.resolveReady()
      return
    }
    this.bind(turnId)
  }

  private bind(turnId: string): void {
    if (!turnId || turnId.length > 200) {
      throw new Error('room_native_turn_unconfirmed')
    }
    this.turnId = turnId
    const pending = this.pending
    this.clear()
    for (const frame of pending) {
      this.receive(frame)
    }
    this.resolveReady()
  }

  close(): void {
    this.clear()
    this.resolveReady()
  }

  clear(): void {
    this.pending = []
    this.bytes = 0
  }
}
