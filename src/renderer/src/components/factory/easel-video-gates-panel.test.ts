// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ content: vi.fn(), call: vi.fn() }))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    call: mocks.call,
    element: (id: string) => document.getElementById(id),
    option: (value: string, label: string) => {
      const node = document.createElement('option')
      node.value = value
      node.textContent = label
      return node
    }
  })
)
afterEach(() => {
  document.body.replaceChildren()
  vi.resetModules()
  mocks.content.mockReset()
})

it('validates sync configuration and submits it through the existing gate owner', async () => {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  document.body.innerHTML = readFileSync(resolve(root, 'workshop-panel.html'), 'utf8')
  const { productionRequest } = await import(resolve(root, 'production-requests.js'))
  const field = document.querySelector<HTMLTextAreaElement>('#vg-sync')
  const output = document.querySelector<HTMLInputElement>('#vg-output')
  if (!field || !output) {
    throw new Error('Missing sync fields')
  }
  output.value = 'outputs/sync.json'
  field.value = 'broken'
  expect(() => productionRequest('vg')).toThrow('Sync configuration must be JSON')
  const audioSync = {
    referencePath: 'source.mp4',
    testPath: 'outputs/movie.mp4',
    windows: [[8, 14]]
  }
  field.value = JSON.stringify({ ...audioSync, windows: [[0, 20]] })
  expect(() => productionRequest('vg')).toThrow()
  field.value = JSON.stringify(audioSync)
  expect(productionRequest('vg')).toEqual({
    operation: 'videogates.run',
    outputPath: output.value,
    audioSync
  })
})

it('selects an existing frame record and sends original checks and an explicit threshold', async () => {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  document.body.innerHTML = readFileSync(resolve(root, 'workshop-panel.html'), 'utf8')
  await import(resolve(root, 'production-panel.js'))
  const id = 'a'.repeat(32)
  mocks.content.mockImplementation(async (operation: string) =>
    operation === 'production.list'
      ? {
          items: [
            {
              id,
              operation: 'motion.frames',
              title: 'Exact frames',
              createdAt: '2026-10-13T00:00:00Z'
            }
          ],
          total: 1,
          nextOffset: null
        }
      : {
          kind: 'video_quality_check',
          status: 'passed',
          gatesPassed: false,
          checks: [],
          artifacts: []
        }
  )
  const results = await import(resolve(root, 'production-results.js'))
  await results.refreshProductionResults()
  const fire = (id: string, value: string) => {
    const field = document.querySelector(`#${id}`)
    if (
      !(
        field instanceof HTMLInputElement ||
        field instanceof HTMLSelectElement ||
        field instanceof HTMLTextAreaElement
      )
    ) {
      throw new Error(`Missing ${id}`)
    }
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.dispatchEvent(new Event('change', { bubbles: true }))
  }
  fire('vg-frame-record', id)
  fire('vg-frame-checks', 'checks.json')
  fire('vg-output', 'outputs/qa.json')
  fire('vg-transition-threshold', '0.06')
  expect(document.querySelector<HTMLButtonElement>('#vg-submit')?.disabled).toBe(true)
  fire('vg-transitions', '[["outputs/a.png","outputs/b.png"]]')
  document.querySelector<HTMLButtonElement>('#vg-submit')?.click()
  await vi.waitFor(() =>
    expect(mocks.content).toHaveBeenCalledWith('videogates.run', {
      frameRecordId: id,
      frameChecksPath: 'checks.json',
      outputPath: 'outputs/qa.json',
      transitionPairs: [['outputs/a.png', 'outputs/b.png']],
      transitionThreshold: 0.06
    })
  )
})

it('validates real checks and visibly keeps a rejected report distinct from completed production', async () => {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  document.body.innerHTML = readFileSync(resolve(root, 'workshop-panel.html'), 'utf8')
  await import(resolve(root, 'production-panel.js'))
  const button = document.querySelector<HTMLButtonElement>('#vg-submit')
  const fire = (id: string, value: string) => {
    const field = document.querySelector(`#${id}`)
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) {
      throw new Error('Missing gate field')
    }
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }
  fire('vg-output', 'outputs/check.json')
  expect(button?.disabled).toBe(true)
  fire('vg-audio', 'outputs/movie.mp4')
  fire('vg-frames', 'broken')
  expect(button?.disabled).toBe(true)
  fire('vg-frames', '')
  expect(button?.disabled).toBe(false)
  fire('vg-transitions', 'broken')
  expect(button?.disabled).toBe(true)
  fire('vg-transitions', '')
  mocks.content.mockImplementation(async (operation) =>
    operation === 'production.list'
      ? { items: [], total: 1, nextOffset: null }
      : { kind: 'video_quality_check', gatesPassed: false, status: 'passed', artifacts: [] }
  )
  button?.click()
  await vi.waitFor(() =>
    expect(mocks.content).toHaveBeenCalledWith('videogates.run', {
      audioPath: 'outputs/movie.mp4',
      outputPath: 'outputs/check.json'
    })
  )
  await vi.waitFor(() =>
    expect(document.querySelector('#production-result')?.textContent).toContain('质量检查未通过')
  )
})

it('submits original scene gates and explicitly requested matching sheet through the same owner', async () => {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  document.body.innerHTML = readFileSync(resolve(root, 'workshop-panel.html'), 'utf8')
  await import(resolve(root, 'production-panel.js'))
  const fire = (id: string, value: string) => {
    const field = document.querySelector(`#${id}`)
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) {
      throw new Error('Missing declared gate field')
    }
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }
  fire('vg-output', 'outputs/check.json')
  fire('vg-timeline', 'scenes.json')
  fire('vg-layout', 'layout.json')
  fire('vg-duplication', 'scenes.json')
  fire('vg-reference', 'reference.json')
  fire('vg-transitions', '[["before.png","after.png"]]')
  document.querySelector<HTMLInputElement>('#vg-sheet')?.click()
  const button = document.querySelector<HTMLButtonElement>('#vg-submit')
  expect(button?.disabled).toBe(true)
  fire('vg-match', 'match.json')
  expect(button?.disabled).toBe(false)
  mocks.content.mockImplementation(async (operation) =>
    operation === 'production.list'
      ? { items: [], total: 1, nextOffset: null }
      : { kind: 'video_quality_check', gatesPassed: true, status: 'passed', artifacts: [] }
  )
  button?.click()
  await vi.waitFor(() =>
    expect(mocks.content).toHaveBeenCalledWith('videogates.run', {
      outputPath: 'outputs/check.json',
      timelinePath: 'scenes.json',
      layoutPath: 'layout.json',
      duplicationPath: 'scenes.json',
      referencePath: 'reference.json',
      matchPath: 'match.json',
      matchSheet: true,
      transitionPairs: [['before.png', 'after.png']]
    })
  )
  await vi.waitFor(() =>
    expect(document.querySelector('#production-result')?.textContent).toContain(
      '内容与版权审核未核验'
    )
  )
})
