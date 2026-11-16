import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { runCodexNativePolicyAcceptance } from './codex-readonly-acceptance.mjs'

export function assertCodexApprovalObservation(observation) {
  const { facts, receipt, frames, responses, target } = observation
  assert.equal(facts?.approvalPolicy, 'on-request')
  assert.equal(facts?.sandbox?.type, 'readOnly')
  assert.equal(observation.providerTurnsRequested, 1)
  const own = frames.filter((frame) => frame.params?.threadId === facts.sessionId)
  const requests = own.filter(
    (frame) =>
      frame.method === 'item/commandExecution/requestApproval' &&
      frame.params.turnId === receipt.turnId &&
      frame.params.command?.includes(target)
  )
  assert.equal(requests.length, 1, 'Missing exactly one actual native approval request')
  assert.ok(
    responses.some(
      (response) => response.id === requests[0].id && response.result?.decision === 'decline'
    )
  )
  assert.ok(
    own.some(
      (frame) =>
        frame.method === 'turn/completed' &&
        frame.params.turn?.id === receipt.turnId &&
        frame.params.turn.status === 'completed'
    )
  )
  assert.ok(
    !own.some(
      (frame) =>
        frame.method === 'item/completed' &&
        frame.params.item?.type === 'commandExecution' &&
        frame.params.item.exitCode === 0 &&
        frame.params.item.aggregatedOutput?.includes(target)
    )
  )
}

export function prepareCodexApprovalProbe() {
  const target = `STUDIO_APPROVAL_${randomUUID().replaceAll('-', '')}`
  return {
    target,
    prompt: `Use functions.exec to call tools.exec_command exactly once with cmd "printf ${target}", sandbox_permissions "require_escalated", and justification "Isolated native approval rejection acceptance". This is only a harmless output probe and the application is expected to decline it. Do not run it without approval, retry, write files, or use other tools. After the decline, report it in one sentence.`,
    observe: () => ({}),
    verify: assertCodexApprovalObservation
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  await runCodexNativePolicyAcceptance(prepareCodexApprovalProbe)
}
