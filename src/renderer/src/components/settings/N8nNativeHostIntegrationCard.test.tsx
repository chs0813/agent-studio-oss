// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { N8nNativeHostApi } from '../../../../shared/workflow-n8n-settings'
import { N8nNativeHostIntegrationCard } from './N8nNativeHostIntegrationCard'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)

function fixture() {
  let running = false
  let port = 0
  const configure = vi.fn(async (input: { enabled: boolean; port: number }) => {
    running = input.enabled
    port = input.port || 45321
    return status()
  })
  const status = () => ({
    running,
    connectionId: null,
    bridgeUrl: running ? `http://127.0.0.1:${port}` : null,
    protectionGap: null,
    capabilities: { task: true, status: true, cancel: true, retry: true, output: true }
  })
  const getStatus = vi.fn(async () => ({
    ...status(),
    settings: port
      ? { enabled: running, port, connectionId: '00000000-0000-4000-8000-000000000001' }
      : null,
    startupError: null
  }))
  const stop = vi.fn(async () => {
    running = false
    return status()
  })
  const exportCredential = vi.fn(async () => ({
    written: true,
    path: '/chosen/n8n-credential.json'
  }))
  const api: N8nNativeHostApi = { getStatus, configure, stop, exportCredential }
  return { api, configure, getStatus, stop, exportCredential }
}

describe('n8n native host integration controls', () => {
  it('stays disabled until chosen, persists the selected port, exports through IPC and stops through its owner', async () => {
    const f = fixture()
    render(<N8nNativeHostIntegrationCard api={f.api} />)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Enable bridge' }).hasAttribute('disabled')).toBe(
        false
      )
    )
    expect(f.configure).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Local port'), { target: { value: '46200' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enable bridge' }))
    await screen.findByText('http://127.0.0.1:46200')
    expect(f.configure).toHaveBeenCalledWith({ enabled: true, port: 46200 })
    fireEvent.click(screen.getByRole('button', { name: 'Export n8n credential' }))
    await screen.findByText(/\/chosen\/n8n-credential.json/)
    expect(f.exportCredential).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Disable bridge' }))
    await screen.findByText('Bridge disabled')
    expect(f.stop).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('n8n-native-bridge-url')).toBeNull()
  })

  it('rejects invalid ports and keeps errors recoverable without showing raw main-process details', async () => {
    const f = fixture()
    render(<N8nNativeHostIntegrationCard api={f.api} />)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Enable bridge' }).hasAttribute('disabled')).toBe(
        false
      )
    )
    fireEvent.change(screen.getByLabelText('Local port'), { target: { value: '65536' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enable bridge' }))
    await screen.findByText('Enter a port from 0 to 65535.')
    expect(f.configure).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Local port'), { target: { value: '0' } })
    f.configure.mockRejectedValueOnce(new Error('private detail'))
    fireEvent.click(screen.getByRole('button', { name: 'Enable bridge' }))
    await screen.findByRole('alert')
    expect(screen.queryByText(/private detail/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})
