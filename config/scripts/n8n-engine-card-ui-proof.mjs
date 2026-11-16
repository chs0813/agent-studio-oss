import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export async function verifyN8nEngineCardUi({ page, directory, input }) {
  await page.getByRole('button', { name: 'Connect', exact: true }).waitFor({ timeout: 30000 })
  assert(await page.getByRole('button', { name: 'Open n8n editor' }).isDisabled())
  await page.waitForFunction(() => {
    const button = document.querySelector('button')
    return button && getComputedStyle(button).height === '32px'
  })
  await page.getByLabel('Service URL').fill(input.baseUrl)
  await page.getByLabel('n8n API key').fill(input.apiKey)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByText('Configured', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('n8n API key').inputValue(), '')
  assert(await page.getByRole('button', { name: 'Open n8n editor' }).isEnabled())
  const actual = await page.evaluate(() => window.api.n8nEngine.getStatus())
  assert.equal(actual.settings.baseUrl, input.baseUrl)
  assert.equal(actual.hasCredential, true)
  const stored = readFileSync(join(directory, 'settings.json'), 'utf8')
  assert(!stored.includes(input.apiKey))
  const encrypted = readFileSync(
    join(directory, 'integrations/n8n-engine', `${actual.settings.connectionId}.credential`)
  )
  assert(!encrypted.includes(Buffer.from(input.apiKey)))
  const hidden = await page.evaluate(() => window.n8nAcceptance.status())
  assert.equal(hidden.hidden, true)
  assert.equal(hidden.focused, false)
  await page.screenshot({ path: join(directory, 'engine-light.png') })
  const light = await page
    .locator('main')
    .evaluate((element) => getComputedStyle(element).backgroundColor)
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.waitForFunction((background) => {
    const main = document.querySelector('main')
    return main && getComputedStyle(main).backgroundColor !== background
  }, light)
  await page.screenshot({ path: join(directory, 'engine-dark.png') })
  await page.evaluate(() => window.resizeTo(500, 700))
  await page.screenshot({ path: join(directory, 'engine-narrow.png') })
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
  await page.getByText('Not configured', { exact: true }).waitFor()
  assert.equal((await page.evaluate(() => window.api.n8nEngine.getStatus())).hasCredential, false)
  return {
    status: 'passed',
    hidden: true,
    focused: false,
    realIpc: true,
    sourceComponent: true,
    controlledSettingsFixture: true,
    realPublicApiProbe: true,
    keyInputCleared: true,
    encryptedCredentialVerified: true,
    disconnectVerified: true,
    tailwindStylesVerified: true,
    darkAndNarrowScreenshots: true,
    nativeEditorOpen: 'browser-owner unit test only; not opened here',
    providerExecution: false,
    appBuildOrPackage: false,
    installedAppUpdated: false
  }
}
