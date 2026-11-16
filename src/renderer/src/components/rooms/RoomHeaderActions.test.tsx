// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RoomHeaderActions } from './RoomHeaderActions'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)

function setup(overrides: { mutating?: boolean; archived?: boolean } = {}) {
  const props = {
    refreshing: false,
    mutating: false,
    archived: false,
    onRefresh: vi.fn(),
    onEdit: vi.fn(),
    onMembers: vi.fn(),
    onDuplicate: vi.fn(),
    onArchive: vi.fn(),
    ...overrides
  }
  render(<RoomHeaderActions {...props} />)
  return props
}

async function openMenu() {
  const trigger = screen.getByRole('button', { name: '更多 Room 操作' })
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  await screen.findByRole('menu')
  return trigger
}

describe('Room header action hierarchy', () => {
  it('keeps refresh visible and every change to the Room in the menu', async () => {
    const props = setup()
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '刷新 Room' }))
    expect(props.onRefresh).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: '编辑 Room' })).not.toBeInTheDocument()
    const trigger = await openMenu()
    expect(screen.getByRole('menuitem', { name: '编辑 Room' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: '成员管理' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: '复制 Room' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(props.onArchive).not.toHaveBeenCalled()
    expect(props.onDuplicate).not.toHaveBeenCalled()
  })

  it('dispatches only the selected secondary action', async () => {
    const props = setup()
    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '复制 Room' }))
    expect(props.onDuplicate).toHaveBeenCalledOnce()
    expect(props.onArchive).not.toHaveBeenCalled()
  })

  it('blocks secondary mutations while a mutation is pending', async () => {
    const props = setup({ mutating: true })
    await openMenu()
    for (const item of screen.getAllByRole('menuitem')) {
      expect(item).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(item)
    }
    expect(props.onArchive).not.toHaveBeenCalled()
    expect(props.onDuplicate).not.toHaveBeenCalled()
  })

  it('offers restore instead of archive for an archived room', async () => {
    const props = setup({ archived: true })
    await openMenu()
    expect(screen.queryByRole('menuitem', { name: '归档 Room' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: '恢复' }))
    expect(props.onArchive).toHaveBeenCalledOnce()
  })
})
