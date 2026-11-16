// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import { StudioAutonomySettings } from './StudioAutonomySettings'

afterEach(cleanup)

describe('Studio autonomy settings', () => {
  it('discards currency drafts on an explicit owner reload even if its revision is unchanged', async () => {
    const snapshot = {
      ...emptyDirectoryGovernance(),
      revision: 7,
      projects: [],
      approvalPolicy: {
        schemaVersion: 1,
        global: {
          spend: {
            mode: 'operator',
            amountTiers: [{ currency: 'USD', maxMinor: 500, mode: 'superior' }]
          }
        }
      }
    } satisfies ManagedAgentDirectorySnapshot
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { managedAgents: { getDirectory: async () => snapshot, saveApprovalPolicy: vi.fn() } }
    })
    render(<StudioAutonomySettings />)
    const input = await screen.findByLabelText<HTMLInputElement>('Currency code')
    fireEvent.focusOut(input, { target: { value: 'EUR' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLInputElement>('Currency code').value).toBe('USD')
    )
  })
  it('only writes a preset after save, using the original owner revision', async () => {
    const snapshot = { ...emptyDirectoryGovernance(), revision: 7, projects: [] }
    const saveApprovalPolicy = vi.fn(async () => snapshot)
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        managedAgents: {
          getDirectory: async () => snapshot,
          saveApprovalPolicy
        }
      }
    })
    render(<StudioAutonomySettings />)
    const preset = screen.getByRole('button', { name: 'Conservative: my approval' })
    await waitFor(() => expect(preset.hasAttribute('disabled')).toBe(false))
    fireEvent.click(preset)
    expect(saveApprovalPolicy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save policy' }))
    await waitFor(() => expect(saveApprovalPolicy).toHaveBeenCalledOnce())
    expect(saveApprovalPolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedRevision: 7,
        policy: expect.objectContaining({
          global: expect.objectContaining({ spend: { mode: 'operator' } })
        })
      })
    )
  })

  it('shows owner failures and leaves saving disabled until a snapshot is available', async () => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        managedAgents: {
          getDirectory: async () => {
            throw new Error('directory unavailable')
          },
          saveApprovalPolicy: vi.fn()
        }
      }
    })
    render(<StudioAutonomySettings />)
    expect((await screen.findByRole('alert')).textContent).toBe('directory unavailable')
    expect(screen.getByRole('button', { name: 'Save policy' }).hasAttribute('disabled')).toBe(true)
  })
})
