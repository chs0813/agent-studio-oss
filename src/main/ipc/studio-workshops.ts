import { ipcMain } from 'electron'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import {
  StudioWorkshopTemplateService,
  type StudioWorkshopTemplateDeps
} from '../studio-workshops/studio-workshop-template-service'
import { recordWorkshopChange } from '../studio-workshops/studio-workshop-runtime-events'

/** Uses the same definition service and recovery barrier as original v2 authoring. */
export function registerStudioWorkshopHandlers(
  store: StudioWorkshopTemplateDeps['store'],
  workflows: StudioWorkshopTemplateDeps['workflows'] | null,
  recovery: Promise<unknown>,
  recordChange = recordWorkshopChange
): void {
  const service = workflows
    ? new StudioWorkshopTemplateService({ store, workflows, recordChange })
    : null
  for (const method of ['preview', 'activate'] as const) {
    ipcMain.handle(`studioWorkshops:${method}`, async (event, input: unknown) => {
      requireTrustedBrowserRenderer(event)
      await recovery
      if (!service) {
        throw new Error('studio_workshop_workflow_owner_unavailable')
      }
      return service[method](input)
    })
  }
}
