import { ipcMain } from 'electron'
import type { N8nReviewTaskService } from '../workflow-n8n/n8n-review-task-service'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'

export function registerN8nReviewTaskHandlers(service: N8nReviewTaskService | null): void {
  const ready = () => {
    if (!service) {
      throw new Error('n8n_review_tasks_unavailable')
    }
    return service
  }
  ipcMain.handle('n8nEngine:reviewTasks:options', (event) => {
    requireTrustedBrowserRenderer(event)
    return ready().options()
  })
  ipcMain.handle('n8nEngine:reviewTasks:list', (event) => {
    requireTrustedBrowserRenderer(event)
    return ready().list()
  })
  ipcMain.handle('n8nEngine:reviewTasks:create', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return ready().create(input)
  })
  ipcMain.handle('n8nEngine:reviewTasks:resume', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return ready().resume(input)
  })
}
