import { easelVideoGatesTool, parseEaselVideoGatesRequest } from './easel-video-gates-native-tool'
import { easelShortVideoInputSchema } from '../../shared/media/easel-production-short-video'
import { easelMotionTool, parseEaselMotionRequest } from './easel-motion-native-tool'
import {
  easelMotionFramesTool,
  parseEaselMotionFramesRequest
} from './easel-motion-frames-native-tool'
import { easelAiImageInputSchema } from '../../shared/media/easel-production-ai-image'
import { parseEaselRemoveBgRequest } from './easel-remove-bg-native-tool'
import { easelClipifyTool, parseEaselClipifyRequest } from './easel-clipify-native-tool'
import { parseEaselAiVideoRequest } from './easel-ai-video-native-tool'
import { easelBatchTool, parseEaselBatchRequest } from './easel-batch-native-tool'
import { easelXhsNoteTool, parseEaselXhsNoteRequest } from './easel-xhs-note-native-tool'
import { easelAttributionTool, parseEaselAttributionRequest } from './easel-attribution-native-tool'
import { easelTrackingTool, parseEaselTrackingRequest } from './easel-tracking-native-tool'
import {
  easelPublishAnalysisTool,
  parseEaselPublishAnalysisRequest
} from './easel-publish-analysis-native-tool'

export const easelProductionTools = [
  easelVideoGatesTool,
  easelMotionTool,
  easelMotionFramesTool,
  easelClipifyTool,
  easelXhsNoteTool,
  easelBatchTool,
  easelAttributionTool,
  easelTrackingTool,
  easelPublishAnalysisTool
]

/** Production tools reuse the same validated public requests as workshop consumers. */
export function parseEaselProductionNativeRequest(tool: string, value: unknown) {
  if (tool === 'easel_video_check') {
    return parseEaselVideoGatesRequest(value)
  }
  if (tool === 'easel_motion') {
    return parseEaselMotionRequest(value)
  }
  if (tool === 'easel_motion_frames') {
    return parseEaselMotionFramesRequest(value)
  }
  if (tool === 'easel_clipify') {
    return parseEaselClipifyRequest(value)
  }
  if (tool === 'easel_remove_background') {
    return parseEaselRemoveBgRequest(value)
  }
  if (tool === 'easel_publish_analysis') {
    return parseEaselPublishAnalysisRequest(value)
  }
  if (tool === 'easel_tracking') {
    return parseEaselTrackingRequest(value)
  }
  if (tool === 'easel_attribution') {
    return parseEaselAttributionRequest(value)
  }
  if (tool === 'easel_xhs_note') {
    return parseEaselXhsNoteRequest(value)
  }
  if (tool === 'easel_short_video') {
    return { ...easelShortVideoInputSchema.parse(value), operation: 'shortvideo.run' as const }
  }
  if (tool === 'easel_ai_image') {
    return { ...easelAiImageInputSchema.parse(value), operation: 'image.generate' as const }
  }
  if (tool === 'easel_ai_video') {
    return parseEaselAiVideoRequest(value)
  }
  if (tool === 'easel_batch') {
    return parseEaselBatchRequest(value)
  }
  return null
}
