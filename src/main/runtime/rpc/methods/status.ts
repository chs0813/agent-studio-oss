import { STUDIO_EXTERNAL_TASK_RUNTIME_CAPABILITY } from '../../../../shared/studio-external-task-runtime'
import { defineMethod } from '../core'
import { getRemoteServerUpdaterSnapshot } from '../../remote-server-updater'

export const STATUS_METHODS = [
  defineMethod({
    name: 'status.get',
    params: null,
    handler: (_params, { runtime, pairedDeviceId, externalTaskSources }) => {
      const snapshot = getRemoteServerUpdaterSnapshot(runtime.getRuntimeId())
      return {
        ...runtime.getStatus(),
        ...(externalTaskSources
          ? {
              capabilities: [
                ...(runtime.getStatus().capabilities ?? []),
                STUDIO_EXTERNAL_TASK_RUNTIME_CAPABILITY
              ]
            }
          : {}),
        ...(pairedDeviceId ? { pairedDeviceId } : {}),
        appVersion: snapshot.appVersion,
        remoteUpdateSupport: snapshot.support
      }
    }
  })
]
