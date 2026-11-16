import { describe, expect, it } from 'vitest'

import { NativeWorkflowExecutionAuthority } from './native-workflow-execution-authority'

describe('native workflow authority', () => {
  it('keeps Studio launch and historical controls on the same original owner', () => {
    const methods = Object.getOwnPropertyNames(NativeWorkflowExecutionAuthority.prototype)
    for (const method of ['run', 'startPrepared', 'start']) {
      expect(methods).toContain(method)
    }
    for (const method of ['get', 'list', 'cancel', 'resolveApproval', 'reconcileInterruptedRuns']) {
      expect(methods).toContain(method)
    }
  })
})
