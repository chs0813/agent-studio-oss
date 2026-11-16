import { ipcRenderer } from 'electron'
import type { N8nEngineApi } from '../../shared/workflow-n8n-engine-types'

export const n8nEngineApi: N8nEngineApi = {
  templateMigrations: {
    publishDraft: (input) => ipcRenderer.invoke('n8nEngine:templateMigrations:publishDraft', input),
    preview: (input) => ipcRenderer.invoke('n8nEngine:templateMigrations:preview', input),
    saveDraft: (input) => ipcRenderer.invoke('n8nEngine:templateMigrations:saveDraft', input)
  },
  reviewTasks: {
    options: () => ipcRenderer.invoke('n8nEngine:reviewTasks:options'),
    list: () => ipcRenderer.invoke('n8nEngine:reviewTasks:list'),
    create: (input) => ipcRenderer.invoke('n8nEngine:reviewTasks:create', input),
    resume: (input) => ipcRenderer.invoke('n8nEngine:reviewTasks:resume', input)
  },
  getAutomationWorkflowRef: (input) =>
    ipcRenderer.invoke('n8nEngine:getAutomationWorkflowRef', input),
  studioImports: {
    preview: (input) => ipcRenderer.invoke('n8nEngine:studioImports:preview', input),
    create: (input) => ipcRenderer.invoke('n8nEngine:studioImports:create', input)
  },
  executions: {
    getControls: (input) => ipcRenderer.invoke('n8nEngine:executions:getControls', input),
    getOutputs: (input) => ipcRenderer.invoke('n8nEngine:executions:getOutputs', input),
    decide: (input) => ipcRenderer.invoke('n8nEngine:executions:decide', input),
    cancel: (input) => ipcRenderer.invoke('n8nEngine:executions:cancel', input),
    retry: (input) => ipcRenderer.invoke('n8nEngine:executions:retry', input)
  },
  runs: {
    start: (input) => ipcRenderer.invoke('n8nEngine:runs:start', input),
    get: (input) => ipcRenderer.invoke('n8nEngine:runs:get', input)
  },
  getStatus: () => ipcRenderer.invoke('n8nEngine:getStatus'),
  connect: (input) => ipcRenderer.invoke('n8nEngine:connect', input),
  disconnect: () => ipcRenderer.invoke('n8nEngine:disconnect'),
  listWorkflows: (input) => ipcRenderer.invoke('n8nEngine:listWorkflows', input),
  createWorkflow: (input) => ipcRenderer.invoke('n8nEngine:createWorkflow', input),
  getWorkflow: (id) => ipcRenderer.invoke('n8nEngine:getWorkflow', id),
  listExecutions: (input) => ipcRenderer.invoke('n8nEngine:listExecutions', input),
  getExecution: (id) => ipcRenderer.invoke('n8nEngine:getExecution', id),
  getExecutionControls: (id) => ipcRenderer.invoke('n8nEngine:getExecutionControls', id),
  decideExecution: (id, decision, approvalRef, notes) =>
    ipcRenderer.invoke('n8nEngine:decideExecution', id, decision, approvalRef, notes),
  cancelExecution: (id) => ipcRenderer.invoke('n8nEngine:cancelExecution', id),
  stopExecution: (id) => ipcRenderer.invoke('n8nEngine:stopExecution', id),
  retryExecution: (id, loadWorkflow) =>
    ipcRenderer.invoke('n8nEngine:retryExecution', id, loadWorkflow)
}
