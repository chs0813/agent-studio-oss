"""Stable media operations with replaceable, installed implementation adapters."""
import importlib
from pathlib import Path

from content_paths import atomic_json, digest, inside, read_json
from music_availability import UNAVAILABLE_REASON

VENDOR=Path(__file__).with_name('vendor')
BACKENDS={
    'remotion-frames':{'capability':'motion.frames','label':'Exact original Remotion composition and cut frames',
        'module':'content_remotion','entry':'frames','sources':['skills/video-production/vendor/video-pipeline-sdk/gates/check_frames.py',
        'skills/video-production/vendor/video-pipeline-sdk/gates/check_transitions.py']},
    'easel-video-gates':{'capability':'videogates.run','label':'Original selected video quality gates',
        'module':'content_video_gates','entry':'execute','sources':['skills/video-production/vendor/video-pipeline-sdk/gates/'+name for name in ['check_meta.py','check_audio.py','check_frames.py','check_timeline.py','check_layout.py','check_dup.py','check_transitions.py','check_match.py']]+['skills/video-production/vendor/video-pipeline-sdk/tools/check_sync.py']},
    'remotion-motion':{'capability':'motion.render','label':'Original Remotion SDK and React motion renderer',
        'module':'content_remotion','entry':'execute','sources':['skills/video-production/vendor/video-pipeline-sdk/deps/remotion/package.json']},
    'hyperframes-motion':{'capability':'motion.render','label':'HyperFrames HTML motion renderer',
        'module':'content_motion','entry':'execute','sources':[]},
    'easel-clipify':{'capability':'clipify.run','label':'Original Clipify helpers and video rendering',
        'module':'content_clipify','entry':'execute','sources':['skills/clipify/scripts/analyze.py','skills/clipify/scripts/build_pan.py','skills/clipify/scripts/build_ass.py','skills/clipify/scripts/audio_align.py','skills/clipify/SKILL.md']},
    'easel-paper-slides':{'capability':'paperslides.run','label':'Original paper slide validation, render and audit','module':'content_paper_slides','entry':'execute','sources':['skills/paper-explainer/scripts/render_slides.py','skills/paper-explainer/SKILL.md']},
    'easel-batch':{'capability':'batch.run','label':'Easel original batch selection and common media owners',
        'module':'content_batch','entry':'execute','sources':['shared/scripts/batch_process.py']},
    'easel-voice-clone':{'capability':'voice.clone','label':'Easel original voice lifecycle','module':'content_voice_clone','entry':'execute','sources':['shared/scripts/voice_clone.py','shared/scripts/model_registry.py','skills/voice-clone/SKILL.md']},
    'easel-multivoice':{'capability':'dubbing.run','label':'Easel original multi-voice dubbing','module':'content_dubbing','entry':'execute','sources':['shared/scripts/multivoice.py','shared/scripts/tts.py','shared/scripts/voice_clone.py','skills/multi-voice-dubbing/SKILL.md']},
    'easel-chapters':{'capability':'chapters.write','label':'Easel original video chapters delivery','module':'content_chapters','entry':'execute','sources':['skills/video-chapters/SKILL.md']},
    'easel-subtitle-ops':{'capability':'subtitles.run','label':'Easel original subtitle processing',
        'module':'content_subtitles','entry':'execute','sources':['shared/scripts/subtitle_ops.py','skills/subtitle-translate/SKILL.md']},
    'easel-faster-whisper':{'capability':'asr.run','label':'Easel original timed ASR',
        'module':'content_asr','entry':'execute','sources':['shared/scripts/asr.py','skills/auto-subtitle/SKILL.md']},
    'easel-highlights':{'capability':'highlights.run','label':'Easel original video highlights',
        'module':'content_highlights','entry':'execute','sources':['shared/scripts/highlight_cut.py','shared/scripts/reframe.py']},
    'easel-reframe':{'capability':'reframe.run','label':'Easel original video reframing',
        'module':'content_reframe','entry':'execute','sources':['shared/scripts/reframe.py']},
    'easel-intro-outro':{'capability':'introoutro.run','label':'Easel original intro/outro cards and composition',
        'module':'content_intro_outro','entry':'execute','sources':['shared/scripts/intro_outro.py']},
    'easel-chromakey':{'capability':'chromakey.run','label':'Easel original green-screen compositing',
        'module':'content_chromakey','entry':'execute','sources':['shared/scripts/chromakey.py']},
    'easel-slideshow':{'capability':'slideshow.run','label':'Easel original slideshow video',
        'module':'content_slideshow','entry':'execute','sources':['shared/scripts/slideshow.py']},
    'easel-short-video':{'capability':'shortvideo.run','label':'Easel original short video composition',
        'module':'content_short_video','entry':'execute','sources':['skills/auto-short-video/scripts/assemble.py']},
    'easel-ai-video':{'capability':'aivideo.generate','label':'Easel original AI video generation (provider-configured)',
        'module':'content_ai_video','entry':'execute','sources':['shared/scripts/ai_video.py','shared/scripts/model_registry.py','shared/scripts/output_paths.py']},
    'easel-remove-bg':{'capability':'image.remove-bg','label':'Easel original rembg semantic segmentation',
        'module':'content_remove_background','entry':'execute','sources':['shared/scripts/remove_bg.py','skills/remove-bg/SKILL.md']},
    'easel-ai-image':{'capability':'image.generate','label':'Easel original AI image generation (provider-configured)',
        'module':'content_image_generation','entry':'execute','sources':['shared/scripts/ai_image.py']},
    'easel-beatsync':{'capability':'beatsync.run','label':'Easel original beat-sync video',
        'module':'content_beatsync','entry':'execute','sources':['shared/scripts/beatsync.py']},
    'minimax-music':{'capability':'music.run','label':'Easel AI music (provider-configured)',
        'module':'content_music','entry':'execute','sources':[]},
    'easel-audio-denoise':{'capability':'audio.denoise','label':'Easel original specialist denoise',
        'module':'content_audio_denoise','entry':'execute','sources':['shared/scripts/audio_ops.py']},
    'easel-audio-viz':{'capability':'audio.visualize','label':'Easel original audio visualization',
        'module':'content_audio_visualizer','entry':'execute','sources':['shared/scripts/audio_viz.py']},
    'easel-audio-ops':{'capability':'audio.run','label':'Easel original audio operations',
        'module':'content_audio','entry':'execute_original_audio','sources':['shared/scripts/audio_ops.py']},
    'easel-audio-mix':{'capability':'audio.mix','label':'Easel original audio mixing',
        'module':'content_audio_mix','entry':'execute','sources':['shared/scripts/audio_mix.py','shared/scripts/audio_ops.py']},
    'easel-video-ops':{'capability':'video.run','label':'Easel original video operations',
        'module':'content_video','entry':'execute','sources':['shared/scripts/video_ops.py']},
    'easel-tts':{'capability':'tts.run','label':'Easel original speech synthesis',
        'module':'content_tts','entry':'execute','sources':['shared/scripts/tts.py','shared/scripts/voice_clone.py','shared/scripts/model_registry.py']}
}
DEFAULTS={
    'motion.frames':'remotion-frames',
    'videogates.run':'easel-video-gates',
    'motion.render':'hyperframes-motion',
    'paperslides.run':'easel-paper-slides',
    'batch.run':'easel-batch',
    'voice.clone':'easel-voice-clone',
    'dubbing.run':'easel-multivoice',
    'chapters.write':'easel-chapters',
    'subtitles.run':'easel-subtitle-ops',
    'asr.run':'easel-faster-whisper',
    'clipify.run':'easel-clipify',
    'highlights.run':'easel-highlights',
    'reframe.run':'easel-reframe',
    'introoutro.run':'easel-intro-outro',
    'chromakey.run':'easel-chromakey',
    'slideshow.run':'easel-slideshow',
    'shortvideo.run':'easel-short-video',
    'image.generate':'easel-ai-image',
    'image.remove-bg':'easel-remove-bg',
    'aivideo.generate':'easel-ai-video',
    'beatsync.run':'easel-beatsync','music.run':'minimax-music','audio.denoise':'easel-audio-denoise','audio.visualize':'easel-audio-viz','audio.run':'easel-audio-ops','audio.mix':'easel-audio-mix','video.run':'easel-video-ops','tts.run':'easel-tts'}


def selection(paths):
    path=inside(paths.root,paths.root/'media-bindings.json')
    bindings=read_json(path,{})
    if not isinstance(bindings,dict):raise ValueError('Media bindings must be an object')
    return path,bindings


def backend(capability,identifier):
    if capability == 'music.run':raise ValueError(UNAVAILABLE_REASON)
    if capability not in DEFAULTS:raise ValueError('Unknown media capability')
    if not isinstance(identifier,str) or identifier not in BACKENDS:raise ValueError('Media implementation is not installed')
    descriptor=BACKENDS[identifier]
    if descriptor['capability']!=capability:raise ValueError('Implementation does not support this media capability')
    return descriptor


def configure(paths,request):
    path,bindings=selection(paths)
    operation=request['operation']
    if operation!='media.backends':
        capability=request.get('capability')
        if capability not in DEFAULTS:raise ValueError('Unknown media capability')
        if operation=='media.bind':
            identifier=request.get('backend');backend(capability,identifier);bindings[capability]=identifier
        elif operation=='media.unbind':bindings.pop(capability,None)
        else:raise ValueError('Unknown media configuration operation')
        atomic_json(path,bindings)
    return {'kind':'media_backends','bindings':DEFAULTS|bindings,
            'implementations':[{'id':identifier,'capability':value['capability'],'label':UNAVAILABLE_REASON if value['capability']=='music.run' else value['label']}
                               for identifier,value in BACKENDS.items()]}


def execute(paths,request):
    capability=request['operation']
    _,bindings=selection(paths)
    identifier=bindings.get(capability,DEFAULTS.get(capability))
    if capability=='motion.render' and 'renderer' in request:
        renderer=request['renderer']
        if renderer not in {'hyperframes','remotion'}:raise ValueError('Choose HyperFrames or Remotion')
        identifier={'hyperframes':'hyperframes-motion','remotion':'remotion-motion'}[renderer]
    descriptor=backend(capability,identifier)
    adapter=getattr(importlib.import_module(descriptor['module']),descriptor['entry'])
    value=adapter(paths,request)
    no_speech=isinstance(value,dict) and capability=='asr.run' and value.get('status')=='no_speech' and value.get('speechDetected') is False and value.get('artifacts')==[]
    partial_batch=isinstance(value,dict) and capability=='batch.run' and value.get('status') in {'partial','rejected'}
    if not isinstance(value,dict) or (value.get('status')!='passed' and not no_speech and not partial_batch) or not isinstance(value.get('artifacts'),list):
        raise ValueError('Media implementation returned an invalid result')
    for artifact in value['artifacts']:
        relative=artifact.get('path')
        if not isinstance(relative,str) or Path(relative).is_absolute() or Path(relative).parts[:1]!=('outputs',):
            raise ValueError('Media implementation must export under workspace outputs')
        file=inside(inside(paths.workspace,paths.workspace/'outputs'),paths.workspace/relative,existing=True)
        if not file.is_file() or artifact.get('bytes')!=file.stat().st_size or artifact.get('sha256')!='sha256:'+digest(file):
            raise ValueError('Media implementation artifact does not match its actual file')
    value['backend']={'id':identifier,'capability':capability,
                      'sourceHashes':{name:digest(VENDOR/name) for name in descriptor['sources']}}
    return value
