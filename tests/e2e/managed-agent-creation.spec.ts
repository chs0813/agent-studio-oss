import { expect, test } from './helpers/orca-app'

const SYSTEMS = ['claude', 'hermes', 'openclaw', 'codex', 'grok'] as const

test.describe('Managed Agent creation @studio', () => {
  test('creates one stable Agent identity for every supported system without launching a provider', async ({
    orcaPage
  }) => {
    await orcaPage.getByRole('button', { name: '智能体会话' }).click()
    await expect(orcaPage.locator('[data-agent-session-pane]')).toBeVisible()

    for (const system of SYSTEMS) {
      const displayName = `e2e-${system}`
      await orcaPage.locator('[data-create-managed-agent]').click()
      await orcaPage.locator('[data-create-agent-system]').selectOption(system)
      const grokModel = orcaPage.locator('[data-create-agent-grok-model]')
      if (system === 'grok') {
        await expect(grokModel).toBeVisible()
        await grokModel.selectOption('grok-4.6')
      } else {
        await expect(grokModel).toHaveCount(0)
      }
      await orcaPage.locator('[data-create-agent-name]').fill(displayName)
      await orcaPage.locator('[data-create-agent-open-immediately]').uncheck()
      await orcaPage.locator('[data-create-agent-submit]').click()
      await expect(orcaPage.locator('[data-create-managed-agent-dialog]')).not.toBeVisible()
    }

    const instances = await orcaPage.evaluate(async () => window.api.managedAgents.list())
    expect(instances).toEqual(
      expect.arrayContaining(
        SYSTEMS.map((system) => expect.objectContaining({ system, displayName: `e2e-${system}` }))
      )
    )
    expect(instances).toContainEqual(
      expect.objectContaining({
        system: 'grok',
        displayName: 'e2e-grok',
        launchModel: 'grok-4.6'
      })
    )
  })
})
