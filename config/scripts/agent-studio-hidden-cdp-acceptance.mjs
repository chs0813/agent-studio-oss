import { createHash } from 'node:crypto'
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const hashAcceptanceFile = async (path) => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

export const writeAcceptanceStageReceipt = ({ path, stageId, assertions, identities }) => {
  if (!path) {
    return
  }
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(
    path,
    `${JSON.stringify(
      {
        schemaVersion: 'agent-studio-mac-core-acceptance-stage.v1',
        stageId,
        gate: 'agent',
        generatedAt: new Date().toISOString(),
        status: 'passed',
        assertions,
        identities
      },
      null,
      2
    )}\n`
  )
}

export const connectHiddenCdp = async ({ chromium, port, fail }) => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
    } catch {
      await new Promise((done) => setTimeout(done, 1000))
    }
  }
  fail('CDP did not come up within 40s')
}

export const waitForFirstRendererPage = async ({ browser, fail }) => {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const page = browser.contexts().flatMap((context) => context.pages())[0]
    if (page) {
      return page
    }
    await new Promise((done) => setTimeout(done, 250))
  }
  fail('Electron renderer page did not appear within 20s of the CDP connection')
}

export const dismissAcceptanceOnboarding = async ({ page, fail }) => {
  const overlay = page.locator('[data-onboarding-overlay]')
  if (!(await overlay.isVisible().catch(() => false))) {
    return
  }
  for (const label of ['Skip', 'Not now', 'Close', '跳过', '以后再说', '关闭']) {
    const button = overlay.getByRole('button', { name: label, exact: true }).first()
    if (await button.isVisible().catch(() => false)) {
      await button.click()
      await overlay.waitFor({ state: 'hidden', timeout: 20_000 })
      return
    }
  }
  for (let step = 0; step < 6 && (await overlay.isVisible().catch(() => false)); step += 1) {
    const button = overlay
      .getByRole('button', { name: /Continue|继续|Add your first project|添加第一个项目/ })
      .first()
    if (!(await button.isVisible().catch(() => false))) {
      break
    }
    await button.click()
    await page.waitForTimeout(400)
  }
  if (await overlay.isVisible().catch(() => false)) {
    fail('Onboarding could not be dismissed in the isolated profile')
  }
}

export const closeAcceptanceDialogOverlay = async (page) => {
  const overlay = page.locator('[data-slot="dialog-overlay"]')
  if (await overlay.isVisible().catch(() => false)) {
    await page.keyboard.press('Escape')
    await overlay.waitFor({ state: 'hidden', timeout: 20_000 })
  }
}

export const clickAgentChatsNavigation = async ({
  page,
  fail,
  labels = ['Agent chats', '智能体会话']
}) => {
  await dismissAcceptanceOnboarding({ page, fail })
  await closeAcceptanceDialogOverlay(page)
  for (const label of labels) {
    const entry = page.getByText(label, { exact: true }).first()
    if (await entry.isVisible().catch(() => false)) {
      await entry.click({ timeout: 20_000 })
      return
    }
  }
  fail('Requested Studio navigation entry was not visible')
}
