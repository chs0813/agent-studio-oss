// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { BusinessToolContextGate } from './BusinessToolContextGate'

let saved: ReturnType<typeof useAppStore.getState>
beforeEach(() => {
  saved = useAppStore.getState()
})
afterEach(() => {
  cleanup()
  useAppStore.setState(saved, true)
})

describe('business tool context gate', () => {
  it.each(['agent-chats', 'rooms'] as const)('does not mount stale tools in %s', (view) => {
    const mount = vi.fn()
    function NativeTool() {
      mount()
      return <div>native</div>
    }
    useAppStore.setState({
      activeProjectExtension: view,
      activeView: 'terminal',
      agentChatTabId: null,
      activeWorktreeId: 'previous-project'
    })
    render(
      <BusinessToolContextGate>
        <NativeTool />
      </BusinessToolContextGate>
    )
    expect(mount).not.toHaveBeenCalled()
    expect(document.querySelector('[data-right-tool-context="unbound"]')).not.toBeNull()
  })
  it('does not mount old project tools for Workflow', () => {
    useAppStore.setState({ activeView: 'workflow', activeProjectExtension: null })
    const result = render(
      <BusinessToolContextGate>
        <div data-native-tools />
      </BusinessToolContextGate>
    )
    expect(result.container.querySelector('[data-native-tools]')).toBeNull()
  })
  it('preserves native project mode', () => {
    useAppStore.setState({ activeView: 'terminal', activeProjectExtension: null })
    const result = render(
      <BusinessToolContextGate>
        <div data-native-tools />
      </BusinessToolContextGate>
    )
    expect(result.container.querySelector('[data-native-tools]')).not.toBeNull()
  })
})
