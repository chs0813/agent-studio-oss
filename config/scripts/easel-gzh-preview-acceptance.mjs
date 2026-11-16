/** Headless inspection of the original copy wrapper; no application build or system clipboard mutation. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const directory = process.env.ORCA_EASEL_GZH_DIRECTORY
assert(directory)
const result = JSON.parse(readFileSync(join(directory, 'result.json'), 'utf8'))
assert.equal(result.status, 'passed')
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
    : {})
})
try {
  const page = await browser.newPage({ viewport: { width: 760, height: 1000 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(pathToFileURL(join(directory, result.previewPath)).href)
  await page.screenshot({ path: join(directory, 'preview-desktop.png'), fullPage: true })
  assert.equal(await page.locator('#gzh-content > section').count(), 1)
  assert.equal(
    await page.locator('#gzh-content script, #gzh-content style, #gzh-content button').count(),
    0
  )
  await page.evaluate(() => {
    // Record the original selected rich-text range without changing the user's actual clipboard.
    document.execCommand = (command) => {
      if (command !== 'copy') {
        return false
      }
      const selection = window.getSelection()
      const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
      if (!range) {
        return false
      }
      const box = document.createElement('div')
      box.appendChild(range.cloneContents())
      window.__gzhCopiedHtml = box.innerHTML
      window.__gzhCopiedText = box.textContent
      return true
    }
  })
  await page.locator('#gzhCopyBtn').click()
  const copied = await page.evaluate(() => window.__gzhCopiedHtml)
  assert(copied.includes('<section') && copied.includes('span leaf='))
  assert(!copied.includes('<script') && !copied.includes('gzhCopyBtn'))
  const copiedText = await page.evaluate(() => window.__gzhCopiedText)
  assert(copiedText.includes('每份记录保留3项信息：来源、日期和原句。'))
  await page.setViewportSize({ width: 375, height: 900 })
  await page.screenshot({ path: join(directory, 'preview-mobile.png'), fullPage: true })
  const overflow = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth
  }))
  assert(overflow.content <= overflow.viewport + 1)
  assert.deepEqual(errors, [])
  writeFileSync(
    join(directory, 'preview-result.json'),
    JSON.stringify(
      {
        status: 'passed',
        viewports: [760, 375],
        originalCopySelectionVerified: true,
        copiedHtmlHasNoPreviewControls: true,
        systemClipboardModified: false,
        wechatEditorPasteVerified: false,
        pageErrors: errors,
        overflow
      },
      null,
      2
    )
  )
} finally {
  await browser.close()
}
