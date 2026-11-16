import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { GrokAcpSessionAdapter } from '../native-session/grok-acp'
import { FakeGrokChild } from '../native-session/grok-acp-protocol.fixture'
import { StandardAcpAdapter } from '../native-session/standard-acp-adapter'
import { WorkBuddyAcpSessionAdapter } from '../native-session/workbuddy-acp'
import {
  spawnNativeSessionProcess,
  type NativeSessionSpawn
} from '../native-session/native-session-process'
import { StudioDirectMessages } from './studio-direct-messages'
import { StudioDirectMessageHost } from './studio-direct-message-host'

export async function longPromptFixture(provider: 'grok' | 'standard-acp' | 'workbuddy') {
  const root = mkdtempSync(join(tmpdir(), 'studio-long-prompt-'))
  const system = provider === 'standard-acp' ? 'hermes' : provider
  const children: ReturnType<NativeSessionSpawn>[] = []
  const grok = [new FakeGrokChild({ holdPrompt: true }), new FakeGrokChild()]
  const fixture = join(
    __dirname,
    '../native-session',
    provider === 'workbuddy' ? 'workbuddy-acp-child.fixture.mjs' : 'standard-acp-child.fixture.mjs'
  )
  const spawnProcess: NativeSessionSpawn = (_program, args, options) => {
    const child = spawnNativeSessionProcess(process.execPath, [fixture, ...args.slice(1)], {
      ...options,
      cwd: root,
      env: { ...options.env, STANDARD_ACP_LOG: join(root, 'requests.jsonl') }
    })
    children.push(child)
    return child
  }
  let adapter: NativeSessionAdapter
  if (provider === 'grok') {
    adapter = new GrokAcpSessionAdapter({
      spawnProcess: () => {
        const peer = grok[children.length]
        if (!peer) {
          throw new Error('unexpected_grok_process')
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Existing ACP peers provide the streams and lifecycle consumed by GrokAcpTransport.
        const child = peer as never
        children.push(child)
        return child
      },
      resolveSessionModel: () => 'grok-4.6'
    })
  } else if (provider === 'standard-acp') {
    adapter = new StandardAcpAdapter(
      {
        agent: system,
        label: 'Standard ACP',
        launch: () => ({ program: process.execPath, args: [fixture] }),
        reselectModelOnLoad: true,
        toolSessionMode: 'accept_edits',
        transcriptPath: (id) => join(root, id),
        attachmentInput: {
          image: 'provider_content',
          file: 'local_path_reference',
          directory: 'local_path_reference'
        }
      },
      { spawnProcess }
    )
  } else {
    adapter = new WorkBuddyAcpSessionAdapter({
      spawnProcess,
      resolveRuntime: async () => ({
        executablePath: process.execPath,
        cliEntryPath: fixture,
        productConfigPath: join(root, 'product.json'),
        launchProductConfigPath: join(root, 'product.json'),
        providerHome: join(root, 'provider')
      })
    })
  }
  const agents: ManagedAgentInstance[] = ['target', 'source'].map((id) => {
    const cwd = join(root, id)
    mkdirSync(cwd)
    return {
      id,
      system,
      displayName: id,
      workspaceId: 'global-floating-terminal',
      workspacePath: cwd,
      createdAt: new Date().toISOString(),
      lastOpenedAt: null,
      tabId: null,
      providerSession: { key: 'session_id', id: `${id}-session` }
    }
  })
  const binding = (id: string): NativeSessionBinding => ({
    agent: system,
    managedAgentId: id,
    sessionId: `${id}-session`,
    cwd: join(root, id)
  })
  const adapters = new Map([[system, adapter]])
  const queue = new NativeChatMessageQueue({
    databasePath: ':memory:',
    adapters,
    workingFolderExists: async () => true
  })
  const repository = new CollaborationKernelRepository(':memory:')
  const host = new StudioDirectMessageHost({
    store: { getManagedAgentInstances: () => agents },
    queue,
    adapters
  })
  const service = new StudioDirectMessages({
    store: repository.directMessages,
    host,
    homeRoom: () => null,
    limit: () => 6,
    approvals: {
      request: () => {
        throw new Error('unexpected_approval')
      },
      decision: () => null
    },
    subscribeApprovals: () => () => {}
  })
  onTestFinished(async () => {
    service.close()
    queue.close()
    vi.useRealTimers()
    await adapter.close()
    repository.close()
    rmSync(root, { recursive: true, force: true })
  })
  // Initialize control requests on the real clock before the long prompt is submitted.
  await adapter.resume(binding('target'))
  await adapter.resume(binding('source'))
  const caller = {
    agentId: 'source',
    currentRoomId: null,
    binding: binding('source'),
    turnId: 'source-turn',
    isCurrent: () => true
  }
  return {
    queue,
    repository,
    service,
    caller,
    adapter,
    binding,
    targetItem: (dmId: string) => queue.findManagedRequest('target', `studio-dm:${dmId}:request`),
    finish: () => {
      if (provider === 'grok') {
        const peer = grok[0]
        peer.stdout.emit(
          'data',
          `${JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'target-session', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'late exact answer' } } } })}\n`
        )
        peer.stdout.emit(
          'data',
          `${JSON.stringify({ jsonrpc: '2.0', id: peer.promptId, result: { stopReason: 'end_turn' } })}\n`
        )
      } else {
        children[0]?.stdin.write(
          `${JSON.stringify({ jsonrpc: '2.0', method: 'fixture/finish_prompt', params: {} })}\n`
        )
      }
    },
    kill: () => children[0]?.kill()
  }
}
