import { isDeepStrictEqual } from 'node:util'
import type { N8nReviewLaunch } from './n8n-review-launch-types'

/** Only native creation may replace a source binding, before any graph is published. */
export function reviewSessionTargetsUnchanged(previous: N8nReviewLaunch, next: N8nReviewLaunch) {
  return (
    previous.targets.length === next.targets.length &&
    previous.targets.every((old, i) => {
      const incoming = next.targets[i]
      if (!incoming) {
        return false
      }
      const creation = old.sessionCreation
      const current = incoming.sessionCreation
      if (!creation || !current) {
        return isDeepStrictEqual(old, incoming)
      }
      if (
        old.nodeId !== incoming.nodeId ||
        old.role !== incoming.role ||
        !isDeepStrictEqual(old.authority, incoming.authority) ||
        !isDeepStrictEqual(creation.executionWorkspace, current.executionWorkspace) ||
        creation.creationId !== current.creationId ||
        !isDeepStrictEqual(creation.sourceBinding, current.sourceBinding)
      ) {
        return false
      }
      if (
        !isDeepStrictEqual(creation.controls, current.controls) &&
        !(
          creation.controls === undefined &&
          creation.state === 'pending' &&
          current.state === 'creating'
        )
      ) {
        return false
      }
      const phases = ['pending', 'creating', 'bound', 'ready']
      const delta = phases.indexOf(current.state) - phases.indexOf(creation.state)
      if (
        delta < 0 ||
        delta > 1 ||
        ((previous.engineWorkflow || next.engineWorkflow) && delta !== 0)
      ) {
        return false
      }
      if (creation.state === 'creating' && current.state === 'bound') {
        return true
      }
      // Older unpublished children omitted the recorded creation lineage.
      const restoreLineage =
        creation.state === 'bound' &&
        !previous.engineCreationRequestedAt &&
        !next.engineCreationRequestedAt &&
        old.binding.sourceSessionId === undefined &&
        incoming.binding.sourceSessionId ===
          (creation.sourceBinding.sessionId || creation.sourceBinding.sourceSessionId)
      return isDeepStrictEqual(
        restoreLineage
          ? { ...old.binding, sourceSessionId: incoming.binding.sourceSessionId }
          : old.binding,
        incoming.binding
      )
    })
  )
}

export function reviewSessionSourceTargets(launch: N8nReviewLaunch) {
  return launch.targets.map(({ sessionCreation, ...target }) => ({
    ...target,
    ...(sessionCreation
      ? {
          binding: sessionCreation.sourceBinding,
          sessionCreation: {
            creationId: sessionCreation.creationId,
            ...(sessionCreation.executionWorkspace
              ? { executionWorkspace: sessionCreation.executionWorkspace }
              : {}),
            sourceBinding: sessionCreation.sourceBinding
          }
        }
      : {})
  }))
}
