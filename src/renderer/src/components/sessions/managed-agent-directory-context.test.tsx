// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import {
  ManagedAgentDirectoryProvider,
  useManagedAgentDirectory
} from './managed-agent-directory-context'

const list = vi.fn()
const getDirectory = vi.fn()

function installApi(): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { managedAgents: { list, getDirectory } }
  })
}

function Probe(): React.JSX.Element {
  const directory = useManagedAgentDirectory()
  return <span data-probe>{directory ? 'hosted' : 'absent'}</span>
}

describe('ManagedAgentDirectoryProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    list.mockResolvedValue([])
    // The real `managedAgents:directory` handler always spreads `projects` in
    // (`managed-agent-directory-persistence.ts`), and the projection reads it unguarded.
    getDirectory.mockResolvedValue({
      ...emptyDirectoryGovernance(),
      projects: []
    } satisfies ManagedAgentDirectorySnapshot)
    installApi()
  })
  afterEach(() => cleanup())

  it('leaves the tree it wraps exactly where it was when the area is not selected', () => {
    const { rerender } = render(
      <ManagedAgentDirectoryProvider enabled={false}>
        <div data-child />
      </ManagedAgentDirectoryProvider>
    )
    const child = document.querySelector('[data-child]')

    rerender(
      <ManagedAgentDirectoryProvider enabled>
        <div data-child />
      </ManagedAgentDirectoryProvider>
    )

    // Why identity rather than presence: this provider wraps the whole centre column, terminal
    // workbench included. A condition around the provider instead of a flag inside it would remount
    // that terminal every time the reader opened or closed the directory area.
    expect(document.querySelector('[data-child]')).toBe(child)
  })

  it('offers no directory to its columns while the area is off screen', () => {
    render(
      <ManagedAgentDirectoryProvider enabled={false}>
        <Probe />
      </ManagedAgentDirectoryProvider>
    )
    expect(screen.getByText('absent')).toBeInTheDocument()
  })

  it('does not read the directory or the Agent registry until the area is on screen', async () => {
    const { rerender } = render(
      <ManagedAgentDirectoryProvider enabled={false}>
        <Probe />
      </ManagedAgentDirectoryProvider>
    )
    expect(getDirectory).not.toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()

    rerender(
      <ManagedAgentDirectoryProvider enabled>
        <Probe />
      </ManagedAgentDirectoryProvider>
    )

    // Why this is the assertion that matters: the provider sits above both columns, so it outlives
    // the directory surface. Reading on mount would fetch the governance snapshot and the whole
    // managed-Agent registry on app start, for a surface nobody has opened.
    await waitFor(() => expect(screen.getByText('hosted')).toBeInTheDocument())
    await waitFor(() => expect(getDirectory).toHaveBeenCalled())
    await waitFor(() => expect(list).toHaveBeenCalled())
  })
})
