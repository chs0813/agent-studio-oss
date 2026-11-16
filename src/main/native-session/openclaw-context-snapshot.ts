import { existsSync, realpathSync } from 'node:fs'
import { extname, join } from 'node:path'
import { isOpenClawAgentId } from '../../shared/openclaw-gateway-session'
import type { NativeChatContextUsage } from '../../shared/native-chat-context-usage'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { runProcess } from '../../shared/child-process/run-process'
import { resolveOpenClawCommand } from './openclaw-acp-support'

type SessionRow = {
  key?: unknown
  contextTokens?: unknown
  totalTokens?: unknown
  totalTokensFresh?: unknown
  updatedAt?: unknown
}

export function openClawSnapshotLaunch(
  agentId: string,
  stateDir?: string,
  command?: string
): { program: string; args: string[]; env: NodeJS.ProcessEnv } {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...(stateDir ? { OPENCLAW_STATE_DIR: stateDir } : {})
  }
  delete env.VITEST
  const resolvedCommand = resolveOpenClawCommand(command)
  const args = ['sessions', '--agent', agentId, '--limit', '100', '--json']
  if (process.platform === 'darwin' && resolvedCommand !== 'openclaw') {
    const node = ['/opt/homebrew/opt/node@24/bin', '/usr/local/opt/node@24/bin']
      .map((directory) => join(directory, 'node'))
      .find(existsSync)
    if (node) {
      try {
        const script = realpathSync(resolvedCommand)
        if (['.mjs', '.js'].includes(extname(script))) {
          return { program: node, args: [script, ...args], env }
        }
      } catch {
        // Explicit wrappers keep their own launch contract.
      }
    }
  }
  return { program: resolvedCommand, args, env }
}

export function parseOpenClawContextSnapshot(
  value: unknown,
  sessionKey: string
): NativeChatContextUsage | null {
  if (!value || typeof value !== 'object' || !('sessions' in value)) {
    return null
  }
  const rows = value.sessions
  if (!Array.isArray(rows)) {
    return null
  }
  const row: SessionRow | undefined = rows.find(
    (candidate) => candidate && typeof candidate === 'object' && candidate.key === sessionKey
  )
  if (
    row?.totalTokensFresh !== true ||
    typeof row.totalTokens !== 'number' ||
    !Number.isFinite(row.totalTokens) ||
    row.totalTokens < 0 ||
    typeof row.contextTokens !== 'number' ||
    !Number.isFinite(row.contextTokens) ||
    row.contextTokens <= 0 ||
    typeof row.updatedAt !== 'number' ||
    !Number.isFinite(row.updatedAt) ||
    row.updatedAt < 0 ||
    row.updatedAt > 8.64e15
  ) {
    return null
  }
  return {
    measurement: 'current_context',
    usedTokens: row.totalTokens,
    contextWindowTokens: row.contextTokens,
    inputTokens: null,
    outputTokens: null,
    cachedInputTokens: null,
    providerExact: false,
    source: 'openclaw_sessions_cli',
    updatedAt: new Date(row.updatedAt).toISOString()
  }
}

export async function readOpenClawContextSnapshot(
  binding: NativeSessionBinding,
  stateDir?: string,
  command?: string
): Promise<NativeChatContextUsage | null> {
  const match = /^agent:([^:\s]+):/u.exec(binding.sessionId)
  const agentId = match?.[1]
  if (binding.agent !== 'openclaw' || !isOpenClawAgentId(agentId)) {
    return null
  }
  const result = await runProcess({
    ...openClawSnapshotLaunch(agentId, stateDir, command),
    timeoutMs: 20_000,
    maxOutputBytes: 1024 * 1024
  })
  if (result.code !== 0) {
    return null
  }
  try {
    return parseOpenClawContextSnapshot(JSON.parse(result.stdout), binding.sessionId)
  } catch {
    return null
  }
}
