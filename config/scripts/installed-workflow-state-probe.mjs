import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { closeValidationSpawnedProcess } from './codex-validation-process-shutdown.mjs'

const data = process.env.ORCA_ACCEPTANCE_DATA_DIR
const app = process.env.ORCA_ACCEPTANCE_APP ?? '/Applications/Agent Studio.app'
const port = Number(process.env.ORCA_ACCEPTANCE_CDP_PORT || '9671')
if (!data?.startsWith('/tmp/agent-studio-')) {
  throw new Error('Require an isolated Agent Studio acceptance directory')
}

const child = spawn(
  join(app, 'Contents', 'MacOS', 'Agent Studio'),
  [`--user-data-dir=${data}`, `--remote-debugging-port=${port}`],
  {
    env: {
      ...process.env,
      NODE_OPTIONS: undefined,
      ORCA_CODEX_HOME: undefined,
      ORCA_USER_DATA_PATH: join(data, 'user-data'),
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_E2E_HEADLESS: '1'
    },
    stdio: 'ignore',
    detached: true
  }
)

let browser
try {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
      break
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
  if (!browser) {
    throw new Error('CDP unavailable')
  }
  const page = browser.contexts().flatMap((context) => context.pages())[0]
  if (!page) {
    throw new Error('renderer unavailable')
  }
  await page.waitForFunction(() => Boolean(window.api?.workflow && window.api?.managedAgents))
  const state = await page.evaluate(async (token) => {
    const runs = await window.api.workflow.list()
    const agents = await window.api.managedAgents.list()
    const relevant = runs
      .filter((run) => run.definition.title.startsWith('Installed artifact handoff'))
      .sort((left, right) => right.definition.title.localeCompare(left.definition.title))
      .slice(0, 4)
    const relevantAgents = agents.filter(
      (agent) =>
        agent.id.startsWith('installed-codex-') || agent.id.startsWith('installed-consumer-')
    )
    const consumerHistory = await Promise.all(
      relevantAgents
        .filter((agent) => agent.id.startsWith('installed-consumer-') && agent.providerSession?.id)
        .map(async (agent) => {
          const history = await window.api.nativeChat.readSession(
            'codex',
            agent.providerSession.id,
            100
          )
          return {
            agentId: agent.id,
            readable: 'messages' in history,
            assistantRows:
              'messages' in history
                ? history.messages.filter((message) => message.role === 'assistant').length
                : 0,
            matchedToken:
              token && 'messages' in history
                ? history.messages.some((message) => JSON.stringify(message.blocks).includes(token))
                : null
          }
        })
    )
    return {
      runs: relevant.map((run) => ({
        id: run.workflowRunId,
        title: run.definition.title,
        status: run.status,
        executionAuthority: run.executionAuthority,
        matchedAgentIds: relevantAgents
          .filter((agent) => JSON.stringify(run.definition).includes(agent.id))
          .map((agent) => agent.id),
        nodes: run.nodes.map((node) => ({
          id: node.nodeId,
          kind: node.kind,
          status: node.status,
          artifactRefs: node.artifactRefs?.length ?? 0
        }))
      })),
      agents: relevantAgents.map((agent) => ({
        id: agent.id,
        sessionId: agent.providerSession?.id ?? null
      })),
      consumerHistory
    }
  }, process.env.ORCA_ACCEPTANCE_TOKEN ?? null)
  console.log(JSON.stringify(state))
} finally {
  await browser?.close().catch(() => {})
  await closeValidationSpawnedProcess(child)
}
