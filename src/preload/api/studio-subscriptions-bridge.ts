import { ipcRenderer } from 'electron'
import type { StudioSubscriptionsApi } from '../../shared/studio-subscriptions'
export const studioSubscriptionsApi: StudioSubscriptionsApi = {
  read: (target) => ipcRenderer.invoke('studioSubscriptions:read', target)
}
