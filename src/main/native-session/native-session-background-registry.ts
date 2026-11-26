import type {
  NativeSessionBackgroundWork,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'

/** An agent process: a quarantined one has ended for good and is dropped. */
type BackgroundSource = { hasBackgroundWork(): boolean; isQuarantined(): boolean }

type Watched = { source: BackgroundSource; binding: () => NativeSessionBinding; since?: number }

const watched = new Set<Watched>()

/**
 * Registers an agent process whose work may outlive its turn (a background command or
 * sub-agent). Why: the queue row completes with the turn, so Antigravity read 空闲 while its
 * import still ran (user report, 2026-11-21). One registry covers every system's processes.
 */
export function watchBackgroundWork(
  source: BackgroundSource,
  binding: () => NativeSessionBinding
): void {
  watched.add({ source, binding })
}

/** Sessions whose agent still works after its turn; `since` is when Studio first saw it. */
export function listNativeSessionBackgroundWork(
  now: () => number = Date.now
): NativeSessionBackgroundWork[] {
  const work: NativeSessionBackgroundWork[] = []
  for (const entry of watched) {
    if (entry.source.isQuarantined()) {
      watched.delete(entry)
      continue
    }
    const session = entry.binding()
    if (!session.sessionId || !entry.source.hasBackgroundWork()) {
      entry.since = undefined
      continue
    }
    entry.since ??= now()
    work.push({ binding: session, since: entry.since })
  }
  return work
}
