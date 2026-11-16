/**
 * End-to-end coverage for the Automations runs surface.
 *
 * The test intentionally does not depend on seeded run history: a fresh E2E
 * profile may have no automations, but the Runs navigation and empty state must
 * still be usable.
 */

import { test, expect } from './helpers/orca-app'
import { waitForSessionReady } from './helpers/store'

test('opens the runs dashboard and returns to automations', async ({ orcaPage }) => {
  await waitForSessionReady(orcaPage)

  await orcaPage.evaluate(() => {
    const store = window.__store
    if (!store) {
      throw new Error('window.__store is not available')
    }
    store.getState().openAutomationsPage()
  })

  const locale = await orcaPage.evaluate(
    () => document.documentElement.lang || navigator.language || 'en'
  )
  const isChinese = locale.toLowerCase().startsWith('zh')
  const runsButton = orcaPage.getByRole('button', { name: isChinese ? '运行' : 'Runs' })
  await expect(runsButton).toBeVisible()
  await runsButton.click()

  const labels = isChinese
    ? {
        breadcrumb: '自动化面包屑',
        successful24h: '成功 · 24 小时',
        failed24h: '失败 · 24 小时',
        successful7d: '成功 · 7 天',
        failed7d: '失败 · 7 天',
        filters: '筛选条件',
        refresh: '刷新运行',
        automation: '自动化',
        triggered: '已触发',
        status: '状态'
      }
    : {
        breadcrumb: 'Automations breadcrumb',
        successful24h: 'Successful · 24h',
        failed24h: 'Failed · 24h',
        successful7d: 'Successful · 7d',
        failed7d: 'Failed · 7d',
        filters: 'Filters',
        refresh: 'Refresh runs',
        automation: 'Automation',
        triggered: 'Triggered',
        status: 'Status'
      }
  await expect(orcaPage.getByRole('navigation', { name: labels.breadcrumb })).toBeVisible()
  await expect(orcaPage.getByText(labels.successful24h)).toBeVisible()
  await expect(orcaPage.getByText(labels.failed24h)).toBeVisible()
  await expect(orcaPage.getByText(labels.successful7d)).toBeVisible()
  await expect(orcaPage.getByText(labels.failed7d)).toBeVisible()
  await expect(orcaPage.getByRole('button', { name: labels.filters })).toBeVisible()
  await expect(orcaPage.getByRole('button', { name: labels.refresh })).toBeVisible()
  await expect(orcaPage.getByText(labels.automation, { exact: true }).last()).toBeVisible()
  await expect(orcaPage.getByText(labels.triggered, { exact: true }).last()).toBeVisible()
  await expect(orcaPage.getByText(labels.status, { exact: true }).last()).toBeVisible()

  await orcaPage
    .getByRole('navigation', { name: labels.breadcrumb })
    .getByRole('button', { name: isChinese ? '自动化' : 'Automations' })
    .click()
  await expect(
    orcaPage.getByRole('heading', { name: isChinese ? '自动化' : 'Automations' })
  ).toBeVisible()
  await expect(runsButton).toBeVisible()
})
