// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  content: vi.fn(),
  handlers: new Map<string, () => Promise<void>>()
}))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    element: (id: string) => document.getElementById(id),
    bindAction: (id: string, _status: string, handler: () => Promise<void>) =>
      mocks.handlers.set(id, handler)
  })
)
afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.handlers.clear()
  vi.resetModules()
})
async function panel() {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  document.body.innerHTML = readFileSync(join(root, 'chart-panel.html'), 'utf8')
  await import(join(root, 'chart-panel.js'))
  const input = document.querySelector<HTMLInputElement>('#chart-input')
  const output = document.querySelector<HTMLInputElement>('#chart-output')
  if (!input || !output) {
    throw new Error('Required chart fields')
  }
  input.value = 'data/chart.json'
  output.value = 'outputs/chart.png'
  const render = mocks.handlers.get('chart-render')
  if (!render) {
    throw new Error('Required chart action')
  }
  return { input, render }
}
const result = {
  chartType: 'sankey',
  backend: 'antv-gpt-vis',
  width: 1800,
  height: 1200,
  previewDataUrl: 'data:image/jpeg;base64,AA==',
  files: [
    { path: 'outputs/chart.png', mediaType: 'image/png', byteLength: 1024, sha256: 'sha256:abc' }
  ]
}
it('uses the shared owner and shows actual files, physical dimensions and embedded preview', async () => {
  const { render } = await panel()
  mocks.content.mockResolvedValue(result)
  await render()
  expect(mocks.content).toHaveBeenCalledWith('charts.render', {
    inputPath: 'data/chart.json',
    outputPath: 'outputs/chart.png'
  })
  expect(document.querySelector('#chart-details')?.textContent).toContain('1800 × 1200')
  expect(document.querySelector('#chart-files')?.textContent).toContain('sha256:abc')
  expect(document.querySelector<HTMLImageElement>('#chart-preview')?.src).toBe(
    result.previewDataUrl
  )
  expect(document.querySelector<HTMLElement>('#chart-result')?.hidden).toBe(false)
})
it('hides old output on edits and ignores stale completed requests', async () => {
  const { input, render } = await panel()
  const pending = Promise.withResolvers<unknown>()
  mocks.content.mockReturnValue(pending.promise)
  const running = render()
  input.value = 'data/new.json'
  input.dispatchEvent(new Event('input'))
  pending.resolve(result)
  await running
  expect(document.querySelector<HTMLElement>('#chart-result')?.hidden).toBe(true)
  expect(document.querySelector('#chart-preview')?.hasAttribute('src')).toBe(false)
})
it('does not retain prior success or fabricate an image on service failure', async () => {
  const { render } = await panel()
  mocks.content.mockResolvedValueOnce(result)
  await render()
  mocks.content.mockRejectedValueOnce(new Error('Service unavailable'))
  await expect(render()).rejects.toThrow('Service unavailable')
  expect(document.querySelector<HTMLElement>('#chart-result')?.hidden).toBe(true)
  expect(document.querySelector('#chart-preview')?.hasAttribute('src')).toBe(false)
})
it('refuses empty paths before submitting data to the public service', async () => {
  const { input, render } = await panel()
  input.value = ' '
  await expect(render()).rejects.toThrow('JSON')
  expect(mocks.content).not.toHaveBeenCalled()
})
