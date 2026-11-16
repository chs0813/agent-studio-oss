import type { AiVaultSession } from './ai-vault-types'
import { z } from 'zod'
import type { ExecutionHostId } from './execution-host'

/** Native provider mutation; Studio's local hide preference is independent. */
export type AiVaultSetSessionArchivedArgs =
  | {
      agent: 'codex'
      sessionId: string
      executionHostId: ExecutionHostId
      filePath: string
      codexHome: string
      archived: boolean
    }
  | {
      agent: 'openclaw'
      sessionId: string
      executionHostId: ExecutionHostId
      filePath: string
      archived: boolean
    }
  | {
      agent: 'hermes'
      sessionId: string
      executionHostId: ExecutionHostId
      filePath: string
      archived: boolean
    }
  | {
      agent: 'workbuddy'
      sessionId: string
      executionHostId: ExecutionHostId
      filePath: string
      archived: boolean
    }

export const AiVaultSetSessionArchivedResultSchema = z.union([
  z.object({
    sessionId: z.string().min(1),
    filePath: z.string().min(1),
    codexHome: z.string().min(1),
    providerArchived: z.boolean()
  }),
  z.object({
    agent: z.enum(['openclaw', 'hermes', 'workbuddy']),
    sessionId: z.string().min(1),
    filePath: z.string().min(1),
    providerArchived: z.boolean()
  })
])

export type AiVaultSetSessionArchivedResult = z.infer<typeof AiVaultSetSessionArchivedResultSchema>

/** Call only at a surface whose addressed owner implements the native mutation. */
export function nativeArchiveAvailableForOwner(session: AiVaultSession): boolean {
  if (session.agent === 'codex') {
    return Boolean(session.codexHome && !session.codexHome.startsWith('\\\\'))
  }
  return (
    (session.agent === 'openclaw' || session.agent === 'hermes') &&
    typeof session.providerArchived === 'boolean' &&
    !session.filePath.startsWith('\\\\')
  )
}
