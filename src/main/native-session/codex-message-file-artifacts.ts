import { z } from 'zod'
import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { nativeMessageFileArtifactRefs } from './native-message-file-artifacts'

const completedMessage = z.object({ type: z.literal('agentMessage') })

export function codexMessageFileArtifactRefs(
  binding: NativeSessionBinding,
  input: unknown
): ArtifactRef[] {
  return binding.agent === 'codex' && completedMessage.safeParse(input).success
    ? nativeMessageFileArtifactRefs(binding, input)
    : []
}
