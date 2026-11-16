// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { N8nEngineApi, N8nEngineStatus } from '../../../../shared/workflow-n8n-engine-types'
import { N8nEngineIntegrationCard } from './N8nEngineIntegrationCard'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)

function fixture() {
  let status: N8nEngineStatus = { settings: null, hasCredential: false, protectionGap: null }
  const connect = vi.fn(async (input: { baseUrl: string; apiKey: string }) => {
    status = {
      settings: { baseUrl: input.baseUrl, connectionId: '00000000-0000-4000-8000-000000000001' },
      hasCredential: true,
      protectionGap: null
    }
    return status
  })
  const api: N8nEngineApi = {
    getStatus: async () => status,
    connect,
    disconnect: async () => {
      status = { settings: null, hasCredential: false, protectionGap: null }
      return status
    },
    listWorkflows: async () => ({ data: [], nextCursor: null }),
    getWorkflow: async () => {
      throw new Error('unused')
    },
    createWorkflow: async () => {
      throw new Error('unused')
    },
    listExecutions: async () => ({ data: [], nextCursor: null }),
    getExecution: async () => {
      throw new Error('unused')
    },
    getExecutionControls: async () => {
      throw new Error('unused')
    },
    decideExecution: async () => {
      throw new Error('unused')
    },
    cancelExecution: async () => {
      throw new Error('unused')
    },
    stopExecution: async () => {
      throw new Error('unused')
    },
    retryExecution: async () => {
      throw new Error('unused')
    }
  }
  const openEditor = vi.fn(async () => true)
  return { api, connect, openEditor }
}

describe('n8n engine connection controls', () => {
  it('reports the browser workspace refusal without misreporting a connection or key failure', async () => {
    const f = fixture()
    await f.api.connect({ baseUrl: 'https://original.example', apiKey: 'key' })
    f.openEditor.mockResolvedValueOnce(false)
    render(<N8nEngineIntegrationCard api={f.api} openEditor={f.openEditor} />)
    await screen.findByText('Configured')
    fireEvent.click(screen.getByText('Open n8n editor'))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Unable to open the n8n editor in this workspace.'
    )
  })
  it('connects with explicit user input, clears the key and opens the original editor through the browser owner', async () => {
    const f = fixture()
    render(<N8nEngineIntegrationCard api={f.api} openEditor={f.openEditor} />)
    await screen.findByText('Not configured')
    fireEvent.change(screen.getByLabelText('Service URL'), {
      target: { value: 'http://127.0.0.1:6789' }
    })
    fireEvent.change(screen.getByLabelText('n8n API key'), { target: { value: 'private-key' } })
    fireEvent.click(screen.getByText('Connect'))
    await screen.findByText('Configured')
    expect(f.connect).toHaveBeenCalledWith({
      baseUrl: 'http://127.0.0.1:6789',
      apiKey: 'private-key'
    })
    expect(screen.getByLabelText('n8n API key')).toHaveProperty('value', '')
    fireEvent.click(screen.getByText('Open n8n editor'))
    await waitFor(() => expect(f.openEditor).toHaveBeenCalledWith('http://127.0.0.1:6789'))
    fireEvent.click(screen.getByText('Disconnect'))
    await screen.findByText('Not configured')
  })

  it('preserves the original editor connection after a rejected replacement and hides raw credential errors', async () => {
    const f = fixture()
    await f.api.connect({ baseUrl: 'https://original.example', apiKey: 'original-key' })
    f.connect.mockRejectedValueOnce(new Error('X-N8N-API-KEY: private-key'))
    render(<N8nEngineIntegrationCard api={f.api} openEditor={f.openEditor} />)
    await screen.findByText('Configured')
    fireEvent.change(screen.getByLabelText('Service URL'), {
      target: { value: 'https://replacement.example' }
    })
    fireEvent.change(screen.getByLabelText('n8n API key'), { target: { value: 'wrong-key' } })
    fireEvent.click(screen.getByText('Connect'))
    await screen.findByRole('alert')
    expect(screen.getByRole('alert').textContent).not.toContain('private-key')
    fireEvent.click(screen.getByText('Open n8n editor'))
    await waitFor(() => expect(f.openEditor).toHaveBeenCalledWith('https://original.example'))
  })
})
