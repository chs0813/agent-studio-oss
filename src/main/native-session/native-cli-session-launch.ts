import { sealStructuredSessionChild } from './structured-session-child-env'
import type { ClaudeAiConnectorsResolver } from '../../shared/claude-ai-connectors'
import { resolveClaudeCommand } from '../../shared/node-cli-command-resolution'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { claudeSubscriptionEnvironment } from '../claude-accounts/claude-subscription-environment'
import { whenClaudeAuthSwitchSettles } from '../claude-accounts/live-pty-gate'
import type { NativeCliAgent } from './native-cli-session-args'
import { nativeCliArgs } from './native-cli-session-args'
import { readClaudeQuotaIdentity } from './claude-quota-identity'
import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'
import {
  withStudioClaudeCompactWindow,
  type ClaudeCompactWindowResolver
} from './claude-auto-compact-window'

export type PreparedClaudeTurn = {
  args: string[]
  env: NodeJS.ProcessEnv
  quotaIdentity?: NativeQuotaIdentity
}

/** Per-session Claude environment choices: compact window and claude.ai connectors. */
export type ClaudeEnvironmentResolvers = {
  roomBrief?: boolean
  resolveCompactWindow?: ClaudeCompactWindowResolver
  resolveClaudeAiConnectors?: ClaudeAiConnectorsResolver
}

export function resolveNativeCliCommand(_agent: NativeCliAgent, explicit?: string): string {
  return explicit ?? resolveClaudeCommand()
}

// Why: Studio's Claude is the user's own Claude Code — its sign-in, settings.json routing
// (e.g. a local proxy) and model come from the native config, never from a Studio route.
export function nativeCliEnvironment(
  _agent: NativeCliAgent,
  binding?: NativeSessionBinding,
  resolvers: ClaudeEnvironmentResolvers = {}
): NodeJS.ProcessEnv {
  const env = withStudioClaudeCompactWindow(
    claudeSubscriptionEnvironment(process.env),
    undefined,
    binding ? resolvers.resolveCompactWindow?.(binding) : undefined
  )
  const enabled = resolvers.roomBrief
    ? false
    : binding && resolvers.resolveClaudeAiConnectors?.(binding)
  if (typeof enabled === 'boolean') {
    env.ENABLE_CLAUDEAI_MCP_SERVERS = String(enabled)
  }
  return binding ? sealStructuredSessionChild(env, binding) : env
}

export function prepareClaudeNativeTurn(
  args: {
    binding: NativeSessionBinding
    text: string
    initialTurn: boolean
    hasLaunchOverride: boolean
    streamJsonInput?: boolean
    roomBrief?: boolean
  } & ClaudeEnvironmentResolvers
): Promise<PreparedClaudeTurn> | null {
  if (args.binding.agent !== 'claude' || args.hasLaunchOverride) {
    return null
  }
  // Why: terminal Claude launches already refuse to start mid-switch; a structured turn that read
  // half-rewritten credentials started on a login that the switch was replacing.
  return whenClaudeAuthSwitchSettles().then(() => {
    const env = nativeCliEnvironment('claude', args.binding, args)
    return readClaudeQuotaIdentity(env).then((quotaIdentity) => ({
      ...(quotaIdentity ? { quotaIdentity } : {}),
      args: nativeCliArgs(
        'claude',
        args.binding.sessionId,
        args.text,
        args.initialTurn,
        args.binding.model,
        args.binding.effort,
        args.streamJsonInput ? 'stream-json' : 'text',
        args.roomBrief
      ),
      env
    }))
  })
}
