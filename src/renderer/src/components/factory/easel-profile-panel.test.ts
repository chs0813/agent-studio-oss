// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  content: vi.fn(),
  actions: new Map<string, () => Promise<void>>(),
  pending: new Array<Promise<unknown>>()
}))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    element: (id: string) => document.getElementById(id),
    bindAction: (id: string, _status: string, handler: () => Promise<void>) =>
      mocks.actions.set(id, handler),
    runAction: (_id: string, status: string, handler: () => Promise<void>) => {
      const pending = handler().catch((error: unknown) => {
        const target = document.getElementById(status)
        if (target) {
          target.textContent = error instanceof Error ? error.message : String(error)
        }
      })
      mocks.pending.push(pending)
      return pending
    },
    option: (value: string, textContent: string) =>
      Object.assign(document.createElement('option'), { value, textContent })
  })
)
afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.actions.clear()
  mocks.pending.splice(0)
  vi.resetModules()
})
function select(id: string): HTMLSelectElement {
  const result = document.getElementById(id)
  if (!(result instanceof HTMLSelectElement)) {
    throw new Error(`Missing select ${id}`)
  }
  return result
}
function editor(): HTMLTextAreaElement {
  const result = document.getElementById('profile-content')
  if (!(result instanceof HTMLTextAreaElement)) {
    throw new Error('Missing editor')
  }
  return result
}
function change(id: string, value: string) {
  select(id).value = value
  select(id).dispatchEvent(new Event('change'))
}
async function openPanel() {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  document.body.innerHTML = readFileSync(resolve(root, 'content-panels.html'), 'utf8')
  for (const name of ['alpha', 'beta']) {
    select('profile-list').append(
      Object.assign(document.createElement('option'), { value: name, textContent: name })
    )
  }
  select('profile-list').value = 'alpha'
  for (const filename of ['identity.md', 'audience.md']) {
    select('profile-file').append(
      Object.assign(document.createElement('option'), { value: filename, textContent: filename })
    )
  }
  select('profile-file').value = 'identity.md'
  return import(resolve(root, 'profile-panel.js'))
}

it.each(['success', 'error'])(
  'ignores obsolete file read %s and saves only the current file',
  async (outcome) => {
    await openPanel()
    const old = Promise.withResolvers<unknown>()
    mocks.content.mockImplementation((operation: string, input: { filename?: string }) => {
      if (operation === 'profiles.writeFile') {
        return Promise.resolve({})
      }
      return input.filename === 'identity.md'
        ? old.promise
        : Promise.resolve({ content: 'Current audience body' })
    })
    change('profile-file', 'identity.md')
    change('profile-file', 'audience.md')
    await vi.waitFor(() => expect(editor().value).toBe('Current audience body'))
    if (outcome === 'error') {
      old.reject(new Error('Old identity read failed'))
    } else {
      old.resolve({ content: 'Obsolete identity body' })
    }
    await Promise.all(mocks.pending)
    expect(editor().value).toBe('Current audience body')
    expect(document.querySelector('#profile-status')?.textContent).not.toContain('Old identity')
    editor().value = 'Edited audience body'
    await mocks.actions.get('profile-save')?.()
    expect(mocks.content).toHaveBeenLastCalledWith('profiles.writeFile', {
      name: 'alpha',
      filename: 'audience.md',
      content: 'Edited audience body'
    })
  }
)

it.each(['pending', 'failed'])(
  'does not save an unverified %s file over existing data',
  async (outcome) => {
    await openPanel()
    const read = Promise.withResolvers<unknown>()
    mocks.content.mockImplementation((operation: string) =>
      operation === 'profiles.readFile' ? read.promise : Promise.resolve({})
    )
    editor().value = 'Previous file body'
    change('profile-file', 'audience.md')
    if (outcome === 'failed') {
      read.reject(new Error('Current file read failed'))
      await Promise.all(mocks.pending)
    }
    await expect(mocks.actions.get('profile-save')?.()).rejects.toThrow('尚未读取完成')
    expect(mocks.content.mock.calls.some(([operation]) => operation === 'profiles.writeFile')).toBe(
      false
    )
    expect(editor().value).toBe('')
    if (outcome === 'pending') {
      read.resolve({ content: '' })
      await Promise.all(mocks.pending)
      editor().value = 'New body for empty file'
      await mocks.actions.get('profile-save')?.()
      expect(mocks.content).toHaveBeenLastCalledWith('profiles.writeFile', {
        name: 'alpha',
        filename: 'audience.md',
        content: 'New body for empty file'
      })
    }
  }
)

it.each(['success', 'error'])(
  'keeps newer profile files after obsolete file list %s',
  async (outcome) => {
    await openPanel()
    const old = Promise.withResolvers<unknown>()
    mocks.content.mockImplementation((operation: string, input: { name?: string }) => {
      if (operation === 'profiles.files') {
        return input.name === 'alpha'
          ? old.promise
          : Promise.resolve({ files: [{ filename: 'audience.md' }] })
      }
      return Promise.resolve({ content: 'Beta body' })
    })
    change('profile-list', 'alpha')
    change('profile-list', 'beta')
    await vi.waitFor(() =>
      expect([...select('profile-file').options].map((entry) => entry.value)).toEqual([
        'audience.md'
      ])
    )
    if (outcome === 'error') {
      old.reject(new Error('Old profile file list failed'))
    } else {
      old.resolve({ files: [{ filename: 'identity.md' }] })
    }
    await Promise.all(mocks.pending)
    expect(select('profile-list').value).toBe('beta')
    expect([...select('profile-file').options].map((entry) => entry.value)).toEqual(['audience.md'])
    expect(document.querySelector('#profile-status')?.textContent).not.toContain('Old profile')
  }
)

it.each(['success', 'error'])(
  'keeps user selection after obsolete catalogue %s',
  async (outcome) => {
    const view = await openPanel()
    const catalogue = Promise.withResolvers<unknown>()
    mocks.content.mockImplementation((operation: string) =>
      operation === 'profiles.list' ? catalogue.promise : Promise.resolve({ files: [] })
    )
    const pending = view.refreshProfiles()
    change('profile-list', 'beta')
    await Promise.all(mocks.pending)
    if (outcome === 'error') {
      catalogue.reject(new Error('Old catalogue failed'))
    } else {
      catalogue.resolve({
        items: [{ name: 'alpha' }, { name: 'beta' }],
        nextOffset: null,
        selected: 'alpha'
      })
    }
    await pending
    expect(select('profile-list').value).toBe('beta')
  }
)

it('does not carry an old profile body into the new profile save', async () => {
  await openPanel()
  const old = Promise.withResolvers<unknown>()
  mocks.content.mockImplementation((operation: string, input: { name?: string }) => {
    if (operation === 'profiles.files') {
      return Promise.resolve({ files: [{ filename: 'identity.md' }] })
    }
    if (operation === 'profiles.readFile') {
      return input.name === 'alpha' ? old.promise : Promise.resolve({ content: 'Beta identity' })
    }
    return Promise.resolve({})
  })
  change('profile-file', 'identity.md')
  change('profile-list', 'beta')
  await vi.waitFor(() => expect(select('profile-file').options).toHaveLength(1))
  change('profile-file', 'identity.md')
  await vi.waitFor(() => expect(editor().value).toBe('Beta identity'))
  old.resolve({ content: 'Old alpha identity' })
  await Promise.all(mocks.pending)
  await mocks.actions.get('profile-save')?.()
  expect(mocks.content).toHaveBeenLastCalledWith('profiles.writeFile', {
    name: 'beta',
    filename: 'identity.md',
    content: 'Beta identity'
  })
})

it('keeps the active creator profile acknowledgement after an older catalogue response', async () => {
  const view = await openPanel()
  select('profile-list').value = 'beta'
  const catalogue = Promise.withResolvers<unknown>()
  mocks.content.mockImplementation((operation: string) => {
    if (operation === 'profiles.list') {
      return catalogue.promise
    }
    return Promise.resolve({ selected: 'beta', files: [] })
  })
  const pending = view.refreshProfiles()
  await mocks.actions.get('profile-select')?.()
  catalogue.resolve({
    items: [{ name: 'alpha' }, { name: 'beta' }],
    nextOffset: null,
    selected: 'alpha'
  })
  await pending
  expect(document.querySelector('#profile-selection')?.textContent).toContain('beta')
  expect(mocks.content).toHaveBeenCalledWith('profiles.select', { name: 'beta' })
})
