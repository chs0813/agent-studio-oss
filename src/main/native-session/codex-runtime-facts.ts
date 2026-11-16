import { z } from 'zod'
import type { NativeSessionRuntimeFacts } from '../../shared/native-session-runtime-facts'

const approval = z.union([
  z.enum(['untrusted', 'on-failure', 'on-request', 'never']),
  z.object({
    granular: z.object({
      mcp_elicitations: z.boolean(),
      rules: z.boolean(),
      sandbox_approval: z.boolean(),
      request_permissions: z.boolean().optional(),
      skill_approval: z.boolean().optional()
    })
  })
])
const sandbox = z.discriminatedUnion('type', [
  z.object({ type: z.literal('readOnly'), networkAccess: z.boolean().optional() }),
  z.object({
    type: z.literal('workspaceWrite'),
    networkAccess: z.boolean().optional(),
    writableRoots: z.array(z.string()).optional(),
    excludeSlashTmp: z.boolean().optional(),
    excludeTmpdirEnvVar: z.boolean().optional()
  }),
  z.object({ type: z.literal('dangerFullAccess') }),
  z.object({
    type: z.literal('externalSandbox'),
    networkAccess: z.enum(['enabled', 'restricted']).optional()
  })
])
const responseFacts = z.object({
  model: z.string().min(1).optional(),
  modelProvider: z.string().min(1).optional(),
  cwd: z.string().min(1).max(4096).optional(),
  approvalPolicy: approval.optional(),
  sandbox: sandbox.optional()
})

export function codexRuntimeFacts(
  sessionId: string,
  source: NativeSessionRuntimeFacts['source'],
  response: unknown
): NativeSessionRuntimeFacts | null {
  const parsed = responseFacts.safeParse(response)
  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    return null
  }
  return {
    sessionId,
    source,
    observedAt: new Date().toISOString(),
    model: parsed.data.model ?? null,
    modelProvider: parsed.data.modelProvider ?? null,
    ...(parsed.data.cwd ? { cwd: parsed.data.cwd } : {}),
    approvalPolicy: parsed.data.approvalPolicy ?? null,
    sandbox: parsed.data.sandbox ?? null
  }
}

export function rememberCodexRuntimeFacts(
  runtimeFacts: Map<string, NativeSessionRuntimeFacts>,
  reasoningEfforts: Map<string, string>,
  sessionId: string,
  source: NativeSessionRuntimeFacts['source'],
  response: unknown
): void {
  if (
    response &&
    typeof response === 'object' &&
    'reasoningEffort' in response &&
    typeof response.reasoningEffort === 'string'
  ) {
    reasoningEfforts.set(sessionId, response.reasoningEffort)
  }
  const facts = codexRuntimeFacts(sessionId, source, response)
  if (facts) {
    runtimeFacts.set(sessionId, facts)
  } else {
    runtimeFacts.delete(sessionId)
  }
}
