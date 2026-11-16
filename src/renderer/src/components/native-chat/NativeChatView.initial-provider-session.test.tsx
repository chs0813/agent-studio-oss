// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { useSyncExternalStore } from 'react'

const mockGateProps = vi.hoisted(() => vi.fn())
const mockStoreState = vi.hoisted(() => ({
  tabsByWorktree: {
    'global-floating-terminal': [
      {
        id: 'tab-history',
        initialProviderSession: {
          key: 'session_id' as const,
          id: 'provider-history-1',
          transcriptPath: '/provider/projects/agent-gateway/provider-history-1.jsonl'
        }
      }
    ]
  }
}))

vi.mock('../../store', () => ({
  useAppStore: (selector: (state: typeof mockStoreState) => unknown) =>
    useSyncExternalStore(
      () => () => {},
      () => selector(mockStoreState)
    )
}))
vi.mock('./use-native-chat-status-entry', () => ({
  useNativeChatStatusEntry: (terminalTabId: string, preferredPaneKey?: string) => ({
    entry: undefined,
    paneKey: preferredPaneKey ?? `${terminalTabId}:leaf-owner`
  })
}))
vi.mock('./NativeChatSessionGate', () => ({
  NativeChatSessionGate: (props: unknown) => {
    mockGateProps(props)
    return null
  }
}))
vi.mock('./NativeChatResolvedView', () => ({ NativeChatResolvedView: () => null }))
vi.mock('./NativeChatStructuredSession', () => ({ NativeChatStructuredSession: () => null }))

import NativeChatView from './NativeChatView'

function renderBridge(ownsTabWideLaunchDraft: boolean): void {
  render(
    <NativeChatView
      terminalTabId="tab-history"
      paneKey={`tab-history:${ownsTabWideLaunchDraft ? 'leaf-owner' : 'leaf-split'}`}
      isVisible
      isFocusedGroup
      targetPtyId={null}
      launchAgent="claude"
      resolvedAgent={null}
      ownsTabWideLaunchDraft={ownsTabWideLaunchDraft}
    />
  )
}

describe('NativeChatView initial provider session', () => {
  beforeEach(() => {
    mockGateProps.mockClear()
  })

  afterEach(() => {
    cleanup()
  })

  it('passes the owner pane history id and transcript path to the session gate without a hook', () => {
    renderBridge(true)

    expect(mockGateProps).toHaveBeenCalledWith(
      expect.objectContaining({
        paneKey: 'tab-history:leaf-owner',
        agentStatusEntry: undefined,
        initialProviderSession: {
          key: 'session_id',
          id: 'provider-history-1',
          transcriptPath: '/provider/projects/agent-gateway/provider-history-1.jsonl'
        },
        explicitTabBinding: true
      })
    )
  })

  it('does not let a non-owner split inherit the tab-wide history binding', () => {
    renderBridge(false)

    expect(mockGateProps).toHaveBeenCalledWith(
      expect.objectContaining({
        paneKey: 'tab-history:leaf-split',
        agentStatusEntry: undefined,
        initialProviderSession: undefined,
        explicitTabBinding: false
      })
    )
  })
})
