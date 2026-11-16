import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it, vi } from 'vitest'

import { createStudioCollaborationKernel, createStudioRoomV2 } from './studio-orchestration-runtime'
import { departmentDirectory } from '../studio-tickets/studio-ticket.fixture'

const { quitListeners } = vi.hoisted(() => ({ quitListeners: Array<() => void>() }))
vi.mock('electron', () => ({
  app: { once: (_event: string, listener: () => void) => quitListeners.push(listener) },
  BrowserWindow: { getAllWindows: () => [] }
}))
afterAll(() => quitListeners.splice(0).forEach((listener) => listener()))

describe('Studio orchestration startup composition', () => {
  it('binds and closes the ticket approval owner on the original messaging lifetime', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-studio-approval-owner-'))
    const kernel = createStudioCollaborationKernel(directory)
    if (!kernel) {
      throw new Error('kernel unavailable')
    }
    const runtime = createStudioRoomV2(
      directory,
      {
        getManagedAgentInstances: () => [],
        getManagedAgentDirectory: () => departmentDirectory('dev-room')
      },
      kernel
    )
    try {
      expect(runtime?.getStatus()).toMatchObject({ ready: true })
      expect(runtime?.tickets?.ticketApprovals?.hasActiveOperations).toBe(false)
      expect(runtime?.tickets?.requests?.approvalPort).toBeDefined()
      await runtime?.close()
      expect(runtime?.tickets?.requests?.approvalPort).toBeUndefined()
    } finally {
      await runtime?.close()
      kernel.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })
  it('creates one kernel and Room runtime over the same user-data root', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-studio-orchestration-'))
    try {
      const kernel = createStudioCollaborationKernel(directory)
      expect(kernel).not.toBeNull()
      if (!kernel) {
        throw new Error('kernel unavailable')
      }
      const room = createStudioRoomV2(directory, { getManagedAgentInstances: () => [] }, kernel)
      try {
        expect(room?.getStatus()).toMatchObject({ ready: true })
        expect(kernel.repository).toBeDefined()
      } finally {
        await room?.close()
        kernel.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
