import { getAgentLabel } from '../../../../shared/terminal-title-agent-type'
import type {
  RuntimeTerminalAgentStatus,
  RuntimeTerminalSummary
} from '../../../../shared/runtime-types'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { AGENT_STUDIO_EXECUTION_OWNERS } from '../../../../shared/agent-studio/execution-handle'
import { z } from 'zod'
import { defineMethod, type RpcMethodDeclaration } from '../core'

const STUDIO_AGENT_LIST_DEFAULT_LIMIT = 100
const STUDIO_AGENT_LIST_MAX_LIMIT = 500

const AgentListParams = z.object({
  worktreeSelector: z.string().trim().min(1).max(200).optional(),
  limit: z.number().int().positive().max(STUDIO_AGENT_LIST_MAX_LIMIT).optional()
})

function runtimeAgentStatus(
  status: RuntimeTerminalAgentStatus | null
): 'working' | 'permission' | 'idle' | 'unknown' {
  if (!status?.isRunningAgent) {
    return 'unknown'
  }
  return status.status ?? 'idle'
}

async function projectRuntimeAgent(
  runtime: OrcaRuntimeService,
  terminal: RuntimeTerminalSummary
): Promise<Record<string, unknown> | null> {
  const titleLabel = terminal.title ? getAgentLabel(terminal.title) : null
  let status: RuntimeTerminalAgentStatus | null = null
  try {
    status = await runtime.getTerminalAgentStatus(terminal.handle)
  } catch {
    // A terminal can disappear between list and status. A title label is still
    // useful as a truthful retained runtime projection; no label means this
    // row was an ordinary shell and must not become a false Agent entry.
  }

  if (!titleLabel && !status?.isRunningAgent) {
    return null
  }

  return {
    id: `runtime-terminal:${terminal.handle}`,
    identitySource: 'orca-runtime-terminal',
    persistentIdentity: false,
    system: titleLabel ?? 'unknown',
    displayName: titleLabel ?? `Agent · ${terminal.handle}`,
    runtimeTerminalHandle: terminal.handle,
    status: runtimeAgentStatus(status),
    title: terminal.title,
    connected: terminal.connected,
    writable: terminal.writable,
    worktreeId: terminal.worktreeId,
    worktreePath: terminal.worktreePath,
    branch: terminal.branch,
    tabId: terminal.tabId,
    lastOutputAt: terminal.lastOutputAt
  }
}

export const AGENT_STUDIO_METHODS: RpcMethodDeclaration[] = [
  defineMethod({
    name: 'studio.health',
    params: null,
    handler: (_params, { runtime }) => {
      const runtimeStatus = runtime.getStatus()
      const executionWritable = runtimeStatus.graphStatus === 'ready'
      return {
        schemaVersion: 1,
        product: 'agent-studio',
        authorities: AGENT_STUDIO_EXECUTION_OWNERS,
        runtime: {
          runtimeId: runtimeStatus.runtimeId,
          graphStatus: runtimeStatus.graphStatus,
          executionWritable,
          blocker: executionWritable ? null : 'orca_runtime_graph_not_ready',
          hostPlatform: runtimeStatus.hostPlatform ?? null
        }
      }
    }
  }),
  defineMethod({
    name: 'studio.agent.list',
    params: AgentListParams,
    handler: async (params, { runtime }) => {
      const limit = params.limit ?? STUDIO_AGENT_LIST_DEFAULT_LIMIT
      const projection = await runtime.listTerminals(params.worktreeSelector, limit)
      const projectedAgents = await Promise.all(
        projection.terminals.map((terminal) => projectRuntimeAgent(runtime, terminal))
      )
      const agents = projectedAgents.filter(
        (agent): agent is Record<string, unknown> => agent !== null
      )

      return {
        schemaVersion: 1,
        source: 'orca-runtime-terminal',
        identityNote:
          'Runtime terminal identity is an execution projection, not the persistent Studio Agent identity.',
        agents,
        totalCount: agents.length,
        runtimeTotalCount: projection.totalCount,
        runtimeTruncated: projection.truncated
      }
    }
  })
]
