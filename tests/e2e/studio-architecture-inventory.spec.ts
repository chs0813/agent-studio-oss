import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from './helpers/orca-app'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })

test('captures the existing Studio and Easel surfaces without dispatching work', async ({
  orcaPage,
  testRepoPath
}, info) => {
  test.setTimeout(180_000)
  await mkdir(info.outputDir, { recursive: true })
  const repo = await cloneEaselTestWorkspace(testRepoPath, join(info.outputDir, 'workspace'))
  await openEaselWorkshop(orcaPage, repo)
  const frame = orcaPage.frameLocator('iframe[title="Easel"]')
  const tabs = await frame
    .locator('[data-tab]')
    .evaluateAll((buttons) =>
      buttons.map((button) => ({ id: button.getAttribute('data-tab'), title: button.textContent }))
    )
  expect(tabs.length).toBeGreaterThan(0)
  for (const tab of tabs) {
    if (!tab.id) {
      throw new Error('Easel tab without an identity')
    }
    // Capture at a human pace so the existing panel request budget remains effective.
    await orcaPage.waitForTimeout(1000)
    await frame.locator(`[data-tab="${tab.id}"]`).click()
    await expect(frame.locator(`#${tab.id}-panel`)).toBeVisible()
    await frame
      .locator(`#${tab.id}-panel`)
      .screenshot({ path: info.outputPath(`easel-${tab.id}.png`) })
  }

  await frame.locator('[data-tab="skills"]').click()
  const tools = [
    ['doc-convert', 'document-export-panel'],
    ['mindmap', 'mindmap-export-panel'],
    ['infographic', 'infographic-export-panel'],
    ['data-report', 'data-report-panel'],
    ['chart-visualization', 'chart-panel'],
    ['image-enhance', 'image-enhance-panel'],
    ['card-quote', 'cards-panel']
  ] as const
  for (const [skill, panel] of tools) {
    await frame.locator('#skill-query').fill(skill)
    await frame.locator('#skill-refresh').click()
    await expect
      .poll(
        async () => {
          const status = await frame.locator('#skill-status').textContent()
          if (status === 'Too many requests.') {
            await frame.locator('#skill-refresh').click()
          }
          return status
        },
        { intervals: [1000, 3000, 10_000], timeout: 35_000 }
      )
      .toBe('已完成 · Done')
    await frame.locator('#skill-list').selectOption(skill)
    await expect(frame.locator(`#${panel}`)).toBeVisible()
    await frame.locator(`#${panel}`).screenshot({ path: info.outputPath(`easel-${skill}.png`) })
  }
  await writeFile(info.outputPath('easel-surfaces.json'), JSON.stringify({ tabs, tools }, null, 2))

  await orcaPage.getByRole('button', { name: 'Workflow', exact: true }).click()
  await expect(orcaPage.getByTestId('workflow-workspace-page')).toBeVisible()
  await orcaPage.screenshot({ path: info.outputPath('studio-workflow.png') })
  await orcaPage.evaluate(() => window.__store?.getState().openSettingsPage())
  await expect(orcaPage.getByPlaceholder('Search settings')).toBeVisible()
  await orcaPage.screenshot({ path: info.outputPath('orca-settings.png'), animations: 'disabled' })
})
