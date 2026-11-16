import { describe, expect, it, vi } from 'vitest'
import type { OrcaRuntimeService } from '../../orca-runtime'
import type { RpcRequest } from '../core'
import { RpcDispatcher } from '../dispatcher'
import { AGENT_STUDIO_METHODS } from './agent-studio'

function request(): RpcRequest {
  return { id: 'studio-health-1', authToken: 'token', method: 'studio.health' }
}

function agentListRequest(params: Record<string, unknown> = {}): RpcRequest {
  return { id: 'studio-agent-list-1', authToken: 'token', method: 'studio.agent.list', params }
}

function runtimeWithGraphStatus(graphStatus: 'ready' | 'unavailable'): OrcaRuntimeService {
  return {
    getRuntimeId: () => 'runtime-1',
    getStatus: () => ({
      runtimeId: 'runtime-1',
      rendererGraphEpoch: 1,
      graphStatus,
      authoritativeWindowId: graphStatus === 'ready' ? 1 : null,
      liveTabCount: 0,
      liveLeafCount: 0,
      hostPlatform: 'darwin'
    })
  } as unknown as OrcaRuntimeService
}

function runtimeWithAgents(): OrcaRuntimeService {
  return {
    ...runtimeWithGraphStatus('ready'),
    listTerminals: async () => ({
      terminals: [
        {
          handle: 'claude-terminal',
          ptyId: 'pty-1',
          worktreeId: 'worktree-1',
          worktreePath: '/tmp/project',
          branch: 'main',
          tabId: 'tab-1',
          leafId: 'leaf-1',
          title: '✳ Claude Code',
          connected: true,
          writable: true,
          lastOutputAt: 123,
          preview: 'working'
        },
        {
          handle: 'shell-terminal',
          ptyId: 'pty-2',
          worktreeId: 'worktree-1',
          worktreePath: '/tmp/project',
          branch: 'main',
          tabId: 'tab-2',
          leafId: 'leaf-2',
          title: 'zsh',
          connected: true,
          writable: true,
          lastOutputAt: null,
          preview: '$'
        }
      ],
      totalCount: 2,
      truncated: false
    }),
    getTerminalAgentStatus: async (handle: string) => ({
      handle,
      isRunningAgent: handle === 'claude-terminal',
      status: handle === 'claude-terminal' ? 'working' : null
    })
  } as unknown as OrcaRuntimeService
}

describe('Agent Studio RPC methods', () => {
  it('reports Studio task authority and a writable ready Orca runtime', async () => {
    const dispatcher = new RpcDispatcher({
      runtime: runtimeWithGraphStatus('ready'),
      methods: AGENT_STUDIO_METHODS
    })

    await expect(dispatcher.dispatch(request())).resolves.toMatchObject({
      ok: true,
      result: {
        product: 'agent-studio',
        authorities: {
          task: 'agent-studio',
          runtime: 'orca',
          modelRouting: 'agent-gateway'
        },
        runtime: {
          runtimeId: 'runtime-1',
          graphStatus: 'ready',
          executionWritable: true,
          blocker: null
        }
      }
    })
  })

  it('keeps read-only health available while execution is explicitly blocked', async () => {
    const dispatcher = new RpcDispatcher({
      runtime: runtimeWithGraphStatus('unavailable'),
      methods: AGENT_STUDIO_METHODS
    })

    await expect(dispatcher.dispatch(request())).resolves.toMatchObject({
      ok: true,
      result: {
        runtime: {
          graphStatus: 'unavailable',
          executionWritable: false,
          blocker: 'orca_runtime_graph_not_ready'
        }
      }
    })
  })

  it('projects running agents without promoting ordinary shells or runtime handles to identity', async () => {
    const dispatcher = new RpcDispatcher({
      runtime: runtimeWithAgents(),
      methods: AGENT_STUDIO_METHODS
    })

    await expect(dispatcher.dispatch(agentListRequest())).resolves.toMatchObject({
      ok: true,
      result: {
        source: 'orca-runtime-terminal',
        totalCount: 1,
        runtimeTotalCount: 2,
        agents: [
          {
            id: 'runtime-terminal:claude-terminal',
            identitySource: 'orca-runtime-terminal',
            persistentIdentity: false,
            system: 'Claude Code',
            status: 'working',
            runtimeTerminalHandle: 'claude-terminal'
          }
        ]
      }
    })
  })

  it('bounds runtime projection requests before listing terminals', async () => {
    const runtime = runtimeWithAgents()
    const listTerminals = vi.spyOn(runtime, 'listTerminals')
    const dispatcher = new RpcDispatcher({ runtime, methods: AGENT_STUDIO_METHODS })

    await expect(
      dispatcher.dispatch(agentListRequest({ worktreeSelector: 'id:worktree-1', limit: 50 }))
    ).resolves.toMatchObject({ ok: true })
    expect(listTerminals).toHaveBeenCalledWith('id:worktree-1', 50)
  })
})
