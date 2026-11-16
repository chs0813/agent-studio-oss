import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../api-types'

export const managedAgentsApi = {
  onDirectoryChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('managedAgents:directoryChanged', handler)
    return () => {
      ipcRenderer.removeListener('managedAgents:directoryChanged', handler)
    }
  },
  getDirectory: () => ipcRenderer.invoke('managedAgents:directory'),
  permissionCatalog: () => ipcRenderer.invoke('managedAgents:permissionCatalog'),
  saveStructure: (value) => ipcRenderer.invoke('managedAgents:saveStructure', value),
  saveOrganization: (value) => ipcRenderer.invoke('managedAgents:saveOrganization', value),
  saveProfile: (value) => ipcRenderer.invoke('managedAgents:saveProfile', value),
  saveRole: (value) => ipcRenderer.invoke('managedAgents:saveRole', value),
  saveRoleTemplate: (value) => ipcRenderer.invoke('managedAgents:saveRoleTemplate', value),
  workbuddyExperts: () => ipcRenderer.invoke('managedAgents:workbuddyExperts'),
  modelTierChoices: () => ipcRenderer.invoke('studioModelTiers:choices'),
  modelObservations: (agentId) => ipcRenderer.invoke('studioModelTiers:observations', { agentId }),
  savedModel: (agentId) => ipcRenderer.invoke('studioModelTiers:savedModel', { agentId }),
  configEffect: (agentId) => ipcRenderer.invoke('studioModelTiers:effect', { agentId }),
  clearPostModelOverrides: (input) =>
    ipcRenderer.invoke('studioModelTiers:clearPostOverrides', input),
  saveModelTiers: (value) => ipcRenderer.invoke('studioModelTiers:save', value),
  saveApprovalPolicy: (value) => ipcRenderer.invoke('managedAgents:saveApprovalPolicy', value),
  applyModelTier: (agentId) => ipcRenderer.invoke('studioModelTiers:apply', { agentId }),
  createWithProfile: (value) => ipcRenderer.invoke('managedAgents:createWithProfile', value),
  previewWorkspace: (value) => ipcRenderer.invoke('managedAgents:previewWorkspace', value),
  migrateWorkspace: (value) => ipcRenderer.invoke('managedAgents:migrateWorkspace', value),
  deleteAgent: (value) => ipcRenderer.invoke('managedAgents:delete', value),
  retireRoomSession: (value) => ipcRenderer.invoke('managedAgents:retireRoomSession', value),
  list: () => ipcRenderer.invoke('managedAgents:list'),
  import: (instances) => ipcRenderer.invoke('managedAgents:import', instances),
  upsert: (instance) => ipcRenderer.invoke('managedAgents:upsert', instance),
  update: (args) => ipcRenderer.invoke('managedAgents:update', args)
} satisfies PreloadApi['managedAgents']
