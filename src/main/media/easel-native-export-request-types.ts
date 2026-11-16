import type { parseEaselProfileNativeRequest } from './easel-profiles-native-tool'
import type {
  parseEaselRssNativeRequest,
  parseEaselNewsNativeRequest,
  parseEaselTrendsNativeRequest
} from './easel-information-native-tools'
import type {
  parseEaselCalendarNativeRequest,
  parseEaselPublishLogNativeRequest
} from './easel-calendar-log-native-tools'
import type { z } from 'zod'
import type { easelVoiceCloneWriteSchema } from '../../shared/media/easel-voice-clone'
import type { easelDubbingWriteSchema } from '../../shared/media/easel-dubbing'
import type { easelChaptersWriteSchema } from '../../shared/media/easel-chapters'
import type { easelSubtitlesWriteSchema } from '../../shared/media/easel-subtitles'
import type { easelAsrWriteSchema } from '../../shared/media/easel-asr'
import type { easelClipifyWriteSchema } from '../../shared/media/easel-clipify'
import type { easelHighlightsWriteSchema } from '../../shared/media/easel-highlights'
import type { easelReframeWriteSchema } from '../../shared/media/easel-reframe'
import type { easelIntroOutroWriteSchema } from '../../shared/media/easel-intro-outro'
import type { easelChromaKeyWriteSchema } from '../../shared/media/easel-chromakey'
import type { easelSlideshowWriteSchema } from '../../shared/media/easel-slideshow'
import type { easelBeatSyncWriteSchema } from '../../shared/media/easel-beatsync'
import type { easelSpeechWriteSchema } from '../../shared/media/easel-speech'
import type { easelMusicWriteSchema } from '../../shared/media/easel-music'
import type { ImageOperationRequest } from '../../shared/media/image-operations'
import type { easelCardsWriteSchema } from '../../shared/media/easel-cards'
import type { easelDocumentWriteSchema } from '../../shared/media/easel-documents'
import type { easelMindmapWriteSchema } from '../../shared/media/easel-mindmap'
import type { easelInfographicWriteSchema } from '../../shared/media/easel-infographic'
import type { easelDataReportWriteSchema } from '../../shared/media/easel-data-report'
import type { easelShortVideoWriteSchema } from '../../shared/media/easel-production-short-video'
import type { easelAiImageWriteSchema } from '../../shared/media/easel-production-ai-image'
import type { easelAiVideoWriteSchema } from '../../shared/media/easel-ai-video'
import type { parseEaselProductionNativeRequest } from './easel-production-native-request'
import type { parseEaselAssetNativeRequest } from './easel-assets-native-tool'
import type { parseEaselChartNativeRequest } from './easel-chart-native-tool'
import type { parseEaselPaperNativeRequest } from './easel-paper-native-tool'

export type EaselNativeExportRequest =
  | ReturnType<typeof parseEaselChartNativeRequest>
  | ReturnType<typeof parseEaselPaperNativeRequest>
  | ReturnType<typeof parseEaselRssNativeRequest>
  | ReturnType<typeof parseEaselNewsNativeRequest>
  | ReturnType<typeof parseEaselTrendsNativeRequest>
  | NonNullable<ReturnType<typeof parseEaselProductionNativeRequest>>
  | z.infer<typeof easelVoiceCloneWriteSchema>
  | z.infer<typeof easelDubbingWriteSchema>
  | z.infer<typeof easelChaptersWriteSchema>
  | z.infer<typeof easelSubtitlesWriteSchema>
  | z.infer<typeof easelAsrWriteSchema>
  | z.infer<typeof easelClipifyWriteSchema>
  | z.infer<typeof easelHighlightsWriteSchema>
  | z.infer<typeof easelReframeWriteSchema>
  | z.infer<typeof easelIntroOutroWriteSchema>
  | z.infer<typeof easelChromaKeyWriteSchema>
  | z.infer<typeof easelSlideshowWriteSchema>
  | z.infer<typeof easelBeatSyncWriteSchema>
  | z.infer<typeof easelMusicWriteSchema>
  | z.infer<typeof easelSpeechWriteSchema>
  | z.infer<typeof easelCardsWriteSchema>
  | ImageOperationRequest
  | z.infer<typeof easelDocumentWriteSchema>
  | z.infer<typeof easelMindmapWriteSchema>
  | z.infer<typeof easelInfographicWriteSchema>
  | z.infer<typeof easelDataReportWriteSchema>
  | z.infer<typeof easelShortVideoWriteSchema>
  | z.infer<typeof easelAiImageWriteSchema>
  | z.infer<typeof easelAiVideoWriteSchema>
  | ReturnType<typeof parseEaselAssetNativeRequest>
  | ReturnType<typeof parseEaselProfileNativeRequest>
  | ReturnType<typeof parseEaselCalendarNativeRequest>
  | ReturnType<typeof parseEaselPublishLogNativeRequest>
