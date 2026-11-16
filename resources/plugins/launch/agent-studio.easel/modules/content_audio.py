"""Run the unchanged audio authority within the existing content workspace owner."""
import contextlib
import io
from pathlib import Path
import runpy
import tempfile
import shlex
from audio_runtime import bind as bind_runtime

from audio_operation_request import AUDIO, VIDEO, MODES, inputs, output, parameters
from audio_denoise_boundary import bind
from content_export_files import publish
from content_paths import digest, inside

ORIGINAL = Path(__file__).with_name('vendor')/'shared/scripts/audio_ops.py'


def execute(paths, request):
    from media_backends import execute as selected
    return selected(paths,request)


def execute_original_audio(paths, request):
    mode = request.get('mode')
    if request['operation']!='audio.run' or mode not in MODES:
        raise ValueError('Choose an original audio operation')
    files = inputs(paths,mode,request)
    options = parameters(paths,mode,request)
    original = runpy.run_path(str(ORIGINAL))
    commands=[]
    selected=bind_runtime(original,commands)
    original['_require_tools']()
    before = [digest(file) for file in files]
    infos = [original['_summary'](file) for file in files]
    if any(not value['codec'] for value in infos):raise ValueError('Input has no original audio stream')
    result = {'kind':'audio','mode':mode,'inputInfo':infos,'inputSha256':before,
              'status':'passed','artifacts':[],'executedCommands':[],'runtimeTools':selected}
    if mode=='info':
        if request.get('parameters',{}).get('raw'):result['rawInfo']=original['_probe'](files[0])
        return result
    model=request.get('parameters',{}).get('model')
    effective_request=request
    model_file=inside(paths.workspace,paths.workspace/model) if model else None
    model_before=digest(model_file) if model_file and model_file.is_file() else None
    if model:
        effective_request={**request,'parameters':{**request['parameters'],
            'model':str(inside(paths.workspace,paths.workspace/model))}}
    compatibility=bind(original,effective_request,files,infos)
    if compatibility:result['compatibility']=compatibility
    destination = output(paths,mode,request,files[0])
    destination.parent.mkdir(parents=True,exist_ok=True)
    inside(paths.workspace,destination.parent,existing=True)
    with tempfile.TemporaryDirectory(prefix='.audio-',dir=destination.parent) as temporary:
        staged = Path(temporary)/destination.name
        args = [mode,*map(str,files),'-o',str(staged),*options]
        stdout,stderr = io.StringIO(),io.StringIO()
        try:
            with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):
                parsed = original['build_parser']().parse_args(args)
                parsed.func(parsed)
        except SystemExit as error:
            raise ValueError('Original audio operation failed: '+stderr.getvalue().strip()) from error
        if model_before is not None and digest(model_file)!=model_before:raise ValueError('Denoise model changed during processing')
        if model_before is not None:result['modelInfo']={'path':str(model_file),'sha256':model_before,'bytes':model_file.stat().st_size}
        if any(digest(file)!=sha for file,sha in zip(files,before)):
            raise ValueError('Original audio input changed during processing')
        info = original['_summary'](staged)
        if not info['codec'] or not info['size_bytes']:raise ValueError('Original audio export is empty')
        diagnostics = stderr.getvalue().strip()
        result['executedCommands']=[shlex.join(command) for command in commands]
        result['diagnostics']=diagnostics
        result['originalReport']=stdout.getvalue().strip()
        result['outputInfo']={**info,'file':str(destination)}
        if mode=='denoise':
            tier=request.get('parameters',{}).get('tier',2)
            model=request.get('parameters',{}).get('model')
            model=str(inside(paths.workspace,paths.workspace/model)) if model else None
            result['requestedTier']=tier
            result['effectiveTier']=2 if tier==3 and original['_ensure_rnnoise_model'](model) is None else tier
        publish([staged],[destination])
        result['artifacts']=[{'path':str(destination.relative_to(paths.workspace)),
                             'sha256':'sha256:'+digest(destination),'bytes':destination.stat().st_size,
                             'mediaType':(AUDIO|VIDEO)[destination.suffix.lower()]}]
    return result
