import type { NativeSessionBinding } from './native-session-adapter-types'

export type NativeSessionPreparation = {
  creationId: string
  state: 'pending' | 'creating' | 'bound' | 'ready'
  sourceBinding: NativeSessionBinding
  executionWorkspace?: { workspaceId: string; cwd: string; executionHostId: string }
  setupPending?: boolean
  controls?: { id: string; value: string | boolean }[]
}
