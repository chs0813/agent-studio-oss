import { createHash } from 'node:crypto'
import { managedAgentRoleTemplateCapability } from '../../../shared/managed-agent-role-template-catalog'
import type { ManagedAgentRoleTemplateSelection } from '../../../shared/managed-agent-role-template-types'
import { findRoleTemplate, type CustomRoleTemplate } from '../../../shared/role-library'

export function validateManagedAgentTemplate(
  system: string | undefined,
  selection: ManagedAgentRoleTemplateSelection | null | undefined,
  custom?: readonly CustomRoleTemplate[]
) {
  if (!selection) {
    return
  }
  if (managedAgentRoleTemplateCapability(system ?? '') === 'unsupported') {
    throw new Error('managed_agent_role_template_unsupported')
  }
  const template = findRoleTemplate(selection.templateId, selection.version, custom)
  if (
    !template ||
    template.contentHash !== selection.contentHash ||
    createHash('sha256').update(template.content).digest('hex') !== template.contentHash
  ) {
    throw new Error('managed_agent_role_template_invalid')
  }
}
