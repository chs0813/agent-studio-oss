/** Explicit real three-role review probe: coordinator -> executor -> reviewer, promoted by main. */
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { reviewCanaryReadiness } from './native-workflow-review-canary-support'
import { runReviewCanary } from './native-workflow-review-canary-run'
import { readReviewCanaryRoster } from './native-workflow-review-canary-roster'

const { values } = parseArgs({
  options: {
    execute: { type: 'boolean', default: false },
    directory: { type: 'string' },
    'coordinator-model': { type: 'string' },
    'reviewer-model': { type: 'string', default: 'agent-gateway-auto' },
    'business-task': { type: 'boolean', default: false },
    'inject-requirement': { type: 'string' },
    'workspace-write': { type: 'boolean', default: false },
    'agent-profile': { type: 'string' },
    'coordinator-agent-id': { type: 'string' },
    'executor-agent-id': { type: 'string' },
    'reviewer-agent-id': { type: 'string' }
  }
})

const readiness = reviewCanaryReadiness()
if (!values.execute) {
  console.log(
    JSON.stringify({ status: readiness.ready ? 'ready' : 'blocked', ...readiness }, null, 2)
  )
} else if (!values.directory) {
  throw new Error('Require --execute --directory <isolated-canary-directory>')
} else if (!readiness.ready) {
  console.error(JSON.stringify({ status: 'blocked', ...readiness }, null, 2))
  process.exitCode = 1
} else {
  const profile = values['agent-profile']
  const coordinatorId = values['coordinator-agent-id']
  const executorId = values['executor-agent-id']
  const reviewerId = values['reviewer-agent-id']
  if (!profile || !coordinatorId || !executorId || !reviewerId) {
    throw new Error('Require an existing test Agent profile and three role identities')
  }
  const existingAgents = readReviewCanaryRoster(profile, {
    coordinatorId,
    executorId,
    reviewerId,
    workspaceWrite: values['workspace-write'] === true
  })
  await runReviewCanary(
    resolve(values.directory),
    {
      coordinatorModel: values['coordinator-model'] ?? null,
      reviewerModel: values['reviewer-model'] ?? 'agent-gateway-auto'
    },
    {
      businessTask: values['business-task'] === true,
      workspaceWrite: values['workspace-write'] === true,
      existingAgents,
      coordinatorId,
      executorId,
      reviewerId,
      ...(values['inject-requirement'] ? { injectedRequirement: values['inject-requirement'] } : {})
    }
  )
}
