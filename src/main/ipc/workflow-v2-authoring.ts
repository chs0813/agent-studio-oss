import { ipcMain } from 'electron'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import type { WorkflowV2DefinitionService } from '../workflow-v2/workflow-v2-definition-service'

export function registerWorkflowV2AuthoringHandlers(
  service: Pick<WorkflowV2DefinitionService, 'saveDraft' | 'publish' | 'createFromTemplate'>
): void {
  ipcMain.handle('workflow:v2SaveDraft', async (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return service.saveDraft(input)
  })
  ipcMain.handle('workflow:v2Publish', async (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return service.publish(input)
  })
  ipcMain.handle('workflow:v2CreateFromTemplate', async (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return service.createFromTemplate(input)
  })
}
