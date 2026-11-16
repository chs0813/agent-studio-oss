// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RoomV2 } from '../../../../shared/room-v2-types'
import { RoomSettingsDialog } from './RoomSettingsDialog'

afterEach(cleanup)
beforeEach(() => {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { listGrants: vi.fn().mockResolvedValue([]) } }
  })
})

it('preserves edits through a same-Room background refresh and resets on reopening', () => {
  const room = { id: 'a', title: 'Original', goal: '', defaultPolicy: 'mention_only' } as RoomV2
  const props = {
    open: true,
    room,
    members: [],
    agents: [],
    busy: false,
    error: null,
    onOpenChange: vi.fn(),
    onSave: vi.fn()
  }
  const { rerender } = render(<RoomSettingsDialog {...props} />)
  fireEvent.change(screen.getByLabelText('Room name'), { target: { value: 'Unsaved edit' } })
  rerender(<RoomSettingsDialog {...props} room={{ ...room }} />)
  expect(screen.getByLabelText('Room name')).toHaveValue('Unsaved edit')
  rerender(<RoomSettingsDialog {...props} open={false} />)
  rerender(<RoomSettingsDialog {...props} room={{ ...room, title: 'Current' }} />)
  expect(screen.getByLabelText('Room name')).toHaveValue('Current')
})
