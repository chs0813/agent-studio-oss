import { easelRemoveBgTool } from './easel-remove-bg-native-tool'
import {
  easelRssNativeTool,
  easelNewsNativeTool,
  easelTrendsNativeTool,
  parseEaselRssNativeRequest,
  parseEaselNewsNativeRequest,
  parseEaselTrendsNativeRequest
} from './easel-information-native-tools'
import {
  easelProfilesNativeTool,
  parseEaselProfileNativeRequest
} from './easel-profiles-native-tool'
import {
  easelCalendarNativeTool,
  easelPublishLogNativeTool,
  parseEaselCalendarNativeRequest,
  parseEaselPublishLogNativeRequest
} from './easel-calendar-log-native-tools'
import { easelVoiceCloneInputSchema } from '../../shared/media/easel-voice-clone'
import { easelDubbingInputSchema } from '../../shared/media/easel-dubbing'
import { easelChaptersInputSchema } from '../../shared/media/easel-chapters'
import { easelSubtitlesInputSchema } from '../../shared/media/easel-subtitles'
import { easelAsrInputSchema } from '../../shared/media/easel-asr'
import { easelHighlightsInputSchema } from '../../shared/media/easel-highlights'
import { easelReframeInputSchema } from '../../shared/media/easel-reframe'
import { easelIntroOutroInputSchema } from '../../shared/media/easel-intro-outro'
import { easelChromaKeyInputSchema } from '../../shared/media/easel-chromakey'
import { easelSlideshowInputSchema } from '../../shared/media/easel-slideshow'
import { easelBeatSyncInputSchema } from '../../shared/media/easel-beatsync'
import { easelSpeechInputSchema } from '../../shared/media/easel-speech'
import { z } from 'zod'
import { easelMusicInputSchema } from '../../shared/media/easel-music'
import { imageEnhanceRequestSchema } from '../../shared/media/image-enhancement'
import { imageOperationRequestSchema } from '../../shared/media/image-operations'
import { easelCardsInputSchema } from '../../shared/media/easel-cards'
import { easelDocumentWriteSchema } from '../../shared/media/easel-documents'
import { easelMindmapWriteSchema } from '../../shared/media/easel-mindmap'
import { easelInfographicInputSchema } from '../../shared/media/easel-infographic'

import { easelDataReportInputSchema } from '../../shared/media/easel-data-report'
import { easelChartNativeTool, parseEaselChartNativeRequest } from './easel-chart-native-tool'
import { easelPaperNativeTool, parseEaselPaperNativeRequest } from './easel-paper-native-tool'
import { easelShortVideoInputSchema } from '../../shared/media/easel-production-short-video'
import { easelAiImageInputSchema } from '../../shared/media/easel-production-ai-image'
import { easelAiVideoTool } from './easel-ai-video-native-tool'
import {
  easelProductionTools,
  parseEaselProductionNativeRequest
} from './easel-production-native-request'

const documentInput = easelDocumentWriteSchema.omit({ operation: true })
const mindmapInput = easelMindmapWriteSchema.omit({ operation: true })
export type { EaselNativeExportRequest } from './easel-native-export-request-types'
import type { EaselNativeExportRequest } from './easel-native-export-request-types'
import { easelAssetsNativeTool, parseEaselAssetNativeRequest } from './easel-assets-native-tool'

export const nativeExportDefinitions = [
  easelRssNativeTool,
  easelNewsNativeTool,
  easelTrendsNativeTool,
  easelCalendarNativeTool,
  easelPublishLogNativeTool,
  easelProfilesNativeTool,
  easelAssetsNativeTool,
  ...easelProductionTools,
  easelChartNativeTool,
  easelPaperNativeTool,
  {
    name: 'easel_voice_clone',
    description:
      'Original five-provider voice check, enrollment review, actual sample enrollment, voice synthesis and offline selftest through registered voice.clone. Explicit provider and host credential references only; preserve original skills and current MiniMax API. Enrollment review exports actual sample hash/duration and provider operation plan without uploading. Actual enrollment requires user-authorized sample and explicit user enrollment instruction; public preset speech is not voice cloning. No Edge fallback, caller secrets/env files/endpoints/executables or identity overrides.',
    inputSchema: z.toJSONSchema(easelVoiceCloneInputSchema)
  },
  {
    name: 'easel_dubbing',
    description:
      'Original multi-voice cast init/add/list/check, line validate/plan, estimated shot durations, provided-duration layout, real sequential dub and grouped timeline, original selftest through registered dubbing.run. Reuse host-selected TTS/helpers and actual ffmpeg; observe resolved voices/per-line durations. Original strict closed provider and shot overflow/overlap rules, no fake cloud emotion. Grouped allow-empty action tracks report empty subtitle metadata honestly. Stage new cast versions and no-overwrite exports; no caller keys/URLs/executables/identity overrides.',
    inputSchema: z.toJSONSchema(easelDubbingInputSchema, { io: 'input' })
  },
  {
    name: 'easel_chapters',
    description:
      'Original video-chapters delivery from real timed ASR JSON and same-source video. Role Agent chooses semantic topic boundaries and informative 6-16 character titles; first start0, every chapter>=10sec, YouTube>=3. Exports original chapters.txt/chapters.json/transcript.txt under selected replaceable chapters.write owner. Actual video duration and source SHA validated, no overwrite, keys or identity/process override. Directory export does not certify platform activation.',
    inputSchema: z.toJSONSchema(easelChaptersInputSchema, { io: 'input' })
  },
  {
    name: 'easel_subtitles',
    description:
      'Original parse/extract/merge/build/convert/burn/selftest under registered subtitles.run and current workspace owner. Translation is authored by Agent as exact per-cue lines; no separate translator or caller keys. Three formats; original bilingual/translation-only/order/font. Parse/extract can return stdout data without file. Soft mux original MP4/MKV subtitle track; hard burn requires actual libass filters. No overwrite or identity overrides.',
    inputSchema: z.toJSONSchema(easelSubtitlesInputSchema, { io: 'input' })
  },
  {
    name: 'easel_asr',
    description:
      'Original timed faster-whisper ASR under installed asr.run and current workspace owner. Host-owned local model cache only, no downloads or credentials. Transcribe audio/video into SRT/ASS/TXT/JSON; optional wordTimestamps=true requires JSON and preserves actual model words separately from subtitle lines. Check hardware, memory pressure, swap and disk before first model load/provision. Info reports actual cache readiness. Selftest uses existing online Edge TTS. Silence returns no_speech without artifacts; no overwrite.',
    inputSchema: z.toJSONSchema(easelAsrInputSchema, { io: 'input' })
  },
  {
    name: 'easel_highlights',
    description:
      'Original RMS energy candidates, explicit segment cuts and selftest under installed highlights.run and current workspace owner. Cut takes exactly one segments/segmentsPath, clamps original padding, skips short clips preserving indices and publishes ordered MP4s plus highlights.json. Optional blur/crop/smart reframe; no ASR, semantic judgement or subtitle generation claim. No overwrite.',
    inputSchema: z.toJSONSchema(easelHighlightsInputSchema, { io: 'input' })
  },
  {
    name: 'easel_reframe',
    description:
      'Original blur/crop/smart and seven required ratios under registered reframe.run and current workspace owner. Optional focal point, even-rounded explicit size; copy source audio. Smart uses actual largest-face median or reports fallback. Publishes new outputs MP4.',
    inputSchema: z.toJSONSchema(easelReframeInputSchema, { io: 'input' })
  },
  {
    name: 'easel_intro_outro',
    description:
      'Run original card/attach/selftest under registered introoutro.run and current workspace owner. Three card backgrounds, literal title/subtitle/CTA/logo, seven transitions; attach requires main and intro or outro, normalizes size/audio to main by default. Publishes new outputs MP4.',
    inputSchema: z.toJSONSchema(easelIntroOutroInputSchema, { io: 'input' })
  },
  {
    name: 'easel_chromakey',
    description:
      'Composite original green/blue/custom-color video onto one explicit image/video/color/blur background. Retains foreground resolution/audio and loops video backgrounds. Uses registered chromakey.run under current host owner, no overwrite.',
    inputSchema: z.toJSONSchema(easelChromaKeyInputSchema, { io: 'input' })
  },
  {
    name: 'easel_slideshow',
    description:
      'Build original image slideshows with explicitly confirmed size, ordered images or imagesDir, Ken Burns, original transitions, captions and optional BGM. Selects registered slideshow.run under the existing host owner, no overwrite.',
    inputSchema: z.toJSONSchema(easelSlideshowInputSchema, { io: 'input' })
  },
  {
    name: 'easel_beatsync',
    description:
      'Use original beat detection and hard-cut video rendering in the bound workspace. Build requires an explicitly confirmed size, music and ordered images/videos or imagesDir. Supports every, zoom/flash/none, maxDuration and truthful uniform fallback. Registered beatsync.run selects implementation; host tools and staged exports reuse the existing owner, with no overwrite.',
    inputSchema: z.toJSONSchema(easelBeatSyncInputSchema, { io: 'input' })
  },
  {
    name: 'easel_music',
    description:
      'Music generation is unavailable: MiniMax retired; replacement provider pending. Existing saved requests return this reason without contacting a provider.',
    inputSchema: z.toJSONSchema(easelMusicInputSchema, { io: 'input' })
  },
  {
    name: 'easel_speech',
    description:
      'Use the approved Easel host speech adapter for original TTS synthesis, voice listing or online selftest. All paths belong to the bound Agent workspace. Speak takes exactly one text or textPath; exports mp3/wav/m4a and optional SRT under outputs. Existing files are never overwritten. Engine auto/closed uses existing host provider references; do not send credentials. Backend selection uses the existing registered media capability binding.',
    inputSchema: z.toJSONSchema(easelSpeechInputSchema, { io: 'input' })
  },
  {
    name: 'easel_cards',
    description:
      'Render complete workspace HTML as a 1600x900 quote, 1080x1920 marketing poster or 1080x1440 Xiaohongshu .card set using original render_card and nine original design styles. Comparison supports original xiaohongshu/weibo/wechat size presets and auto full-page content at 1080 wide (1440 initial viewport); size is comparison-only. Layout, winner and source attribution must be authored in HTML using original skill/template. Default DPR2; original density audit must all pass before any publication. Rejected returns full audits and no artifacts. Audit existing one to nine PNGs with mode=audit. Follow full card-design resources; style metadata is not a substitute for actual design. Existing outputs are never overwritten.',
    inputSchema: z.toJSONSchema(easelCardsInputSchema, { io: 'input' })
  },
  {
    name: 'easel_image_edit',
    description:
      'Edit workspace images using the original Easel operations: info, resize, crop, pad, convert, compress, watermark, round, collage, photo-collage, photo-text, thumbnail, meme or existing enhancement. Photo-text overlays text on a real inputPath using top/center/bottom, size72/padding48 defaults, hex color/background (empty disables), fit3:4 (empty retains source); exact integer crop without scaling. Uses decoded CJK fonts with existing on-demand provision or workspace fontPath, rejects clipped text, preserves original quality92 and does not accept quality. Photo collage uses the original 2v/2h/3/4 layout with exactly 2/2/3/4 inputPaths, optional width/height/gap/background, original encoding and a new output path; it does not accept quality. Meme uses layout=overlay/top-bar/bottom-bar, top/bottom/caption, optional stroke/noUpper/barColor/textColor/fontPath, automatic original text fitting and opaque RGB output. Bar captions preserve case and can fall back to top/bottom text. Use relative workspace paths and a new output filename. Rounded corners require PNG; compression uses JPG/WebP and target size is best effort. Report actual dimensions, format and file hash.',
    inputSchema: z.toJSONSchema(imageOperationRequestSchema, { io: 'input' })
  },
  {
    name: 'easel_image_enhance',
    description:
      'Improve a workspace image with original Lanczos scaling, optional OpenCV denoise, automatic contrast, sharpen, contrast and saturation. This is traditional enhancement, not AI super-resolution. Verify original/new dimensions and denoiseApplied; existing outputs are never overwritten.',
    inputSchema: z.toJSONSchema(imageEnhanceRequestSchema, { io: 'input' })
  },
  {
    name: 'easel_data_report',
    description:
      'Analyze workspace CSV/JSON/XLSX using the original report script, then render offline HTML with optional original DPR2 PNG. Use overview statistics for three to five insights; never invent numbers. Paths use the bound Agent workspace; existing files are never overwritten.',
    inputSchema: z.toJSONSchema(easelDataReportInputSchema, { io: 'input' })
  },
  {
    name: 'easel_documents_convert',
    description:
      'Export workspace Markdown through the approved Easel host converter to HTML, A4 PDF, or a DPR2 PNG. Paths are relative to the bound Agent workspace. Existing files are never overwritten.',
    inputSchema: z.toJSONSchema(documentInput, { io: 'input' })
  },
  {
    name: 'easel_mindmap_render',
    description:
      'Render workspace Markdown outlines through the approved Easel host mindmap converter to interactive HTML and optionally a PNG. Interactivity and PNG require markmap CDN access. Paths use the bound Agent workspace; existing files are never overwritten.',
    inputSchema: z.toJSONSchema(mindmapInput, { io: 'input' })
  },
  {
    name: 'easel_infographic_render',
    description:
      'Render workspace AntV DSL to interactive static HTML and optional SVG, or original bar-race/count-up/progress/line-grow JSON to animated GIF. Static rendering needs the original AntV CDN; GIF uses the configured local Python. Paths use the bound Agent workspace; existing files are never overwritten.',
    inputSchema: z.toJSONSchema(easelInfographicInputSchema, { io: 'input' })
  },
  {
    name: 'easel_short_video',
    description:
      'Compose one real short video from workspace storyboard assets through the original auto-short-video assembler in the bound Agent workspace. Every shot takes exactly one imagePath or videoPath, and an explicit even WxH size is required before composing. Narration, BGM and subtitles remain owned by their own capabilities and are never claimed as generated here. Subtitle delivery is explicit: burn needs an FFmpeg libass runtime and fails rather than substituting another implementation, while track muxes a real MP4 mov_text stream. Output must be an outputs MP4 and existing files are never overwritten. Registered media binding selects the implementation; no caller keys, endpoints or identity overrides.',
    inputSchema: z.toJSONSchema(easelShortVideoInputSchema, { io: 'input' })
  },
  {
    name: 'easel_ai_image',
    description:
      'Generate, edit or vary an image through the original ai_image script and the execution host provider. check is an offline configuration probe and does not certify provider access. text2img and img2img require a prompt; variations takes only an imagePath and rejects a prompt. Output must be an outputs image and existing files are never overwritten; the reported media type comes from the real artifact bytes. Credentials and endpoints are resolved by the execution host only, so keys, tokens, base URLs, env files and headers are rejected. Registered media binding selects the implementation.',
    inputSchema: z.toJSONSchema(easelAiImageInputSchema, { io: 'input' })
  },
  easelRemoveBgTool,
  easelAiVideoTool
]

export function parseNativeExportRequest(
  tool: string,
  argumentsValue: unknown
): EaselNativeExportRequest {
  if (tool === 'easel_paper_slides') {
    return parseEaselPaperNativeRequest(argumentsValue)
  }
  if (tool === 'easel_chart_render') {
    return parseEaselChartNativeRequest(argumentsValue)
  }
  if (tool === 'easel_rss') {
    return parseEaselRssNativeRequest(argumentsValue)
  }
  if (tool === 'easel_news') {
    return parseEaselNewsNativeRequest(argumentsValue)
  }
  if (tool === 'easel_trends') {
    return parseEaselTrendsNativeRequest(argumentsValue)
  }
  if (tool === 'easel_profiles') {
    return parseEaselProfileNativeRequest(argumentsValue)
  }
  if (tool === 'easel_calendar') {
    return parseEaselCalendarNativeRequest(argumentsValue)
  }
  if (tool === 'easel_publish_log') {
    return parseEaselPublishLogNativeRequest(argumentsValue)
  }
  if (tool === 'easel_assets') {
    return parseEaselAssetNativeRequest(argumentsValue)
  }
  const production = parseEaselProductionNativeRequest(tool, argumentsValue)
  if (production) {
    return production
  }
  if (tool === 'easel_voice_clone') {
    return { operation: 'voice.clone', ...easelVoiceCloneInputSchema.parse(argumentsValue) }
  }
  if (tool === 'easel_dubbing') {
    return { operation: 'dubbing.run', ...easelDubbingInputSchema.parse(argumentsValue) }
  }
  if (tool === 'easel_chapters') {
    return { operation: 'chapters.write', ...easelChaptersInputSchema.parse(argumentsValue) }
  }
  if (tool === 'easel_subtitles') {
    return { operation: 'subtitles.run', ...easelSubtitlesInputSchema.parse(argumentsValue) }
  }
  if (tool === 'easel_asr') {
    return { operation: 'asr.run', ...easelAsrInputSchema.parse(argumentsValue) }
  }
  if (tool === 'easel_highlights') {
    return { operation: 'highlights.run', ...easelHighlightsInputSchema.parse(argumentsValue) }
  }
  if (tool === 'easel_reframe') {
    return { operation: 'reframe.run', ...easelReframeInputSchema.parse(argumentsValue) }
  }
  if (tool === 'easel_intro_outro') {
    return { operation: 'introoutro.run', ...easelIntroOutroInputSchema.parse(argumentsValue) }
  }
  if (tool === 'easel_chromakey') {
    return { operation: 'chromakey.run', ...easelChromaKeyInputSchema.parse(argumentsValue) }
  }
  if (tool === 'easel_slideshow') {
    return { operation: 'slideshow.run', ...easelSlideshowInputSchema.parse(argumentsValue) }
  }
  if (tool === 'easel_beatsync') {
    return { operation: 'beatsync.run', ...easelBeatSyncInputSchema.parse(argumentsValue) }
  }
  if (tool === 'easel_music') {
    return { ...easelMusicInputSchema.parse(argumentsValue), operation: 'music.run' }
  }
  if (tool === 'easel_speech') {
    return { ...easelSpeechInputSchema.parse(argumentsValue), operation: 'tts.run' }
  }
  if (tool === 'easel_cards') {
    return { ...easelCardsInputSchema.parse(argumentsValue), operation: 'cards.run' }
  }
  if (tool === 'easel_image_edit') {
    return imageOperationRequestSchema.parse(argumentsValue)
  }
  if (tool === 'easel_image_enhance') {
    return { ...imageEnhanceRequestSchema.parse(argumentsValue), operation: 'enhance' }
  }
  if (tool === 'easel_data_report') {
    return { ...easelDataReportInputSchema.parse(argumentsValue), operation: 'data-report.run' }
  }
  if (tool === 'easel_documents_convert') {
    return { ...documentInput.parse(argumentsValue), operation: 'documents.convert' }
  }
  if (tool === 'easel_mindmap_render') {
    return { ...mindmapInput.parse(argumentsValue), operation: 'mindmap.render' }
  }
  if (tool === 'easel_infographic_render') {
    return { ...easelInfographicInputSchema.parse(argumentsValue), operation: 'infographic.render' }
  }
  throw new Error('Unknown export tool')
}
