import type { EaselNativeExportRequest } from '../../src/main/media/easel-native-export-request-types'
import type { EaselContentResult } from '../../src/shared/media/easel-content-results'

/** Record actual owner results for native acceptance; never synthesize missing calls. */
export function nativeContentWitness(
  request: EaselNativeExportRequest,
  result: EaselContentResult['value'],
  scenario: string
) {
  return {
    ...(result.kind === 'chart_export' ? { chartResult: result } : {}),
    ...(request.operation === 'asr.run' && scenario === 'videoarticle'
      ? { asrRequest: request, asrResult: result }
      : {}),
    ...(request.operation === 'paperslides.run' && scenario === 'paperhostprobe'
      ? { paperRequest: request, paperResult: result }
      : {})
  }
}
