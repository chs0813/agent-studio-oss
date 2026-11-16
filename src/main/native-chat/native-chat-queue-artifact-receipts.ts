import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { uniqueArtifactRefs } from '../task-bus/task-bus-native-event-refs'

export function nativeQueueArtifactPatch(
  previous: readonly ArtifactRef[] = [],
  next: readonly ArtifactRef[] = []
): { artifactRefs?: ArtifactRef[] } {
  const artifactRefs = uniqueArtifactRefs([...previous, ...next])
  return artifactRefs.length ? { artifactRefs } : {}
}

/** Preserve files observed before send returns its turn ID; only that exact turn is replayed. */
export function rememberNativeQueueEarlyEvent(
  scopes: Map<string, Map<string, NativeSessionEvent>>,
  scopeKey: string,
  event: NativeSessionEvent
): void {
  const lifecycle = event.lifecycle
  if (!lifecycle) {
    return
  }
  const early = scopes.get(scopeKey) ?? new Map<string, NativeSessionEvent>()
  if (early.size >= 8 && !early.has(lifecycle.turnId)) {
    early.delete(early.keys().next().value ?? '')
  }
  early.set(lifecycle.turnId, {
    ...event,
    ...nativeQueueArtifactPatch(early.get(lifecycle.turnId)?.artifactRefs, event.artifactRefs)
  })
  scopes.set(scopeKey, early)
}
