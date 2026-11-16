import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { readNativeChatSession } from '../ipc/native-chat-read-session'
import { nativeSessionAdapters } from '../ipc/native-chat-session-adapters'

export async function readNativeChatMessages(
  binding: NativeSessionBinding
): Promise<readonly NativeChatMessage[]> {
  const result = await readNativeChatSession(
    {
      ...binding,
      transcriptPath: binding.transcriptPath ?? undefined,
      limit: 500
    },
    nativeSessionAdapters
  )
  if ('error' in result) {
    throw new Error(result.error)
  }
  return result.messages
}
