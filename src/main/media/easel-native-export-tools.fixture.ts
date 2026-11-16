import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionToolRequest } from '../../shared/native-session-tool-types'
import type { PluginPanelActionOutcome } from '../../shared/plugins/plugin-panel-bridge'
import { EaselNativeExportTools } from './easel-native-export-tools'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))
export function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'easel-native-')))
  roots.push(root)
  const agent: ManagedAgentInstance = {
    id: 'test-agent',
    system: 'codex',
    displayName: 'Writer',
    workspaceId: 'workspace-a',
    workspacePath: root,
    createdAt: '2026-10-04T00:00:00Z',
    lastOpenedAt: null,
    tabId: null,
    providerSession: { key: 'session_id', id: 'thread-a' }
  }
  const available = vi.fn(() => true)
  const context = vi.fn(async (_selector: string) => ({
    path: root,
    executionHostId: 'local' as const
  }))
  const convert = vi.fn(async (): Promise<PluginPanelActionOutcome> => ({
    ok: true,
    value: { converted: true }
  }))
  const factory = new EaselNativeExportTools({
    available,
    getAgent: (id) => (id === agent.id ? agent : undefined),
    resolveContext: context,
    convert
  })
  const binding = {
    agent: 'codex',
    managedAgentId: agent.id,
    sessionId: 'thread-a',
    cwd: root
  } as const
  const tools = factory.resolve(binding)
  if (!tools) {
    throw new Error('Fixture tools missing')
  }
  const call: NativeSessionToolRequest = {
    binding,
    turnId: 'turn-a',
    callId: 'call-a',
    tool: 'easel_documents_convert',
    arguments: { inputPath: 'notes.md', outputPath: 'outputs/document.pdf', format: 'pdf' },
    isCurrent: () => true
  }
  return { root, agent, binding, factory, tools, call, available, context, convert }
}
