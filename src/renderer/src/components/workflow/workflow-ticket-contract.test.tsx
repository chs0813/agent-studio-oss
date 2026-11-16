// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseWorkflowTicketInput } from './workflow-ticket-input'
import { isWorkflowTicketRun } from '../../../../shared/agent-studio/studio-workflow-ticket-binding'
import { useWorkflowTicketBinding } from './use-workflow-ticket-binding'
import { bindTicket, runFixture } from './workflow-ticket-test-fixtures'

afterEach(cleanup)
describe('original workflow input and approval binding', () => {
  it('uses the original schema required/type contract for typed ticket input', () => {
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        count: { type: 'number' },
        enabled: { type: 'boolean' },
        data: { type: 'object' },
        items: { type: 'array' }
      },
      required: ['name']
    }
    expect(
      parseWorkflowTicketInput(schema, {
        name: 'Report',
        count: '3',
        enabled: 'false',
        data: '{"a":1}',
        items: '[1]'
      })
    ).toEqual({ name: 'Report', count: 3, enabled: false, data: { a: 1 }, items: [1] })
    expect(() => parseWorkflowTicketInput(schema, {})).toThrow()
    expect(() => parseWorkflowTicketInput(schema, { name: 'R', count: 'NaN' })).toThrow()
    expect(() => parseWorkflowTicketInput(schema, { name: 'R', data: 'bad-json' })).toThrow()
  })
  it('checks all original ticket-run source fields instead of matching a title or session', () => {
    const run = runFixture('run')
    const ticket = bindTicket(run)
    expect(isWorkflowTicketRun(ticket, run)).toBe(true)
    for (const patch of [
      { workflowRunId: 'other' },
      { workflowId: 'other' },
      { correlationId: 'other' },
      { definitionVersion: 5 },
      { executionPlanHash: 'different' }
    ]) {
      expect(
        isWorkflowTicketRun(
          {
            ...ticket,
            execution: {
              ...ticket.execution,
              mode: 'workflow',
              workflowId: 'method',
              definitionVersion: 4,
              ...patch
            }
          },
          run
        )
      ).toBe(false)
    }
    expect(isWorkflowTicketRun({ ...ticket, ticketId: 'other' }, run)).toBe(false)
  })
  it('fails closed on errors or changed source; missing original ticket retains legacy controls', async () => {
    const run = runFixture('run')
    const get = vi.fn(async () => bindTicket(run))
    let changed = () => {}
    const stop = vi.fn()
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        workflow: {
          getTicketV2: get,
          onTicketChangedV2: (listener: () => void) => {
            changed = listener
            return stop
          }
        }
      }
    })
    const hook = renderHook(({ source }) => useWorkflowTicketBinding(source), {
      initialProps: { source: run }
    })
    await waitFor(() => expect(hook.result.current.kind).toBe('ticket'))
    get.mockRejectedValueOnce(new Error('owner_unavailable'))
    act(() => changed())
    expect(hook.result.current.kind).toBe('unverified')
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
    const next = { ...run, definitionVersion: 5 }
    hook.rerender({ source: next })
    expect(hook.result.current.kind).toBe('unverified')
    await waitFor(() => expect(get).toHaveBeenCalledTimes(3))
    hook.unmount()
    expect(stop).toHaveBeenCalled()
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { workflow: { getTicketV2: async () => null } }
    })
    const legacy = renderHook(() => useWorkflowTicketBinding(run))
    await waitFor(() => expect(legacy.result.current.kind).toBe('legacy'))
  })
})

it('does not certify two absent plan hashes as a complete original binding', () => {
  const run = { ...runFixture('run'), executionPlanHash: undefined }
  const ticket = {
    ...bindTicket(run),
    execution: {
      mode: 'workflow' as const,
      workflowId: 'method',
      definitionVersion: 4,
      workflowRunId: 'run',
      correlationId: 'ticket'
    }
  }
  expect(isWorkflowTicketRun(ticket, run)).toBe(false)
})
