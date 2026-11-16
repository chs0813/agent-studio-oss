"""Invoke the pristine mixer with the existing workspace and atomic artifact owner."""
import contextlib
import io
from pathlib import Path
import runpy
import sys
import tempfile

from audio_mix_request import prepare
from audio_operation_request import AUDIO
from content_export_files import publish
from content_paths import digest, inside

VENDOR=Path(__file__).with_name('vendor')/'shared/scripts'


def execute(paths,request):
    files,options,destination=prepare(paths,request)
    original=runpy.run_path(str(VENDOR/'audio_mix.py'))
    errors=io.StringIO()
    try:
        with contextlib.redirect_stderr(errors):original['_check_ffmpeg']()
    except SystemExit as error:
        raise ValueError('Original audio-mix unavailable: '+errors.getvalue().strip()) from error
    summary=runpy.run_path(str(VENDOR/'audio_ops.py'))['_summary']
    infos=[summary(file) for file in files]
    if any(not info['codec'] for info in infos):raise ValueError('Input has no audio stream')
    before=[digest(file) for file in files]
    commands=[]
    original_run=original['_run']
    def observed_run(command):
        commands.append(command.copy());return original_run(command)
    original['cmd_mix'].__globals__['_run']=observed_run
    voice_duration=request.get('voicePath') is not None and 'duration' not in request.get('parameters',{})
    if voice_duration:options.extend(['--duration',str(infos[0]['duration_sec'])])
    destination.parent.mkdir(parents=True,exist_ok=True)
    inside(paths.workspace,destination.parent,existing=True)
    stdout,stderr=io.StringIO(),io.StringIO()
    with tempfile.TemporaryDirectory(prefix='.audio-mix-',dir=destination.parent) as temporary:
        staged=Path(temporary)/destination.name
        previous=sys.argv
        try:
            sys.argv=[str(VENDOR/'audio_mix.py'),'mix',*options,'-o',str(staged)]
            with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):
                original['main']()
        except SystemExit as error:
            raise ValueError('Original audio-mix failed: '+stderr.getvalue().strip()) from error
        finally:sys.argv=previous
        if any(digest(file)!=sha for file,sha in zip(files,before)):raise ValueError('Source track changed')
        info=summary(staged)
        if not info['codec'] or not info['size_bytes']:raise ValueError('Original mix export is empty')
        publish([staged],[destination])
    return {'kind':'audio_mix','status':'passed','inputInfo':infos,'inputSha256':before,
            'outputInfo':{**info,'file':str(destination)},'trackCount':len(files),
            'ducking':bool(request.get('voicePath') and request.get('bgmPath') and not request.get('parameters',{}).get('noDuck')),
            'voiceDurationDefault':voice_duration,'executedCommands':commands,
            'originalReport':stdout.getvalue().strip(),'diagnostics':stderr.getvalue().strip(),
            'artifacts':[{'path':destination.relative_to(paths.workspace).as_posix(),
                          'sha256':'sha256:'+digest(destination),'bytes':destination.stat().st_size,
                          'mediaType':AUDIO[destination.suffix.lower()]}]}
