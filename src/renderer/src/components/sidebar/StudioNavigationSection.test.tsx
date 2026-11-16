// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { StudioNavigationSection } from './StudioNavigationSection'

afterEach(cleanup)

it('follows route activation by default and preserves an explicit manual collapse', () => {
  const { rerender } = render(
    <StudioNavigationSection label="Work" active={false}>
      <button>Orders</button>
    </StudioNavigationSection>
  )
  expect(screen.queryByRole('button', { name: 'Orders' })).toBeNull()
  rerender(
    <StudioNavigationSection label="Work" active>
      <button>Orders</button>
    </StudioNavigationSection>
  )
  expect(screen.getByRole('button', { name: 'Orders' })).not.toBeNull()
  const group = screen.getByRole('button', { name: 'Work' })
  fireEvent.click(group)
  rerender(
    <StudioNavigationSection label="Work" active>
      <button>Orders</button>
    </StudioNavigationSection>
  )
  expect(screen.queryByRole('button', { name: 'Orders' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Work' })).toBe(group)
})
