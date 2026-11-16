import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { expect } from 'vitest'
import { z } from 'zod'
import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { closeOwnedRecoveryApp } from './studio-native-recovery-cleanup'

export async function verifyManagedAgentRename(page: Page, agent: ManagedAgentInstance) {
  const before = await page.evaluate(
    (id) =>
      window.api.managedAgents
        .list()
        .then((instances) => instances.find((instance) => instance.id === id)),
    agent.id
  )
  if (!before) {
    throw new Error('original managed identity missing')
  }
  const chat = page.locator('[data-native-chat-root]:visible').first()
  const nativeSessionId = await chat.getAttribute('data-native-chat-session-id')
  const name = `Verified ${agent.system} name`
  await page.locator(`[data-agent-rename="managed:${agent.id}"]`).click()
  const dialog = page.locator(`[data-agent-session-rename-dialog="${agent.id}"]`)
  await dialog.getByRole('textbox').fill(name)
  await dialog.locator('button[type="submit"]').click()
  await dialog.waitFor({ state: 'hidden' })
  await page.waitForFunction(
    ({ id, name }) =>
      Array.from(document.querySelectorAll('[data-agent-instance]')).some(
        (row) =>
          row.getAttribute('data-agent-instance') === `managed:${id}` &&
          row.textContent?.includes(name)
      ),
    { id: agent.id, name }
  )
  await page.locator('[data-agent-chat-context-tab]').getByText(name, { exact: true }).waitFor()
  const after = await page.evaluate(
    (id) =>
      window.api.managedAgents
        .list()
        .then((instances) => instances.find((instance) => instance.id === id)),
    agent.id
  )
  expect(after).toEqual({ ...before, displayName: name })
  expect(await chat.getAttribute('data-native-chat-session-id')).toBe(nativeSessionId)
  if (!after) {
    throw new Error('renamed managed identity missing')
  }
  return { instance: after, nativeSessionId, unchangedNativeBinding: true }
}

export function verifyPersistedManagedRename(profile: string, expected: ManagedAgentInstance) {
  const state = z
    .object({
      managedAgentInstances: z.array(z.object({ id: z.string() }).passthrough())
    })
    .parse(JSON.parse(readFileSync(join(profile, 'profiles/local-default/orca-data.json'), 'utf8')))
  expect(state.managedAgentInstances.find((instance) => instance.id === expected.id)).toEqual(
    expected
  )
  return { id: expected.id, physicalPersistenceMatched: true }
}

export async function verifyReloadedManagedNames(
  profile: string,
  instances: ManagedAgentInstance[]
) {
  const app = await launchBackgroundBusinessApp(profile)
  let cleanup
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => Boolean(window.api?.managedAgents))
    const reloaded = await page.evaluate(() => window.api.managedAgents.list())
    for (const expected of instances) {
      expect(reloaded.find((instance) => instance.id === expected.id)).toMatchObject({
        id: expected.id,
        displayName: expected.displayName,
        workspaceId: expected.workspaceId,
        providerSession: expected.providerSession
      })
    }
    expect(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every((window) => !window.isVisible())
      )
    ).toBe(true)
  } finally {
    cleanup = await closeOwnedRecoveryApp(app)
  }
  expect(cleanup.exitCode).toBe(0)
  expect(cleanup.forced).toBe(false)
  return { renamedIdentityReloaded: true, ids: instances.map((instance) => instance.id), cleanup }
}
