import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  workshopFixture,
  MEDIA_TEMPLATE
} from '../studio-workshops/studio-workshop-template.fixture'
import { registerStudioWorkshopHandlers } from './studio-workshops'

const handlers = vi.hoisted(
  () => new Map<string, (event: unknown, input: unknown) => Promise<unknown>>()
)
const trusted = vi.hoisted(() => vi.fn<(event: unknown) => void>())
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, callback: (event: unknown, input: unknown) => Promise<unknown>) => {
      handlers.set(name, callback)
    }
  }
}))
vi.mock('./browser-renderer-trust', () => ({ requireTrustedBrowserRenderer: trusted }))
vi.mock('../studio-workshops/studio-workshop-runtime-events', () => ({
  recordWorkshopChange: () => false
}))

describe('trusted workshop template IPC', () => {
  const fixtures: ReturnType<typeof workshopFixture>[] = []
  const setup = (recovery: Promise<unknown> = Promise.resolve()) => {
    const f = workshopFixture()
    fixtures.push(f)
    registerStudioWorkshopHandlers(
      {
        getManagedAgentDirectory: () => f.directory.snapshot(),
        saveManagedAgentStructure: f.save
      },
      f.workflows,
      recovery,
      () => true
    )
    return f
  }
  const invoke = (method: string, input: unknown) => {
    const handler = handlers.get(`studioWorkshops:${method}`)
    if (!handler) {
      throw new Error('missing_fixture_handler')
    }
    return handler(undefined, input)
  }
  beforeEach(() => {
    handlers.clear()
    trusted.mockReset()
  })
  afterEach(() => {
    for (const f of fixtures.splice(0)) {
      f.repository.close()
    }
  })

  it('rejects untrusted callers before either original owner is changed', async () => {
    const f = setup()
    trusted.mockImplementation(() => {
      throw new Error('untrusted_renderer')
    })
    await expect(invoke('activate', f.request())).rejects.toThrow('untrusted_renderer')
    expect(f.save).not.toHaveBeenCalled()
    expect(f.workflows.list()).toEqual([])
  })

  it('uses the original recovery barrier and original service instance', async () => {
    let finish: (() => void) | undefined
    const recovery = new Promise<void>((resolve) => {
      finish = resolve
    })
    const f = setup(recovery)
    const pending = invoke('activate', f.request())
    expect(f.save).not.toHaveBeenCalled()
    expect(f.workflows.list()).toEqual([])
    finish?.()
    await expect(pending).resolves.toMatchObject({ status: 'applied' })
    expect(f.workflows.list()).toHaveLength(1)
    expect(f.agents.getInstances()).toEqual([])
  })

  it('reports a missing workflow owner explicitly without creating a repository', async () => {
    const f = setup()
    registerStudioWorkshopHandlers(
      {
        getManagedAgentDirectory: () => f.directory.snapshot(),
        saveManagedAgentStructure: f.save
      },
      null,
      Promise.resolve()
    )
    await expect(invoke('preview', { templateRef: MEDIA_TEMPLATE })).rejects.toThrow(
      'studio_workshop_workflow_owner_unavailable'
    )
    expect(f.save).not.toHaveBeenCalled()
  })

  it('accepts only template refs and CAS, never a plugin organization payload', async () => {
    const f = setup()
    await expect(invoke('activate', { ...f.request(), roles: [] })).rejects.toThrow()
    expect(f.save).not.toHaveBeenCalled()
    expect(f.workflows.list()).toEqual([])
  })
})
