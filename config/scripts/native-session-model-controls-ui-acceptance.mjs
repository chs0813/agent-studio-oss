import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import {
  connectHiddenCdp,
  waitForFirstRendererPage
} from './agent-studio-hidden-cdp-acceptance.mjs'
import { validateNativeModelControlsObservation } from './native-session-model-controls-ui-acceptance-support.mjs'

const fail = (message) => {
  throw new Error(message)
}

export async function inspectNativeModelControls(
  page,
  system,
  screenshot,
  { waitForMenuItems = false } = {}
) {
  await page.waitForFunction(() => Boolean(window.api?.nativeChat))
  const modelTrigger = page.locator('[data-native-chat-root="true"] button[aria-label]')
  const triggerLabels = await modelTrigger.evaluateAll((buttons) =>
    buttons
      .filter((button) => {
        const label = button.getAttribute('aria-label') ?? ''
        const style = window.getComputedStyle(button)
        return (
          /model|模型/i.test(label) &&
          !button.disabled &&
          button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
          button.getClientRects().length > 0 &&
          style.visibility !== 'hidden' &&
          style.display !== 'none'
        )
      })
      .map((button) => button.getAttribute('aria-label') ?? '')
  )
  if (triggerLabels.length === 1) {
    await page.getByRole('button', { name: triggerLabels[0], exact: true }).click()
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('[role="menu"]')).some((element) =>
        element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      )
    )
    if (waitForMenuItems) {
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')).some(
          (element) => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        )
      )
    }
  }
  const observation = await page.evaluate(
    async ({ triggerLabels }) => {
      const visible = (element) => {
        const style = window.getComputedStyle(element)
        return (
          element.getClientRects().length > 0 &&
          element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
          style.visibility !== 'hidden' &&
          style.display !== 'none'
        )
      }
      const menus = Array.from(document.querySelectorAll('[role="menu"]')).filter(visible)
      const menu = menus.at(-1) ?? null
      const groupToggle = menu?.querySelector('[aria-expanded]') ?? null
      const rowCount = () =>
        menu
          ? Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')).filter(
              visible
            ).length
          : 0
      const before = rowCount()
      if (groupToggle instanceof HTMLElement) {
        groupToggle.click()
        await new Promise((done) => requestAnimationFrame(() => done()))
      }
      const after = rowCount()
      if (groupToggle instanceof HTMLElement) {
        groupToggle.click()
      }
      const trigger = Array.from(document.querySelectorAll('button[aria-label]')).find(
        (button) => button.getAttribute('aria-label') === triggerLabels[0]
      )
      const composer = trigger?.closest('form') ?? trigger?.parentElement ?? null
      return {
        modelTriggers: triggerLabels,
        pageTextHasInheritance: /inherit native settings|继承(?:原|本)系统(?:设置|配置)/i.test(
          `${composer?.textContent ?? ''} ${menu?.textContent ?? ''}`
        ),
        menuVisible: menu !== null,
        menuItemCount: before,
        menuOverflowsHorizontally: menu ? menu.scrollWidth > menu.clientWidth + 1 : false,
        groupToggleCount: menu?.querySelectorAll('[aria-expanded]').length ?? 0,
        groupToggleChangedRows: groupToggle ? after < before : false
      }
    },
    { triggerLabels }
  )
  const errors = validateNativeModelControlsObservation(observation)
  await page.screenshot({
    path: resolve(screenshot),
    fullPage: true,
    mask: [page.locator('[data-native-chat-scroll]')],
    maskColor: '#f4f4f5'
  })
  if (errors.length > 0) {
    fail(
      `${system} native model controls failed: ${errors.join('; ')}; labels=${JSON.stringify(triggerLabels)}`
    )
  }
  return { system, observation }
}

if (process.argv[1] === import.meta.filename) {
  const port = Number(process.env.ORCA_NATIVE_CONTROLS_CDP_PORT)
  const system = process.env.ORCA_NATIVE_CONTROLS_SYSTEM?.trim()
  const screenshot = process.env.ORCA_NATIVE_CONTROLS_SCREENSHOT?.trim()
  if (
    process.env.ORCA_BACKGROUND_LAUNCH !== '1' ||
    !Number.isInteger(port) ||
    port <= 0 ||
    !system ||
    !screenshot
  ) {
    throw new Error('Require background launch, CDP port, system and screenshot path')
  }
  const browser = await connectHiddenCdp({ chromium, port, fail })
  try {
    const page = await waitForFirstRendererPage({ browser, fail })
    const result = await inspectNativeModelControls(page, system, screenshot)
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  } finally {
    await browser.close()
  }
}
