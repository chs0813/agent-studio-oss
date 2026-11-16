import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function prepareRoleTemplateSubscriptionFixture(isolatedHome) {
  if (!isolatedHome.includes('agent-studio-') || isolatedHome === homedir()) {
    throw new Error('Require the acceptance home boundary')
  }
  const source = process.env.CODEX_HOME || join(homedir(), '.codex')
  const auth = JSON.parse(readFileSync(join(source, 'auth.json'), 'utf8'))
  if (auth.auth_mode !== 'chatgpt' || !auth.tokens) {
    throw new Error('Acceptance requires existing ChatGPT subscription authentication')
  }
  const config = readFileSync(join(source, 'config.toml'), 'utf8').split(/\n\[/)[0]
  const model = config.match(/^model\s*=\s*"([a-zA-Z0-9._-]+)"/m)?.[1]
  const provider = config.match(/^model_provider\s*=\s*"([^"]+)"/m)?.[1]
  if (!model || (provider && provider !== 'openai')) {
    throw new Error('Acceptance will not replace a non-official or unknown route')
  }
  const target = join(isolatedHome, '.codex')
  mkdirSync(target, { recursive: true, mode: 0o700 })
  const authPath = join(target, 'auth.json')
  if (existsSync(authPath)) {
    throw new Error('Refuse to replace existing acceptance credentials')
  }
  copyFileSync(join(source, 'auth.json'), authPath)
  chmodSync(authPath, 0o600)
  writeFileSync(
    join(target, 'config.toml'),
    [
      `model = ${JSON.stringify(model)}`,
      'model_provider = "openai"',
      'sandbox_mode = "read-only"',
      'approval_policy = "never"',
      '[sandbox_workspace_write]',
      'network_access = false',
      ''
    ].join('\n'),
    { mode: 0o600 }
  )
  return {
    model,
    cleanup: () => {
      if (existsSync(authPath)) {
        unlinkSync(authPath)
      }
    }
  }
}

export async function verifyRoleTemplateSubscriptionTurn(page, agentId, directory) {
  return verifyRoleTemplateNativeTurn(page, agentId, directory, 'codex', 'ORG4-CONTEXT-RECEIVED')
}

export async function verifyRoleTemplateGrokTurn(page, agentId, directory) {
  const marker = join(directory, 'org5-grok-turn-attempted')
  writeFileSync(marker, 'One authorized foreground Auto turn; do not resend.\n', { flag: 'wx' })
  return verifyRoleTemplateNativeTurn(
    page,
    agentId,
    directory,
    'grok',
    'ORG5-GROK-CONTEXT-RECEIVED'
  )
}

export async function verifyRoleTemplateClaudeTurn(page, agentId, directory) {
  writeFileSync(
    join(directory, 'org5-claude-turn-attempted'),
    'One isolated foreground Gateway Auto turn.\n',
    { flag: 'wx' }
  )
  return verifyRoleTemplateNativeTurn(
    page,
    agentId,
    directory,
    'claude',
    'ORG5-CLAUDE-CONTEXT-RECEIVED'
  )
}

export async function verifyRoleTemplateHermesTurn(page, agentId, directory) {
  writeFileSync(join(directory, 'org5-hermes-turn-attempted'), 'One isolated Hermes Auto turn.\n', {
    flag: 'wx'
  })
  return verifyRoleTemplateNativeTurn(
    page,
    agentId,
    directory,
    'hermes',
    'ORG5-HERMES-CONTEXT-RECEIVED'
  )
}

export async function verifyRoleTemplateOpenClawTurn(page, agentId, directory) {
  writeFileSync(
    join(directory, 'org5-openclaw-turn-attempted'),
    'One new OpenClaw Gateway Auto conversation turn.\n',
    { flag: 'wx' }
  )
  return verifyRoleTemplateNativeTurn(
    page,
    agentId,
    directory,
    'openclaw',
    'ORG5-OPENCLAW-CONTEXT-RECEIVED'
  )
}

async function verifyRoleTemplateNativeTurn(page, agentId, directory, system, token) {
  const result = await page.evaluate(
    async ({ agentId, directory, system }) => {
      const created = await window.api.nativeChat.createSession({
        agent: system,
        managedAgentId: agentId,
        cwd: directory
      })
      if (!created.ok) {
        throw new Error(`Isolated native session creation failed: ${created.error}`)
      }
      const frames = []
      const unsubscribe = window.api.nativeChat.subscribe(
        {
          agent: system,
          sessionId: created.sessionId,
          cwd: directory,
          subscriptionId: 'org4-subscription-context-check'
        },
        (frame) => frames.push(frame)
      )
      try {
        const userRequest =
          'Reply as JSON only with template_id, template_version and verification_token, using the instance role context and customization supplied to this turn. Do not use tools, read files, modify files or perform any external action.'
        const sent = await window.api.nativeChat.send(system, created.sessionId, userRequest, {
          managedAgentId: agentId,
          cwd: directory,
          clientRequestId:
            system === 'codex' ? 'org4-one-subscription-turn' : `org5-${system}-one-auto-turn`,
          ...(system !== 'codex' && system !== 'openclaw' ? { model: 'agent-gateway-auto' } : {})
        })
        if (!sent.ok) {
          throw new Error(`Isolated send failed: ${sent.error}`)
        }
        const deadline = Date.now() + 150_000
        let terminal
        while (Date.now() < deadline) {
          terminal = frames.find((f) => ['completed', 'interrupted'].includes(f.lifecycle?.state))
          const q = await window.api.nativeChat.getQueue(system, created.sessionId, {
            managedAgentId: agentId,
            cwd: directory
          })
          const profile = (await window.api.managedAgents.getDirectory()).profiles.find(
            (entry) => entry.agentId === agentId
          )
          if (
            terminal?.lifecycle?.state === 'interrupted' ||
            q.items.some((item) => item.status === 'failed')
          ) {
            break
          }
          if (
            terminal &&
            q.items.some((item) => item.status === 'completed') &&
            profile?.templateApplications?.some((entry) => entry.sessionId === created.sessionId)
          ) {
            break
          }
          await new Promise((resolve) => setTimeout(resolve, 150))
        }
        const messages = frames.flatMap((f) => (f.message ? [f.message] : (f.messages ?? [])))
        const response = messages
          .filter((m) => m.role === 'assistant')
          .flatMap((m) => m.blocks ?? [])
          .filter((b) => b.type === 'text')
          .map((b) => b.text)
          .join('\n')
        const snapshot = await window.api.managedAgents.getDirectory()
        const profile = snapshot.profiles.find((p) => p.agentId === agentId)
        const application = profile?.templateApplications?.at(-1)
        const queue = await window.api.nativeChat.getQueue(system, created.sessionId, {
          managedAgentId: agentId,
          cwd: directory
        })
        return {
          status: 'observed',
          system,
          sessionId: created.sessionId,
          application,
          userRequest,
          response,
          providerMessageIds: messages.filter((m) => m.role === 'assistant').map((m) => m.id),
          terminal: terminal?.lifecycle ?? null,
          queue,
          nativePromptsSubmitted: 1,
          providerTurnsRun: null,
          toolsRequested: messages.some((m) => (m.blocks ?? []).some((b) => b.type === 'tool-call'))
        }
      } finally {
        unsubscribe()
      }
    },
    { agentId, directory, system }
  )
  const observedPath = join(
    directory,
    system === 'codex'
      ? 'org4-subscription-turn-observed.json'
      : `org5-${system}-auto-turn-observed.json`
  )
  writeFileSync(observedPath, JSON.stringify(result, null, 2))
  if (result.terminal?.state !== 'completed') {
    throw new Error(
      `Native turn not completed: ${result.queue.items.find((item) => item.status === 'failed')?.errorCode ?? 'timeout/interrupted'}`
    )
  }
  if (
    !result.response.includes(token) ||
    !result.response.includes('studio.engineering-implementer') ||
    !result.response.includes('1.1.0')
  ) {
    throw new Error('Response did not reflect template and instance-only customization')
  }
  const application = result.application
  if (
    !application ||
    application.sessionId !== result.sessionId ||
    (system === 'claude'
      ? !result.providerMessageIds.includes(application.turnId)
      : application.turnId !== result.terminal.turnId) ||
    application.version !== '1.1.0' ||
    (system !== 'codex' && application.evidence !== 'native-completed')
  ) {
    throw new Error('Native context record missing or mismatched')
  }
  if (result.toolsRequested) {
    throw new Error('Read-only context check unexpectedly requested tools')
  }
  result.status = 'passed'
  result.providerTurnsRun = 1
  writeFileSync(observedPath, JSON.stringify(result, null, 2))
  return result
}
