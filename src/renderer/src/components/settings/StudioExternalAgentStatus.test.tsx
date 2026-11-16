// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ExternalAgentReadiness } from '../../../../shared/studio-tools'
import { StudioExternalAgentStatus } from './StudioExternalAgentStatus'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)
const readiness: ExternalAgentReadiness = {
  providerId: 'grokbot',
  status: 'needsConfiguration',
  enabled: false,
  credentialsConfigured: true,
  blockers: ['callback_node_unconfigured', 'acl_unverified']
}

it('shows original owner readiness without treating configured credentials as enabled or offering dispatch', async () => {
  const read = vi.fn(async () => readiness)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { studioTools: { externalAgentStatus: read } }
  })
  render(<StudioExternalAgentStatus />)
  await screen.findByText('未启用')
  expect(screen.getByText('回调节点尚未配置')).not.toBeNull()
  expect(screen.getByText('访问权限尚未核验')).not.toBeNull()
  expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['重新读取'])
  expect(read).toHaveBeenCalledOnce()
})

it('reports unsupported execution hosts instead of fabricating readiness', async () => {
  Object.defineProperty(window, 'api', { configurable: true, value: {} })
  render(<StudioExternalAgentStatus />)
  expect((await screen.findByRole('alert')).textContent).toBe('此执行宿主尚未提供外部 Agent 状态。')
  expect(screen.queryByText('未启用')).toBeNull()
})

it('clears the old configuration facts when an explicit refresh fails', async () => {
  const read = vi.fn(async () => readiness)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { studioTools: { externalAgentStatus: read } }
  })
  render(<StudioExternalAgentStatus />)
  await screen.findByText('未启用')
  read.mockRejectedValueOnce(new Error('owner unavailable'))
  fireEvent.click(screen.getByRole('button', { name: '重新读取' }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('owner unavailable'))
  expect(screen.queryByText('未启用')).toBeNull()
})
