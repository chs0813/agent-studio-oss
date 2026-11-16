// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ResizableCollectionPane } from './ResizableCollectionPane'

afterEach(cleanup)

it('resizes a collection using the shared sidebar drag behavior and keyboard bounds', () => {
  const { getByRole } = render(
    <ResizableCollectionPane defaultWidth={240}>Agents</ResizableCollectionPane>
  )
  const handle = getByRole('separator')
  const pane = handle.closest('aside')
  fireEvent.mouseDown(handle, { clientX: 240, button: 0 })
  fireEvent.mouseMove(window, { clientX: 320 })
  fireEvent.mouseUp(window)
  expect(pane?.style.width).toBe('320px')
  fireEvent.keyDown(handle, { key: 'ArrowRight' })
  expect(pane?.style.width).toBe('330px')
})

it('lets the narrow overlay own its width and resize controls', () => {
  const { queryByRole, container } = render(
    <ResizableCollectionPane embedded defaultWidth={240}>
      Agents
    </ResizableCollectionPane>
  )
  expect(queryByRole('separator')).toBeNull()
  expect(container.querySelector('aside')?.style.width).toBe('')
})
