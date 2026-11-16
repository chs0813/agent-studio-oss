// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BusinessDetails,
  BusinessDetailsProvider,
  BusinessDetailsTarget
} from './business-details-slot'

afterEach(cleanup)

describe('business details slot', () => {
  it('renders one detail surface in the right target and retains domain callbacks', () => {
    const action = vi.fn()
    const view = render(
      <BusinessDetailsProvider>
        <main data-center>
          <BusinessDetails>
            <button onClick={action}>Room A</button>
          </BusinessDetails>
        </main>
        <aside>
          <BusinessDetailsTarget />
        </aside>
      </BusinessDetailsProvider>
    )
    expect(view.container.querySelector('[data-center]')?.textContent).toBe('')
    expect(view.container.querySelector('[data-business-details-target]')?.textContent).toBe(
      'Room A'
    )
    expect(screen.getAllByText('Room A')).toHaveLength(1)
    fireEvent.click(screen.getByText('Room A'))
    expect(action).toHaveBeenCalledOnce()
  })
  it('replaces the selected object and removes content when its source unmounts', () => {
    function Shell({ name }: { name: string | null }) {
      return (
        <BusinessDetailsProvider>
          {name ? (
            <BusinessDetails>
              <span>{name}</span>
            </BusinessDetails>
          ) : null}
          <BusinessDetailsTarget />
        </BusinessDetailsProvider>
      )
    }
    const view = render(<Shell name="Room A" />)
    view.rerender(<Shell name="Room B" />)
    expect(screen.queryByText('Room A')).toBeNull()
    expect(screen.getByText('Room B')).toBeTruthy()
    view.rerender(<Shell name={null} />)
    expect(screen.queryByText('Room B')).toBeNull()
  })
  it('keeps standalone page details reachable without the desktop shell', () => {
    render(
      <BusinessDetails>
        <span>Standalone facts</span>
      </BusinessDetails>
    )
    expect(screen.getByText('Standalone facts')).toBeTruthy()
  })
  it('restores the current details when the right target reopens', () => {
    function Shell({ open, name }: { open: boolean; name: string }) {
      return (
        <BusinessDetailsProvider>
          <BusinessDetails>
            <span>{name}</span>
          </BusinessDetails>
          {open ? <BusinessDetailsTarget /> : null}
        </BusinessDetailsProvider>
      )
    }
    const view = render(<Shell open name="Room A" />)
    view.rerender(<Shell open={false} name="Room B" />)
    expect(screen.queryByText('Room A')).toBeNull()
    expect(screen.queryByText('Room B')).toBeNull()
    view.rerender(<Shell open name="Room B" />)
    expect(screen.getAllByText('Room B')).toHaveLength(1)
  })
})
