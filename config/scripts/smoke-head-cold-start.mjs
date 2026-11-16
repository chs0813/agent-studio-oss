/**
 * Cold-start smoke check for HEAD: drives the already-running windowless Electron
 * instance over CDP.
 *
 * Asks the two questions that matter after a change to routing or a page: does the
 * app boot, and do the pages it touches still render rather than white-screen. It
 * asserts no behaviour — a white screen, an error boundary, or a page error is the
 * signal.
 *
 * Launch the instance first, in the background, and let this connect to it:
 *
 *   D=$(mktemp -d /tmp/orca-smoke-XXXX) && mkdir -p "$D"
 *   ORCA_BACKGROUND_LAUNCH=1 ORCA_E2E_HEADLESS=1 \
 *     env -u NODE_OPTIONS ./node_modules/.bin/electron . \
 *     --user-data-dir="$D" --remote-debugging-port=9333 --no-sandbox
 *
 * The `env -u NODE_OPTIONS` is not optional — see the note below. `ORCA_BACKGROUND_LAUNCH=1`
 * keeps the run windowless and off the OS foreground, so it can use the machine without
 * taking focus from whoever is at it; that policy lives in
 * `src/main/window/foreground-activation-policy.ts`.
 *
 * Why this connects instead of launching: an earlier self-launching version could not
 * boot the app from inside a Node `spawn`, and the reason is worth recording rather
 * than rediscovering. The child died at bootstrap with
 * `Cannot read properties of undefined (reading 'isPackaged')` — `require('electron').app`
 * never populated — under every variation tried: the bundled binary or the `.bin` shim,
 * `detached` or not, `NODE_OPTIONS` emptied or deleted. The same command line run as a
 * background shell job boots fine. Something about being a descendant of this host's
 * toolchain, not the arguments, is what breaks it.
 *
 * Run: node config/scripts/smoke-head-cold-start.mjs
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const CDP_PORT = Number(process.env.SMOKE_CDP_PORT ?? 9333)
const SHOTS = process.env.SMOKE_SHOT_DIR ?? join(tmpdir(), 'orca-smoke-shots')

const results = []
const record = (name, ok, detail) => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

mkdirSync(SHOTS, { recursive: true })

let browser
try {
  const version = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`).then((r) => r.json())
  record('electron reachable', true, `${version.Browser} ${version['Protocol-Version']}`)

  browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`)
  const page = browser.contexts()[0]?.pages()[0]
  if (!page) {
    throw new Error('no_renderer_page_over_cdp')
  }
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error}`))
  page.on('console', (message) => {
    if (message.type() === 'error') {
      pageErrors.push(`console.error: ${message.text()}`)
    }
  })

  // Why the wait: the shell mounts before hydration finishes, which reads exactly like a
  // white screen. Waiting for real sidebar text is what tells the two apart.
  await page.waitForFunction(() => (document.body.innerText ?? '').includes('工作流'), {
    timeout: 45_000
  })
  record('renderer hydrated', true, await page.title())

  const openPage = async (label, navText) => {
    const before = await page.evaluate(() => document.body.innerText)
    await page.getByText(navText, { exact: true }).first().click({ timeout: 20_000 })
    await sleep(3_000)
    const after = await page.evaluate(() => document.body.innerText)
    const shot = join(SHOTS, `${label}.png`)
    await page.screenshot({ path: shot })
    const errorBoundary = /something went wrong|unhandled|error boundary/i.test(after)
    // Why "changed" is part of the check: a click that lands nowhere leaves the same text,
    // which would otherwise pass as a render.
    record(
      `${label} renders`,
      after.trim().length > 0 && !errorBoundary && after !== before,
      `${after.trim().length} chars, shot ${shot}`
    )
  }

  await openPage('workflow', '工作流')
  await openPage('rooms', '协作 Room')
  record('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | ') || 'none')
} catch (error) {
  record('smoke run completed', false, String(error))
} finally {
  if (browser) {
    await browser.close().catch(() => {})
  }
}

const failed = results.filter((entry) => !entry.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
if (failed.length > 0) {
  process.exitCode = 1
}
