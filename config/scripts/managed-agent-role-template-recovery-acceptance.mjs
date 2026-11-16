import { join } from 'node:path'
import { writeFileSync } from 'node:fs'

export async function verifyRoleTemplateAcceptedRecovery({
  launch,
  close,
  directory,
  system = 'codex'
}) {
  const prefix = system === 'codex' ? 'org4' : `org5-${system}`
  let running
  try {
    running = await launch()
    const before = await running.page.evaluate(
      async ({ system, prefix }) => {
        const snapshot = await window.api.managedAgents.getDirectory()
        const agents = await window.api.managedAgents.list()
        const name =
          system === 'codex' ? 'ORG4 isolated template Agent' : `${prefix} isolated template Agent`
        const agent = agents.find((a) => a.displayName === name)
        const profile = snapshot.profiles.find((p) => p.agentId === agent?.id)
        const application = profile?.templateApplications?.findLast(
          (entry) => entry.sessionId === agent?.providerSession?.id
        )
        if (!agent || application?.version !== '1.1.0') {
          throw new Error('No prior accepted template turn to recover')
        }
        const history = await window.api.nativeChat.readSession(system, application.sessionId, 40)
        if ('error' in history) {
          throw new Error(`Prior provider transcript unavailable: ${history.error}`)
        }
        const response = history.messages
          .filter((m) => m.role === 'assistant')
          .flatMap((m) => m.blocks)
          .filter((b) => b.type === 'text')
          .map((b) => b.text)
          .join('\n')
        if (
          !response.includes(`${prefix.toUpperCase()}-CONTEXT-RECEIVED`) ||
          !response.includes('studio.engineering-implementer') ||
          !response.includes('1.1.0')
        ) {
          throw new Error('Persisted reply did not reflect instance role context')
        }
        const userMessages = history.messages
          .filter((m) => m.role === 'user')
          .flatMap((m) => m.blocks)
          .filter((b) => b.type === 'text')
          .map((b) => b.text)
        if (
          !userMessages.some(
            (text) =>
              text.includes(profile.roleTemplate.contentHash) &&
              text.includes(profile.templateCustomization)
          )
        ) {
          throw new Error('Native transcript lacks matching transmitted context')
        }
        const queue = await window.api.nativeChat.getQueue(system, application.sessionId, {
          managedAgentId: agent.id
        })
        if (
          !queue.items.some(
            (item) => item.status === 'completed' && item.turnId === application.turnId
          )
        ) {
          throw new Error('Persisted queue lacks the matched completed context turn')
        }
        return {
          snapshot,
          agents,
          agentId: agent.id,
          application,
          response,
          userMessages,
          lifecycle: history.lifecycle,
          queue
        }
      },
      { system, prefix }
    )
    await running.page.locator('[data-project-extension="agent-directory"]').click()
    await running.page.locator(`[data-directory-agent="${before.agentId}"]`).click()
    const application = running.page.locator('[data-agent-role-template-application]')
    await application.scrollIntoViewIfNeeded()
    await application
      .getByText(before.application.contextHash, { exact: false })
      .waitFor({ state: 'visible' })
    await running.page.screenshot({ path: join(directory, `${prefix}-native-context-record.png`) })
    await close(running)
    running = undefined
    running = await launch()
    const after = await running.page.evaluate(async () => ({
      snapshot: await window.api.managedAgents.getDirectory(),
      agents: await window.api.managedAgents.list()
    }))
    if (
      JSON.stringify(after) !== JSON.stringify({ snapshot: before.snapshot, agents: before.agents })
    ) {
      throw new Error('Accepted context/identity changed at full app restart')
    }
    await running.page.locator('[data-project-extension="agent-directory"]').click()
    await running.page.locator(`[data-directory-agent="${before.agentId}"]`).click()
    const restored = running.page.locator('[data-agent-role-template-application]')
    await restored.scrollIntoViewIfNeeded()
    await restored
      .getByText(before.application.contextHash, { exact: false })
      .waitFor({ state: 'visible' })
    await running.page.screenshot({ path: join(directory, `${prefix}-context-restored.png`) })
    const observed = {
      ...before,
      status: 'passed',
      providerTurnsRunInThisCheck: 0,
      priorProviderTurnsObserved: 1,
      restartPersisted: true,
      applicationUiVerified: true,
      actualTranscriptContextVerified: true,
      evidenceDirectory: directory
    }
    writeFileSync(
      join(directory, `${prefix}-context-recovery.json`),
      JSON.stringify(observed, null, 2)
    )
    return {
      status: observed.status,
      priorProviderTurnsObserved: 1,
      providerTurnsRunInThisCheck: 0,
      restartPersisted: true,
      evidenceDirectory: directory
    }
  } finally {
    await close(running)
  }
}
