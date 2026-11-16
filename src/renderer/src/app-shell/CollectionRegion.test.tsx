// @vitest-environment happy-dom

import { createRef } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CollectionRegion } from './CollectionRegion'

afterEach(cleanup)

function renderRegion(
  overrides: Partial<Parameters<typeof CollectionRegion>[0]> = {}
): ReturnType<typeof render> {
  return render(
    <CollectionRegion
      active
      collectionRef={createRef()}
      mode="inline"
      overlayOpen={false}
      onOverlayOpenChange={vi.fn()}
      overlayLabel="Conversations"
      closeLabel="Close conversations"
      {...overrides}
    >
      <div data-testid="collection" />
    </CollectionRegion>
  )
}

describe('CollectionRegion', () => {
  it('mounts nothing until a collection is selected', () => {
    renderRegion({ active: false })

    expect(screen.queryByTestId('collection')).toBeNull()
  })

  it('keeps the inline collection visible without overlay controls', () => {
    const { container } = renderRegion()

    expect(screen.getByTestId('collection')).not.toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(
      container.querySelector('[data-collection-mode]')?.getAttribute('data-collection-open')
    ).toBe('true')
  })

  it('offers a clear reopen action while the overlay is closed', () => {
    const onOverlayOpenChange = vi.fn()
    renderRegion({ mode: 'overlay', onOverlayOpenChange })

    fireEvent.click(screen.getByRole('button', { name: 'Conversations' }))

    expect(onOverlayOpenChange).toHaveBeenCalledWith(true)
    expect(screen.getByTestId('collection').parentElement?.classList.contains('hidden')).toBe(true)
  })

  it('closes the open overlay by button or Escape without unmounting the collection', () => {
    const onOverlayOpenChange = vi.fn()
    renderRegion({ mode: 'overlay', overlayOpen: true, onOverlayOpenChange })

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onOverlayOpenChange).toHaveBeenCalledWith(false)
    fireEvent.click(screen.getByRole('button', { name: 'Close conversations' }))
    expect(onOverlayOpenChange).toHaveBeenLastCalledWith(false)
    expect(screen.getByTestId('collection')).not.toBeNull()
  })

  // Why: the column shows the sub-menus of whatever the global navigation has
  // selected, so the control copy has to name the collection it restores rather
  // than the one this component was first written for. The caller owns the copy;
  // this asserts the region does not substitute its own.
  it('uses the caller-supplied copy for both overlay controls', () => {
    renderRegion({
      mode: 'overlay',
      overlayLabel: 'Rooms',
      closeLabel: 'Close Rooms'
    })

    expect(screen.getByRole('button', { name: 'Rooms' })).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Conversations' })).toBeNull()
  })
})
