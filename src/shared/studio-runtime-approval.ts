import type { StudioOpsParameters } from './studio-runtime-events'

/** System inspections have no requesting Agent; the original owner performs the effects. */
export function resolveStudioRuntimeApproval(input: {
  kind: 'inspection_ticket'
  settings?: Pick<StudioOpsParameters, 'autoRepairTicket'>
}) {
  return {
    mode: input.settings?.autoRepairTicket ? 'auto' : 'operator',
    source: 'runtime_parameters',
    setting: 'operations.autoRepairTicket',
    scope: 'system'
  } as const
}
