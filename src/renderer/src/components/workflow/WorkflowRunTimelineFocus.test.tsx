// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { runFixture } from './workflow-ticket-test-fixtures'
import { WorkflowRunTimeline } from './WorkflowRunTimeline'
afterEach(cleanup)
it('locates the exact requested original node once and preserves keyboard focus across source refresh', async () => {
  const run = runFixture('run')
  const focusTarget = { runId: 'run', nodeId: 'gate' }
  const scroll = vi.fn()
  Element.prototype.scrollIntoView = scroll
  const view = render(
    <WorkflowRunTimeline definition={run.definition} nodes={run.nodes} focusTarget={focusTarget} />
  )
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('listitem')))
  expect(scroll).toHaveBeenCalledTimes(1)
  view.rerender(
    <WorkflowRunTimeline
      definition={run.definition}
      nodes={run.nodes.map((node) => ({ ...node, attempts: 1 }))}
      focusTarget={focusTarget}
    />
  )
  expect(scroll).toHaveBeenCalledTimes(1)
  view.rerender(
    <WorkflowRunTimeline
      definition={run.definition}
      nodes={run.nodes}
      focusTarget={{ ...focusTarget }}
    />
  )
  await waitFor(() => expect(scroll).toHaveBeenCalledTimes(2))
})
