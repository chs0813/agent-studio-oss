import { expect, it } from 'vitest'
import { AcpRequestError } from '../native-session/acp-json-rpc-connection'
import { nativeChatQueueErrorCode } from '../native-chat/native-chat-message-queue-identity'
import { ticketMemberFailureText } from './n8n-ticket-member-failure-text'
import { ticketMemberTaskFixture as fixture } from './n8n-ticket-member-task.fixture'

it('gives provider throttling its own queue code instead of the generic dispatch failure', () => {
  expect(
    nativeChatQueueErrorCode(new AcpRequestError('HTTP 429 RESOURCE_EXHAUSTED after 3 retries'))
  ).toBe('provider_rate_limited')
  expect(nativeChatQueueErrorCode(new AcpRequestError('Rate limit reached for model'))).toBe(
    'provider_rate_limited'
  )
  expect(nativeChatQueueErrorCode(new Error('socket hang up'))).toBe(
    'native_chat_queue_dispatch_failed'
  )
})

it('names provider capacity separately from a generic 500 and from 429', () => {
  expect(
    nativeChatQueueErrorCode(
      new AcpRequestError(
        'API error (status 500 Internal Server Error): The model is currently at capacity due to high demand. Please try again later.'
      )
    )
  ).toBe('provider_capacity_exhausted')
  expect(
    nativeChatQueueErrorCode(
      new AcpRequestError('API error (status 500 Internal Server Error): unexpected internal error')
    )
  ).toBe('native_chat_queue_dispatch_failed')
  expect(
    nativeChatQueueErrorCode(new AcpRequestError('HTTP 429 RESOURCE_EXHAUSTED after 3 retries'))
  ).toBe('provider_rate_limited')
})

it('names the cause and the next step for the lead', () => {
  expect(ticketMemberFailureText('provider_rate_limited')).toContain('不是网络超时')
  expect(ticketMemberFailureText('provider_capacity_exhausted')).toContain('容量不足')
  expect(ticketMemberFailureText('some_new_code')).toContain('原因：some_new_code')
  expect(ticketMemberFailureText(undefined)).toContain('原因未记录')
})

it('records why an engine failure stopped the task and tells the lead', async () => {
  const f = fixture()
  const task = await f.tasks.createFromTicket(f.taskInput, f.host)
  const intent = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 0)!
  f.state.status = 'error'
  await f.authority.refresh(intent.workflowRunId!)
  await f.tasks.reconcileFeedback()
  const state = f.tasks.get({ contractId: task.contractId }).ticketState
  expect(state).toMatchObject({ phase: 'failed', failureReason: 'native_task_not_started' })
  expect(f.deliver.mock.calls.at(-1)?.[0].body).toContain('原因：native_task_not_started')
})
