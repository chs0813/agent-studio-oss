import { StudioKnowledgeApprovalReadSchema } from '../../../../shared/studio-knowledge-approval'
import type { StudioKnowledgeApprovalRead } from '../../../../shared/studio-knowledge-approval'
import { defineMethod } from '../core'

export const STUDIO_KNOWLEDGE_APPROVAL_METHODS = [
  defineMethod({
    name: 'studio.knowledge.readApprovalDecision',
    params: StudioKnowledgeApprovalReadSchema,
    handler: (input, context): StudioKnowledgeApprovalRead => {
      if (context.clientKind === 'mobile') {
        return { ok: false, reason: 'runtime_scope_required' }
      }
      return (
        context.readStudioKnowledgeApproval?.(input) ?? {
          ok: false,
          reason: 'studio_owner_unavailable'
        }
      )
    }
  })
]
