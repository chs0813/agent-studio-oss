import { app } from 'electron'
import type { StudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import { FactoryPythonRuntime } from '../media/factory-python-runtime'
import type { PluginKvStore } from '../plugins/plugin-storage-store'
import { setFactoryRuntimeForRpc } from '../runtime/rpc/methods/plugins'
import { readStudioOrchestrationOwner } from './studio-orchestration-owner'
import {
  configureStudioEaselInspection,
  attachStudioEaselInspection
} from './studio-easel-upstream-inspection'

export function initializeEaselFactoryRuntime(
  bundleRoot: string,
  settings: Pick<PluginKvStore, 'get' | 'set'>,
  parameters: () => StudioRuntimeParameters | undefined
): FactoryPythonRuntime {
  const runtime = new FactoryPythonRuntime({
    userDataPath: app.getPath('userData'),
    bundleRoot,
    override: process.env.ORCA_MEDIA_PYTHON
  })
  setFactoryRuntimeForRpc(runtime)
  configureStudioEaselInspection({
    bundleRoot,
    python: () => runtime.interpreter(),
    settings,
    parameters
  })
  const room = readStudioOrchestrationOwner()?.ensureRoomV2()
  if (room) {
    attachStudioEaselInspection(room)
  }
  return runtime
}
