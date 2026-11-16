import { vi } from 'vitest'
import { getDefaultPersistedState } from '../../shared/constants'
import type { StudioWorkshopBindingWrite } from '../../shared/studio-workshop-template'
import { ManagedAgentPersistence } from '../persistence/loading-store/managed-agent-persistence'
import { ManagedAgentDirectoryPersistence } from '../persistence/loading-store/managed-agent-directory-persistence'
import { HistoricalWorkflowRepository } from '../workflow-v2/historical-workflow-version.fixture'
import { WorkflowV2DefinitionService } from '../workflow-v2/workflow-v2-definition-service'
import { StudioWorkshopTemplateService } from './studio-workshop-template-service'

export const MEDIA_TEMPLATE = { id: 'ai-media-operations', version: 1 } as const

export function workshopFixture() {
  const state = getDefaultPersistedState('/isolated-media-workshop-fixture')
  const callbacks = { scheduleSave: vi.fn<() => void>(), flushOrThrow: vi.fn<() => void>() }
  const agents = new ManagedAgentPersistence(state, callbacks)
  const directory = new ManagedAgentDirectoryPersistence(state, agents, {
    ...callbacks,
    getProjects: () => []
  })
  const repository = new HistoricalWorkflowRepository(':memory:')
  const workflows = new WorkflowV2DefinitionService({ repository })
  const save = vi.fn((input: unknown, binding?: StudioWorkshopBindingWrite) => {
    return directory.saveStructure(input, binding)
  })
  const service = new StudioWorkshopTemplateService({
    store: {
      getManagedAgentDirectory: () => directory.snapshot(),
      saveManagedAgentStructure: save
    },
    workflows
  })
  const request = () => {
    const preview = service.preview({ templateRef: MEDIA_TEMPLATE })
    return {
      templateRef: MEDIA_TEMPLATE,
      expectedDirectoryRevision: preview.expectedDirectoryRevision,
      expectedWorkflowVersion: preview.expectedWorkflowVersion
    }
  }
  return { state, callbacks, agents, directory, repository, workflows, save, service, request }
}
