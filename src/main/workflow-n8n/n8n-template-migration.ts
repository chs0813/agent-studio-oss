import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  N8nTemplatePreviewSchema,
  N8nTemplateSaveSchema
} from '../../shared/workflow-n8n-template-migration'
import { N8nWorkflowCreateSchema } from '../../shared/workflow-n8n-engine-types'
import type { N8nWorkflowDetail } from '../../shared/workflow-n8n-engine-types'
import type { N8nEngineClient } from './n8n-engine-client'
import { planN8nTemplateWaits, type N8nTemplateScope } from './n8n-template-wait-plan'
import type { N8nPublicationReader } from '../../shared/n8n-publication-status'

function draftOf(workflow: N8nWorkflowDetail) {
  return N8nWorkflowCreateSchema.parse({
    name: workflow.name,
    nodes: workflow.nodes,
    connections: workflow.connections,
    settings: workflow.settings,
    ...(workflow.staticData === undefined ? {} : { staticData: workflow.staticData }),
    ...(workflow.pinData == null ? {} : { pinData: workflow.pinData }),
    ...(workflow.nodeGroups === undefined ? {} : { nodeGroups: workflow.nodeGroups })
  })
}
function sourceHash(workflow: N8nWorkflowDetail) {
  return `sha256:${createHash('sha256')
    .update(JSON.stringify(draftOf(workflow)))
    .digest('hex')}`
}

/** Saves an original n8n draft; publication and consumer cutover remain explicit separate actions. */
export class N8nTemplateMigration {
  constructor(
    private readonly client: Pick<
      N8nEngineClient,
      'getWorkflow' | 'saveWorkflowDraft' | 'publishWorkflowVersion'
    >,
    private readonly scope: N8nTemplateScope,
    private readonly readPublicationStatus?: N8nPublicationReader
  ) {}

  private async read(input: unknown) {
    const request = N8nTemplatePreviewSchema.parse(input)
    if (request.connectionId !== this.scope.connectionId) {
      throw new Error('n8n_template_connection_changed')
    }
    const workflow = await this.client.getWorkflow(request.workflowId)
    if (workflow.id !== request.workflowId || workflow.isArchived) {
      throw new Error('n8n_template_source_unavailable')
    }
    return workflow
  }

  async preview(input: unknown) {
    const workflow = await this.read(input)
    return {
      connectionId: this.scope.connectionId,
      workflowId: workflow.id,
      name: workflow.name,
      active: workflow.active,
      sourceVersionId: z.string().uuid().parse(workflow.versionId),
      sourceHash: sourceHash(workflow),
      activeVersionId: workflow.activeVersionId ?? null,
      ...(this.readPublicationStatus
        ? { publication: await this.readPublicationStatus(workflow.id) }
        : {}),
      ...planN8nTemplateWaits(workflow, this.scope)
    }
  }

  private async checkedDraft(input: unknown) {
    const request = N8nTemplateSaveSchema.parse(input)
    const original = await this.read({
      connectionId: request.connectionId,
      workflowId: request.workflowId
    })
    if (
      original.versionId !== request.sourceVersionId ||
      sourceHash(original) !== request.sourceHash
    ) {
      throw new Error('n8n_template_source_changed')
    }
    return { original, plan: planN8nTemplateWaits(original, this.scope), request }
  }

  // activeVersionId is the requested version. n8n applies publication asynchronously;
  // it does not attest live trigger readiness, and unknown requests must not be retried.
  async publishDraft(input: unknown) {
    const { original, plan, request } = await this.checkedDraft(input)
    if (plan.waits.length || plan.enableProgress) {
      throw new Error('n8n_template_migration_draft_required')
    }
    if (original.active && original.activeVersionId === request.sourceVersionId) {
      return { workflow: original }
    }
    return {
      workflow: await this.client.publishWorkflowVersion(original.id, request.sourceVersionId)
    }
  }

  async saveDraft(input: unknown) {
    const { original, plan } = await this.checkedDraft(input)
    if (!plan.waits.length && !plan.enableProgress) {
      return { workflow: original }
    }
    const names = new Set(plan.waits.map((wait) => wait.node))
    const draft = draftOf(original)
    const workflow = await this.client.saveWorkflowDraft(original.id, {
      ...draft,
      settings: { ...draft.settings, saveExecutionProgress: true },
      nodes: draft.nodes.map((node) =>
        names.has(node.name)
          ? { ...node, parameters: { ...node.parameters, amount: 65, unit: 'seconds' } }
          : node
      )
    })
    if (
      workflow.id !== original.id ||
      !workflow.versionId ||
      workflow.active !== original.active ||
      (workflow.activeVersionId ?? null) !== (original.activeVersionId ?? null)
    ) {
      // The original API may have saved already. Never retry an uncertain mutation automatically.
      throw new Error('n8n_template_saved_state_unverified')
    }
    return { workflow }
  }
}
