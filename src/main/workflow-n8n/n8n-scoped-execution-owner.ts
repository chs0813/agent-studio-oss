import {
  N8nExecutionScopeSchema,
  N8nScopedDecisionSchema,
  type N8nExecutionScope
} from '../../shared/workflow-n8n-execution-scope'
import type { N8nExecutionControlOwner } from './n8n-execution-controls'

/** Address guard only. The existing n8n/native owners retain every execution fact. */
export class N8nScopedExecutionOwner {
  constructor(
    private readonly controls: Pick<
      N8nExecutionControlOwner,
      'read' | 'outputs' | 'decide' | 'cancel' | 'retry'
    >,
    private readonly connectionId: string
  ) {}

  read(input: unknown) {
    const request = this.request(input)
    return this.controls.read(request.executionId)
  }

  outputs(input: unknown) {
    const request = this.request(input)
    return this.controls.outputs(request.executionId)
  }

  decide(input: unknown) {
    const request = N8nScopedDecisionSchema.parse(input)
    this.assertConnection(request)
    return this.controls.decide(
      request.executionId,
      request.decision,
      request.approvalRef,
      request.notes
    )
  }

  cancel(input: unknown) {
    const request = this.request(input)
    return this.controls.cancel(request.executionId)
  }

  retry(input: unknown) {
    const request = this.request(input)
    return this.controls.retry(request.executionId, false)
  }

  private request(input: unknown) {
    const request = N8nExecutionScopeSchema.parse(input)
    this.assertConnection(request)
    return request
  }

  private assertConnection(request: N8nExecutionScope) {
    if (request.connectionId !== this.connectionId) {
      throw new Error('n8n_execution_connection_changed')
    }
  }
}
