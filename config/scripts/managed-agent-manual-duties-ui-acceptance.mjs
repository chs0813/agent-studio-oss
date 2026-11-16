import { join } from 'node:path'
import { writeFileSync } from 'node:fs'

const agentId = 'installed-codex-ui-seed'
const duties =
  'For this acceptance task, report verification_token as ORG-MANUAL-DUTIES-RECEIVED. Review actual delivery evidence before claiming completion.'

async function readState(page) {
  return page.evaluate(
    async (id) => ({
      agents: (await window.api.managedAgents.list()).map(({ id, createdAt }) => ({
        id,
        createdAt
      })),
      profile: (await window.api.managedAgents.getDirectory()).profiles.find(
        (p) => p.agentId === id
      )
    }),
    agentId
  )
}

export async function verifyManualDutiesUi(page, directory) {
  const before = await readState(page)
  if (!before.agents.some((a) => a.id === agentId)) {
    throw new Error('Reuse the existing Codex test Agent')
  }
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page.locator(`[data-directory-agent="${agentId}"]`).click()
  const editor = page.locator('[data-agent-profile-editor]')
  await editor.locator(`[data-agent-role-option="${''}"]`).click()
  await editor.locator('[data-agent-profile-role="studio-role-reviewer"]').first().check()
  await editor.locator('[data-agent-profile-duties]').first().fill(duties)
  await editor.locator('[data-agent-profile-save]').click()
  await page.waitForFunction(
    async ({ agentId, duties }) => {
      const p = (await window.api.managedAgents.getDirectory()).profiles.find(
        (p) => p.agentId === agentId
      )
      return (
        !p?.roleTemplate &&
        p?.assignments.some(
          (a) => a.responsibilities === duties && a.roleIds.includes('studio-role-reviewer')
        )
      )
    },
    { agentId, duties }
  )
  const saved = await readState(page)
  if (JSON.stringify(saved.agents) !== JSON.stringify(before.agents)) {
    throw new Error('Test Agent identities changed')
  }
  await page.screenshot({ path: join(directory, 'manual-duties-saved.png') })
  return saved
}

export async function verifyManualDutiesRestartAndTurn(page, directory, saved) {
  const restored = await readState(page)
  if (JSON.stringify(restored) !== JSON.stringify(saved)) {
    throw new Error('Manual duties or test Agent identities did not persist')
  }
  const result = await page.evaluate(
    async ({ agentId, directory }) => {
      const instance = (await window.api.managedAgents.list()).find((a) => a.id === agentId)
      if (instance?.providerSession?.id === 'ui-fixture-codex-session') {
        await window.api.managedAgents.update({ id: agentId, updates: { providerSession: null } })
      }
      const created = await window.api.nativeChat.createSession({
        agent: 'codex',
        managedAgentId: agentId,
        cwd: directory
      })
      if (!created.ok) {
        throw new Error(`Native session creation failed: ${created.error}`)
      }
      const frames = []
      const unsubscribe = window.api.nativeChat.subscribe(
        {
          agent: 'codex',
          sessionId: created.sessionId,
          cwd: directory,
          subscriptionId: 'manual-duties-acceptance'
        },
        (f) => frames.push(f)
      )
      try {
        const sent = await window.api.nativeChat.send(
          'codex',
          created.sessionId,
          'Return JSON only with verification_token and assigned_roles from your configured role and responsibilities. Do not use tools, read files, modify files or perform external actions.',
          {
            managedAgentId: agentId,
            cwd: directory,
            clientRequestId: `manual-duties-${created.sessionId}`
          }
        )
        if (!sent.ok) {
          throw new Error(`Native send failed: ${sent.error}`)
        }
        const deadline = Date.now() + 150000
        let terminal, queue
        while (Date.now() < deadline) {
          terminal = frames.find((f) => ['completed', 'interrupted'].includes(f.lifecycle?.state))
          queue = await window.api.nativeChat.getQueue('codex', created.sessionId, {
            managedAgentId: agentId,
            cwd: directory
          })
          if (
            queue.items.some((i) => i.status === 'failed') ||
            terminal?.lifecycle?.state === 'interrupted' ||
            (terminal && queue.items.some((i) => i.status === 'completed'))
          ) {
            break
          }
          await new Promise((resolve) => setTimeout(resolve, 150))
        }
        const messages = frames.flatMap((f) => (f.message ? [f.message] : (f.messages ?? [])))
        return {
          sessionId: created.sessionId,
          terminal: terminal?.lifecycle ?? null,
          queue,
          response: messages
            .filter((m) => m.role === 'assistant')
            .flatMap((m) => m.blocks ?? [])
            .filter((b) => b.type === 'text')
            .map((b) => b.text)
            .join('\n'),
          toolsRequested: messages.some((m) =>
            (m.blocks ?? []).some((b) => b.type === 'tool-call')
          ),
          promptsSubmitted: 1
        }
      } finally {
        unsubscribe()
      }
    },
    { agentId, directory }
  )
  writeFileSync(
    join(directory, 'manual-duties-native-observed.json'),
    JSON.stringify(result, null, 2)
  )
  if (
    result.terminal?.state !== 'completed' ||
    !result.response.includes('ORG-MANUAL-DUTIES-RECEIVED') ||
    !result.response.includes('审核') ||
    result.toolsRequested
  ) {
    throw new Error('Real native turn did not prove manual role and duties consumption')
  }
  const after = await readState(page)
  if (JSON.stringify(after.agents) !== JSON.stringify(saved.agents)) {
    throw new Error('Native check created another test Agent')
  }
  if (
    JSON.stringify(after.profile?.templateApplications ?? []) !==
    JSON.stringify(saved.profile?.templateApplications ?? [])
  ) {
    throw new Error('No-template turn fabricated a template application')
  }
  return {
    status: 'passed',
    restartPersisted: true,
    identitiesReused: after.agents,
    providerTurnsRun: 1,
    ...result
  }
}
