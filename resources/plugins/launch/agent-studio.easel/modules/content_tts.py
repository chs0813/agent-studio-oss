"""Pristine speech implementation through the existing atomic media owner."""
import contextlib
import io
from pathlib import Path
import runpy
import tempfile

from content_export_files import publish
from content_paths import digest,inside
from speech_operation_request import AUDIO,prepare
from tts_runtime import bind,probe,redact,tools

ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/tts.py'


def execute(paths,request):
    original=runpy.run_path(str(ORIGINAL));args,file,subtitle,source=prepare(paths,request,original)
    selected=tools();commands=[];voices=[];bind(original,selected,commands,paths,voices,request.get('parameters',{}).get('voice'))
    mode=request['mode'];stdout,stderr=io.StringIO(),io.StringIO()
    value={'kind':'speech','mode':mode,'status':'passed','runtimeTools':selected,'executedCommands':commands,'artifacts':[]}
    before=digest(source) if source else None
    if source:value['inputInfo']={'path':str(source),'sha256':before}
    def invoke(actual):
        try:
            with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):
                parsed=original['build_parser']().parse_args(actual)
                code=original['cmd_selftest']() if mode=='selftest' else original['cmd_'+mode](parsed)
        except SystemExit as error:raise ValueError('Original speech failed: '+redact(stderr.getvalue().strip())) from error
        if code:raise ValueError('Original speech did not complete')
    if file is None:invoke(args)
    else:
        if 'ffprobe' not in selected:raise ValueError('Speech export verification requires installed ffprobe')
        file.parent.mkdir(parents=True,exist_ok=True);inside(paths.workspace,file.parent,existing=True)
        destinations=[file]+([subtitle] if subtitle else [])
        for target in destinations:target.parent.mkdir(parents=True,exist_ok=True);inside(paths.workspace,target.parent,existing=True)
        with tempfile.TemporaryDirectory(prefix='.speech-',dir=file.parent) as temporary:
            staged=Path(temporary)/file.name;staged_subtitle=Path(temporary)/'subtitle.srt'
            actual=[*args,'--output',str(staged)]+(['--subtitle',str(staged_subtitle)] if subtitle else [])
            invoke(actual);info=probe(staged,selected,commands)
            if info['duration_sec']<=0 or not info['size_bytes']:raise ValueError('Original speech media is empty')
            expected={'.mp3':'mp3','.wav':'pcm_s16le','.m4a':'aac'}[file.suffix.lower()]
            if info['codec']!=expected:raise ValueError('Original speech codec does not match the output format')
            if before and digest(source)!=before:raise ValueError('Speech source file changed')
            generated=[staged]+([staged_subtitle] if subtitle else [])
            if subtitle and (not staged_subtitle.is_file() or not staged_subtitle.stat().st_size):raise ValueError('Requested speech subtitle is missing')
            publish(generated,destinations)
        value['outputInfo']={**info,'path':str(file)}
        value['artifacts']=[{'path':f.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(f),
                            'bytes':f.stat().st_size,'mediaType':AUDIO.get(f.suffix.lower(),'application/x-subrip')} for f in destinations]
    value['originalReport']=redact(stdout.getvalue().strip());value['diagnostics']=redact(stderr.getvalue().strip())
    if voices:value['voiceCalls']=voices
    return value
