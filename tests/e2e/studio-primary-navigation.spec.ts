import { expect, test } from './helpers/orca-app'

test.describe('Studio primary navigation @studio', () => {
  test('keeps Orca task, automation, and Workflow surfaces reachable without dispatching work', async ({
    orcaPage
  }) => {
    const tasks = orcaPage.getByRole('button', { name: '任务', exact: true })
    const automations = orcaPage.getByRole('button', { name: '自动化', exact: true })
    const workflow = orcaPage.getByRole('button', { name: '工作流', exact: true })

    await expect(tasks).toBeVisible()
    await expect(automations).toBeVisible()
    await expect(workflow).toBeVisible()

    await tasks.click()
    await expect(tasks).toHaveAttribute('aria-current', 'page')

    await automations.click()
    await expect(automations).toHaveAttribute('aria-current', 'page')

    await workflow.click()
    await expect(workflow).toHaveAttribute('aria-current', 'page')
    await expect(orcaPage.getByTestId('workflow-workspace-page')).toBeVisible()
    await expect(orcaPage.getByRole('heading', { name: '工作流', exact: true })).toBeVisible()

    await tasks.focus()
    await orcaPage.keyboard.press('Enter')
    await expect(tasks).toHaveAttribute('aria-current', 'page')

    for (const colorScheme of ['light', 'dark'] as const) {
      await orcaPage.emulateMedia({ colorScheme })
      for (const size of [
        { width: 900, height: 700 },
        { width: 601, height: 800 }
      ]) {
        await orcaPage.setViewportSize(size)
        await workflow.click()
        await expect(orcaPage.getByTestId('workflow-workspace-page')).toBeVisible()
        const dimensions = await orcaPage.evaluate(() => ({
          documentWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth
        }))
        expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth)
      }
    }
  })
})
