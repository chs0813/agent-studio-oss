import { voiceCloneScenario } from './easel-voice-clone-workflow-scenario.mjs'
import { dubbingScenario } from './easel-dubbing-workflow-scenario.mjs'
import { chaptersScenario } from './easel-chapters-workflow-scenario.mjs'
import { subtitlesScenario } from './easel-subtitles-workflow-scenario.mjs'
import { asrScenario } from './easel-asr-workflow-scenario.mjs'
import { highlightsScenario } from './easel-highlights-workflow-scenario.mjs'
import { reframeScenario } from './easel-reframe-workflow-scenario.mjs'
import { introOutroScenario } from './easel-intro-outro-workflow-scenario.mjs'
import { chromaKeyScenario } from './easel-chromakey-workflow-scenario.mjs'
import { slideshowScenario } from './easel-slideshow-workflow-scenario.mjs'
import { beatSyncScenario } from './easel-beatsync-workflow-scenario.mjs'
import { visualizerScenario } from './easel-audio-visualizer-workflow-scenario.mjs'
import { denoiseScenario } from './easel-audio-denoise-workflow-scenario.mjs'
import { comparisonAuthoringScenario } from './easel-comparison-authoring-scenario.mjs'
import { copywritingScenario } from './easel-copywriting-workflow-scenario.mjs'
import { socialContentScenario } from './easel-social-content-workflow-scenario.mjs'
import { audioEditingScenario } from './easel-audio-editing-workflow-scenario.mjs'
import { audioMixScenario } from './easel-audio-mix-workflow-scenario.mjs'
import { videoEditingScenario } from './easel-video-editing-workflow-scenario.mjs'
import { speechScenario } from './easel-tts-workflow-scenario.mjs'
import { comparisonScenario, comparisonTaskInput } from './easel-comparison-workflow-scenario.mjs'
import { cardsScenario, cardsTaskInput } from './easel-cards-workflow-scenario.mjs'
import {
  imageEnhanceScenario,
  imageEnhanceTaskInput
} from './easel-image-enhance-workflow-scenario.mjs'
import { dataReportScenario, dataReportTaskInput } from './easel-data-report-workflow-scenario.mjs'
import { imageScenario } from './easel-image-workflow-scenario.mjs'
import { contentScenario } from './easel-content-workflow-scenario.mjs'
import { skillsScenario } from './easel-skills-workflow-scenario.mjs'
import { polishScenario } from './easel-polish-workflow-scenario.mjs'
import { migrationScenario } from './easel-migration-workflow-scenario.mjs'
import { planningScenario } from './easel-planning-workflow-scenario.mjs'
import { newsScenario } from './easel-news-workflow-scenario.mjs'
import { textScenario, textTaskInput } from './easel-text-workflow-scenario.mjs'
import { documentScenario, documentTaskInput } from './easel-document-workflow-scenario.mjs'
import { mindmapScenario, mindmapTaskInput } from './easel-mindmap-workflow-scenario.mjs'
import {
  infographicScenario,
  infographicTaskInput
} from './easel-infographic-workflow-scenario.mjs'
import { hostCliProbe } from './easel-host-cli-workflow-probe.mjs'
import { rssScenario } from './easel-rss-workflow-scenario.mjs'
import { trendsScenario } from './easel-trends-workflow-scenario.mjs'

export const scenarios = {
  'voice-clone': voiceCloneScenario,
  'multi-voice-dubbing': dubbingScenario,
  'video-chapters': chaptersScenario,
  'auto-subtitle': asrScenario,
  'subtitle-translate': subtitlesScenario,
  'video-highlights': highlightsScenario,
  'video-reframe': reframeScenario,
  'video-intro-outro': introOutroScenario,
  'green-screen': chromaKeyScenario,
  'slideshow-video': slideshowScenario,
  'beat-sync-video': beatSyncScenario,
  'social-content': socialContentScenario,
  'audio-editing': audioEditingScenario,
  'audio-mix': audioMixScenario,
  'video-editing': videoEditingScenario,
  'audio-visualizer': visualizerScenario,
  'audio-denoise': denoiseScenario,
  'tts-voiceover': speechScenario,
  copywriting: copywritingScenario,
  content: contentScenario,
  skills: skillsScenario,
  image: imageScenario,
  polish: polishScenario,
  migration: migrationScenario,
  planning: planningScenario,
  trends: trendsScenario,
  rss: rssScenario,
  news: newsScenario,
  text: textScenario,
  documents: documentScenario,
  mindmap: mindmapScenario,
  infographic: infographicScenario,
  'data-report': dataReportScenario,
  'image-enhance': imageEnhanceScenario,
  cards: cardsScenario,
  comparison: comparisonScenario,
  'comparison-authoring': comparisonAuthoringScenario,
  'host-cli-probe': hostCliProbe
}

export {
  comparisonTaskInput,
  cardsTaskInput,
  imageEnhanceTaskInput,
  dataReportTaskInput,
  textTaskInput,
  documentTaskInput,
  mindmapTaskInput,
  infographicTaskInput
}
