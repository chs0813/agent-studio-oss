import {
  WorkflowV2DefinitionRequestSchema,
  type WorkflowDefinitionV2Record,
  type WorkflowDefinitionV2Summary
} from '../../shared/agent-studio/workflow-v2-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { randomUUID } from 'node:crypto'
import {
  StudioWorkflowDraftWriteSchema,
  StudioWorkflowPublishSchema,
  StudioWorkflowTemplateCopySchema
} from '../../shared/agent-studio/studio-workflow-authoring'
import { WorkflowV2Compiler } from './workflow-v2-compiler'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import {
  StudioWorkshopOriginSchema,
  type StudioWorkshopOrigin
} from '../../shared/studio-workshop-template'

type WorkflowV2DefinitionRepository = Pick<
  CollaborationKernelRepository,
  'getWorkflowDefinition' | 'listWorkflowDefinitions' | 'saveWorkflowDraft' | 'publishWorkflowDraft'
>

export type WorkflowV2DefinitionServiceDeps = Readonly<{
  repository: WorkflowV2DefinitionRepository
}>

/** Studio authoring reuses the original definition store and compiler; reads retain old versions. */
export class WorkflowV2DefinitionService {
  constructor(private readonly deps: WorkflowV2DefinitionServiceDeps) {}

  saveDraft(input: unknown): WorkflowDefinitionV2Record {
    return this.saveDraftWithOrigin(input)
  }

  /** Internal authoring entry; public draft IPC cannot supply workshop provenance. */
  saveWorkshopTemplateDraft(
    input: unknown,
    origin: StudioWorkshopOrigin
  ): WorkflowDefinitionV2Record {
    return this.saveDraftWithOrigin(input, StudioWorkshopOriginSchema.parse(origin))
  }

  private saveDraftWithOrigin(
    input: unknown,
    origin?: StudioWorkshopOrigin
  ): WorkflowDefinitionV2Record {
    const request = StudioWorkflowDraftWriteSchema.parse(input)
    const workflowId = request.workflowId ?? randomUUID()
    const current = this.deps.repository.getWorkflowDefinition(workflowId)
    if (
      origin &&
      current &&
      JSON.stringify(current.definition.workshopOrigin) !== JSON.stringify(origin)
    ) {
      throw new Error('studio_workshop_workflow_origin_conflict')
    }
    const retainedOrigin = origin ?? current?.definition.workshopOrigin
    const now = new Date().toISOString()
    const { expectedVersion, ...body } = request
    return this.deps.repository.saveWorkflowDraft(
      {
        ...body,
        ...(retainedOrigin ? { workshopOrigin: retainedOrigin } : {}),
        schemaVersion: 2,
        workflowId,
        version: (expectedVersion ?? 0) + 1,
        lifecycle: 'draft',
        createdAt: current?.definition.createdAt ?? now,
        updatedAt: now
      },
      expectedVersion
    )
  }

  publish(input: unknown): WorkflowDefinitionV2Record {
    const request = StudioWorkflowPublishSchema.parse(input)
    const current = this.deps.repository.getWorkflowDefinition(request.workflowId)
    if (current?.definition.version !== request.expectedVersion) {
      throw new Error('workflow_definition_conflict')
    }
    if (current.definition.lifecycle === 'published') {
      return current
    }
    if (current.definition.lifecycle !== 'draft') {
      throw new Error('workflow_draft_required')
    }
    const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(
      current.definition
    )
    return this.deps.repository.publishWorkflowDraft(
      {
        definition: { ...current.definition, lifecycle: 'published' },
        planHash: plan.planHash,
        publishedAt: new Date().toISOString()
      },
      request.expectedVersion
    )
  }

  createFromTemplate(input: unknown): WorkflowDefinitionV2Record {
    const request = StudioWorkflowTemplateCopySchema.parse(input)
    const source = this.deps.repository.getWorkflowDefinition(request.workflowId, request.version)
    if (source?.definition.lifecycle !== 'published') {
      throw new Error('workflow_template_published_required')
    }
    const { title, inputSchema, outputSchema, nodes, edges } = source.definition
    return this.saveDraft({
      title: request.title ?? title,
      inputSchema,
      outputSchema,
      nodes,
      edges,
      sourceTemplateId: source.definition.workflowId,
      expectedVersion: null
    })
  }

  list(): WorkflowDefinitionV2Summary[] {
    return this.deps.repository.listWorkflowDefinitions()
  }

  get(input: unknown): WorkflowDefinitionV2Record | null {
    const request = WorkflowV2DefinitionRequestSchema.parse(input)
    return this.deps.repository.getWorkflowDefinition(request.workflowId, request.version)
  }
}
