// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const pending: Promise<void>[] = []
  return { content: vi.fn(), pending }
})
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    element: (id: string) => document.getElementById(id),
    bindAction: (id: string, status: string, handler: () => Promise<void> | void) => {
      document.getElementById(id)?.addEventListener('click', () => {
        mocks.pending.push(
          Promise.resolve()
            .then(handler)
            .catch((error: Error) => {
              const element = document.getElementById(status)
              if (element) {
                element.textContent = error.message
              }
            })
        )
      })
    }
  })
)
afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.pending.splice(0)
  vi.resetModules()
})
function field(id: string): HTMLInputElement | HTMLTextAreaElement {
  const element = document.getElementById(id)
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
    throw new Error('Missing field')
  }
  return element
}
function click(id: string) {
  const button = document.getElementById(id)
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error('Missing button')
  }
  button.click()
}
async function openPanel() {
  document.body.innerHTML = readFileSync(
    join(
      process.cwd(),
      'resources/plugins/launch/agent-studio.easel/frontend/breakdown-panel.html'
    ),
    'utf8'
  )
  await import('../../../../../resources/plugins/launch/agent-studio.easel/frontend/breakdown-panel.js')
  field('breakdown-input').value = '  原参考内容  '
  field('breakdown-report-path').value = ' outputs/breakdown/report.md '
}

it('prepares the native task without launching or writing an idea', async () => {
  await openPanel()
  mocks.content.mockResolvedValue({
    kind: 'planning_task',
    id: 'breakdown',
    profile: null,
    prompt: 'Six original requirements'
  })
  click('breakdown-prepare')
  await Promise.all(mocks.pending)
  expect(mocks.content.mock.calls).toEqual([['breakdown.prepare', { input: '原参考内容' }]])
  expect(document.getElementById('breakdown-status')?.textContent).toContain('任务已准备')
})

it('reads the real report path as literal text and saves through one owner operation', async () => {
  await openPanel()
  mocks.content.mockResolvedValueOnce({ content: '<b>报告预览</b>', isBinary: false })
  click('breakdown-read')
  await Promise.all(mocks.pending)
  expect(document.getElementById('breakdown-report')?.textContent).toBe('<b>报告预览</b>')
  expect(document.querySelector('#breakdown-report b')).toBeNull()
  mocks.content.mockResolvedValueOnce({
    kind: 'planning_item',
    entry: { note: '保存时重新读取的完整报告' }
  })
  click('breakdown-save')
  await Promise.all(mocks.pending)
  expect(mocks.content.mock.calls).toEqual([
    ['outputs.preview', { path: 'outputs/breakdown/report.md' }],
    ['breakdown.saveIdea', { input: '原参考内容', reportPath: 'outputs/breakdown/report.md' }]
  ])
  expect(document.getElementById('breakdown-report')?.textContent).toBe('保存时重新读取的完整报告')
  expect(document.getElementById('breakdown-status')?.textContent).toContain('已存入选题库')
})

it.each(['breakdown-clear', 'change-path'])(
  'does not restore a late report after %s',
  async (action) => {
    await openPanel()
    let release: ((value: { content: string; isBinary: boolean }) => void) | undefined
    mocks.content.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve
      })
    )
    click('breakdown-read')
    await vi.waitFor(() => expect(mocks.content).toHaveBeenCalledOnce())
    if (action === 'breakdown-clear') {
      click(action)
      await mocks.pending.at(-1)
      expect(field('breakdown-input').value).toBe('')
    } else {
      field('breakdown-report-path').value = 'outputs/another.md'
      field('breakdown-report-path').dispatchEvent(new Event('input'))
    }
    if (!release) {
      throw new Error('Missing report reader')
    }
    release({ content: '过期报告', isBinary: false })
    await Promise.all(mocks.pending)
    expect(document.getElementById('breakdown-report')?.textContent).toBe('')
    expect(document.getElementById('breakdown-report')?.hidden).toBe(true)
  }
)

it('retains user input and hides binary output instead of inventing a report', async () => {
  await openPanel()
  mocks.content.mockResolvedValue({ content: 'opaque bytes', isBinary: true })
  click('breakdown-read')
  await Promise.all(mocks.pending)
  expect(document.getElementById('breakdown-status')?.textContent).toContain('非空的正文报告')
  expect(field('breakdown-input').value).toBe('  原参考内容  ')
  expect(document.getElementById('breakdown-report')?.hidden).toBe(true)
})
