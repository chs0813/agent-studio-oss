// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NativeChatQueuedMessages } from './NativeChatQueuedMessages'

afterEach(() => cleanup())

describe('NativeChatQueuedMessages', () => {
  it('steers or deletes a waiting message from above the composer', async () => {
    const onAction = vi.fn().mockResolvedValue(undefined)
    render(
      <NativeChatQueuedMessages
        entries={[
          {
            id: 'queue:a',
            text: 'check the other systems too',
            imageCount: 0,
            delivery: { state: 'waiting', actions: ['steer', 'edit', 'delete'], itemId: 'a' }
          }
        ]}
        onAction={onAction}
      />
    )
    expect(screen.getByText('check the other systems too')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Stop & send/ }))
    await waitFor(() => expect(onAction).toHaveBeenCalledWith('queue:a', 'steer'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(onAction).toHaveBeenCalledWith('queue:a', 'delete'))
  })

  it('draws nothing when no message is waiting', () => {
    const { container } = render(<NativeChatQueuedMessages entries={[]} onAction={vi.fn()} />)
    expect(container.firstChild).toBeNull()
  })
})
