import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { createIsolatedNativeSession } from '../native-session/native-isolated-session-creation'

/** Internal host-only argument, never parsed from renderer create arguments. */
export type RoomNativeSessionCreation = {
  binding: NativeSessionBinding
  cwd: string | null
  creationId: string
  tools?: NativeSessionToolSet
  assertCurrent: () => void
}
export type CreatedRoomNativeSession = Awaited<ReturnType<typeof createIsolatedNativeSession>>

export async function createRoomNativeSession(
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  scope: RoomNativeSessionCreation
): Promise<CreatedRoomNativeSession> {
  scope.assertCurrent()
  const adapter = adapters.get(scope.binding.agent)
  if (!adapter?.createSession) {
    throw new Error('native_session_creation_unsupported')
  }
  return createIsolatedNativeSession(
    adapter,
    scope.binding,
    scope.cwd,
    scope.creationId,
    scope.tools
  )
}
