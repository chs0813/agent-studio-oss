/** Source configuration UI only. Never launches a model or creates a real Room/coordination grant. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { compile } from '@tailwindcss/node'
import { Scanner } from '@tailwindcss/oxide'

export async function buildReviewUi(directory) {
  await build({
    entryPoints: ['config/scripts/easel-review-ui-renderer.tsx'],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    alias: { '@': resolve('src/renderer/src') },
    jsx: 'automatic',
    define: {
      'import.meta.env': '{"MODE":"test","DEV":false,"VITE_EXPOSE_STORE":false}',
      'process.env.NODE_ENV': '"production"'
    },
    loader: {
      '.svg': 'dataurl',
      '.png': 'dataurl',
      '.webp': 'dataurl',
      '.jpg': 'dataurl',
      '.gif': 'dataurl'
    },
    outfile: join(directory, 'review-ui.js')
  })
  const base = resolve('src/renderer/src/assets')
  const css = await compile(readFileSync(join(base, 'main.css'), 'utf8'), {
    base,
    onDependency: () => {}
  })
  const scanner = new Scanner({
    sources: [{ base: resolve('src/renderer/src'), pattern: '**/*.{tsx,ts}', negated: false }]
  })
  writeFileSync(join(directory, 'review-ui.css'), css.build(scanner.scan()))
  mkdirSync(join(directory, 'fonts'), { recursive: true })
  for (const name of ['Geist-Variable.woff2', 'SymbolsNerdFontMono-Regular.woff2']) {
    copyFileSync(join(base, 'fonts', name), join(directory, 'fonts', name))
  }
  writeFileSync(
    join(directory, 'review-ui.html'),
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="review-ui.css"></head><body><div id="review-root"></div><script src="review-ui.js"></script></body></html>'
  )
}

export async function verifyReviewUi(page, directory) {
  const task = JSON.parse(readFileSync(join(directory, 'content-preflight.json'), 'utf8')).value
  assert(task.reviewDraft && task.reviewDraft.prompt.length < 10000)
  page.on('pageerror', (error) =>
    writeFileSync(join(directory, 'review-ui-error.txt'), error.message)
  )
  await page.goto(pathToFileURL(join(directory, 'review-ui.html')).href)
  await page.waitForFunction(() => Boolean(window.reviewUiProof))
  await page.evaluate((draft) => window.reviewUiProof.mount(draft), {
    ...task.reviewDraft,
    sourceInput: task.input,
    executorAgentId: 'installed-codex-ui-seed'
  })
  await page.getByRole('button', { name: 'Create review task', exact: true }).click()
  const choose = async (label, name) => {
    await page.getByRole('combobox', { name: label, exact: true }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  await choose('Project', 'Isolated UI project')
  await choose('Room', 'Isolated UI Room')
  await choose('Executor', 'Retained executor (codex)')
  assert.match(
    await page.getByRole('combobox', { name: 'Executor' }).innerText(),
    /Retained executor/
  )
  await choose('Reviewer', 'Retained reviewer (grok)')
  await choose('Coordinator', 'UI fixture coordinator (codex)')
  const dialog = await page.getByRole('dialog').boundingBox()
  assert(dialog)
  for (const label of ['Executor', 'Reviewer', 'Coordinator']) {
    const box = await page.getByRole('combobox', { name: label, exact: true }).boundingBox()
    assert(
      box && box.x + box.width < dialog.x + dialog.width - 8,
      'Role selection must stay inside the dialog'
    )
  }
  assert.equal(
    await page.getByLabel('Assigned work', { exact: true }).inputValue(),
    task.reviewDraft.prompt
  )
  assert.equal(
    await page.getByLabel('Review criteria', { exact: true }).inputValue(),
    task.reviewDraft.reviewCriteria
  )
  const start = page.getByRole('button', { name: 'Confirm assignments and start', exact: true })
  assert(await page.getByLabel('Assigned work', { exact: true }).isEditable())
  assert(await start.isDisabled(), 'No implicit coordination authorization')
  assert.equal(await page.evaluate(() => window.reviewUiProof.attempts()), 0)
  await page.screenshot({ path: join(directory, 'review-configuration.png'), fullPage: true })
  return {
    sourceUi: true,
    boundExecutor: 'installed-codex-ui-seed',
    authorization: false,
    createAttempts: 0,
    realAgentsDispatched: 0
  }
}
