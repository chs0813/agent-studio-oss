import type { spawnProcess } from '../../shared/child-process/run-process'

const CONTRACT_SCHEMA = 'agent-gateway.claude-runtime.v1'
const MAX_CONTRACT_LINE_BYTES = 64 * 1024

export type ClaudeGatewayRuntimeContract = {
  schema_version: typeof CONTRACT_SCHEMA
  proxy_pid: number
  requested_model: string
  proxy_url: string
  identity: {
    caller: string
    cwd: string
    project: string
    worktree: string | null
    instance_id: string
    session_id: string | null
    trusted_headers_attached: true
  }
  context: { tokens: number; source: string }
  env_patch: Record<string, string>
  unset_env: string[]
  settings_patch: Record<string, unknown>
  claude_args_append: string[]
  timeout_policy: {
    catalog_fetch_ms: number
    proxy_inactivity_timeout_ms: number | null
    provider_timeout_owner: string
    client_turn_timeout_owner: string
  }
}

type ExpectedIdentity = {
  caller: string
  cwd: string
  project: string
  instanceId: string
  worktree?: string
  sessionId?: string
}

export function readClaudeGatewayRuntimeContract(
  child: ReturnType<typeof spawnProcess>,
  identity: ExpectedIdentity,
  timeoutMs: number
): Promise<ClaudeGatewayRuntimeContract> {
  return new Promise((resolvePromise, rejectPromise) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (error?: Error, contract?: ClaudeGatewayRuntimeContract): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      child.stdout.off('data', onStdout)
      child.stderr.off('data', onStderr)
      child.off('error', onError)
      child.off('exit', onExit)
      if (error) {
        rejectPromise(error)
      } else {
        resolvePromise(contract!)
      }
    }
    const onStdout = (chunk: Buffer | string): void => {
      stdout += chunk.toString()
      if (Buffer.byteLength(stdout, 'utf8') > MAX_CONTRACT_LINE_BYTES) {
        finish(new Error('Agent Gateway Claude runtime contract exceeded 64 KiB'))
        return
      }
      const newline = stdout.indexOf('\n')
      if (newline === -1) {
        return
      }
      try {
        finish(undefined, parseRuntimeContract(stdout.slice(0, newline).trim(), identity))
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)))
      }
    }
    const onStderr = (chunk: Buffer | string): void => {
      stderr = `${stderr}${chunk.toString()}`.slice(-4_000)
    }
    const onError = (error: Error): void => finish(error)
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void =>
      finish(
        new Error(
          `Agent Gateway Claude runtime exited before its contract (code=${String(code)}, signal=${String(signal)}): ${stderr.trim()}`
        )
      )
    const timer = setTimeout(
      () =>
        finish(
          new Error(`Agent Gateway Claude runtime did not emit its contract within ${timeoutMs}ms`)
        ),
      timeoutMs
    )
    timer.unref?.()
    child.stdout.on('data', onStdout)
    child.stderr.on('data', onStderr)
    child.once('error', onError)
    child.once('exit', onExit)
  })
}

function parseRuntimeContract(
  line: string,
  expected: ExpectedIdentity
): ClaudeGatewayRuntimeContract {
  const contract = requireObject(JSON.parse(line), 'Agent Gateway Claude runtime contract')
  if (contract.schema_version !== CONTRACT_SCHEMA) {
    throw new Error(
      `Unsupported Agent Gateway Claude runtime schema: ${String(contract.schema_version)}`
    )
  }
  const identity = requireObject(contract.identity, 'Agent Gateway Claude runtime identity')
  const proxyUrl = requireLoopbackUrl(contract.proxy_url)
  const envPatch = requireStringRecord(contract.env_patch, 'Agent Gateway Claude runtime env_patch')
  const unsetEnv = requireStringArray(contract.unset_env, 'Agent Gateway Claude runtime unset_env')
  const settingsPatch = requireObject(
    contract.settings_patch,
    'Agent Gateway Claude runtime settings_patch'
  )
  const claudeArgsAppend = requireStringArray(
    contract.claude_args_append,
    'Agent Gateway Claude runtime claude_args_append'
  )
  if (
    identity.caller !== expected.caller ||
    identity.cwd !== expected.cwd ||
    identity.project !== expected.project ||
    identity.instance_id !== expected.instanceId ||
    identity.session_id !== (expected.sessionId ?? null) ||
    (identity.worktree || null) !== (expected.worktree ?? null) ||
    identity.trusted_headers_attached !== true
  ) {
    throw new Error('Agent Gateway Claude runtime identity did not match the requested launch')
  }
  if (envPatch.ANTHROPIC_BASE_URL !== proxyUrl) {
    throw new Error('Agent Gateway Claude runtime proxy URL did not match env_patch')
  }
  const context = requireObject(contract.context, 'Agent Gateway Claude runtime context')
  if (!Number.isSafeInteger(context.tokens) || Number(context.tokens) <= 0) {
    throw new Error('Agent Gateway Claude runtime context token count was invalid')
  }
  requireObject(contract.timeout_policy, 'Agent Gateway Claude runtime timeout_policy')
  if (!Number.isSafeInteger(contract.proxy_pid) || Number(contract.proxy_pid) <= 0) {
    throw new Error('Agent Gateway Claude runtime proxy pid was invalid')
  }
  return {
    ...(contract as unknown as ClaudeGatewayRuntimeContract),
    proxy_url: proxyUrl,
    identity: identity as ClaudeGatewayRuntimeContract['identity'],
    context: context as ClaudeGatewayRuntimeContract['context'],
    env_patch: envPatch,
    unset_env: unsetEnv,
    settings_patch: settingsPatch,
    claude_args_append: claudeArgsAppend
  }
}

function requireLoopbackUrl(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error('Agent Gateway Claude runtime proxy URL was absent')
  }
  const parsed = new URL(value)
  if (parsed.protocol !== 'http:' || !['127.0.0.1', '::1', 'localhost'].includes(parsed.hostname)) {
    throw new Error('Agent Gateway Claude runtime proxy must use a loopback HTTP URL')
  }
  return value
}

function requireObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`)
  }
  return value as Record<string, unknown>
}

function requireStringRecord(value: unknown, label: string): Record<string, string> {
  const object = requireObject(value, label)
  if (Object.values(object).some((item) => typeof item !== 'string')) {
    throw new Error(`${label} must contain only strings`)
  }
  return object as Record<string, string>
}

function requireStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`${label} must be an array of strings`)
  }
  return value
}
