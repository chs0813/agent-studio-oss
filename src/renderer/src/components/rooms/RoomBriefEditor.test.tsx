// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { RoomBrief } from '../../../../shared/room-v2-brief'
import { RoomBriefEditor } from './RoomBriefEditor'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)
const brief: RoomBrief = {
  id: 'version-1',
  roomId: 'room',
  summary: 'Confirmed decision',
  origin: 'human',
  coveredThroughSequence: 1,
  parentId: null,
  author: { kind: 'operator', id: 'owner' },
  model: null,
  inputTokens: null,
  outputTokens: null,
  createdAt: '2026-11-08T06:00:00Z'
}

it('keeps the original parent version while a background refresh arrives', () => {
  const onChange = vi.fn()
  const view = render(<RoomBriefEditor brief={brief} disabled={false} onChange={onChange} />)
  fireEvent.change(screen.getByLabelText('群简报'), { target: { value: 'My edit' } })
  view.rerender(
    <RoomBriefEditor
      brief={{ ...brief, id: 'version-2', summary: 'Another edit' }}
      disabled={false}
      onChange={onChange}
    />
  )
  fireEvent.change(screen.getByLabelText('群简报'), { target: { value: 'My final edit' } })
  expect(onChange).toHaveBeenLastCalledWith({ summary: 'My final edit', parentId: 'version-1' })
})
