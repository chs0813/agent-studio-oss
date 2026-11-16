"""Pristine audio_viz authority behind the installed replaceable capability."""
import contextlib,io,runpy,tempfile
from pathlib import Path
from types import SimpleNamespace
from content_export_files import publish
from content_paths import digest,inside
from visualizer_request import prepare
from visualizer_runtime import tools,bind,summary

ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/audio_viz.py'


def execute(paths,request):
    fields=prepare(paths,request)
    with tempfile.TemporaryDirectory(prefix='.visualizer-title-',dir=paths.root) as directory:
        return render(paths,request,fields,Path(directory))


def render(paths,request,fields,title_directory):
    original=runpy.run_path(str(ORIGINAL));selected=tools();commands=[]
    host_font=bind(original,selected,commands,title_directory);stdout,stderr=io.StringIO(),io.StringIO()
    result={'kind':'audio_visualizer','mode':request['mode'],'status':'passed','sourceAuthority':'shared/scripts/audio_viz.py',
            'runtimeTools':selected,'executedCommands':commands,'artifacts':[]}
    if fields is None:
        try:
            with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):original['cmd_selftest'](None)
        except SystemExit as error:raise ValueError('Original visualizer selftest failed: '+stderr.getvalue().strip()) from error
    else:
        source,output,mode,size,params,aux=fields;info=summary(source,selected,commands)
        if info['audio'] is None or info['duration_sec']<=0:raise ValueError('Visualizer input has no audio stream')
        font=aux.get('fontPath',host_font)
        authority=[source,*aux.values(),*([font] if font is not None and font not in aux.values() else [])];before=[digest(f) for f in authority]
        result.update({'inputInfo':info,'inputSha256':before[0],'visualization':mode,'size':size,
                       'auxiliaryFiles':[{'path':str(f),'sha256':h} for f,h in zip(authority[1:],before[1:])]})
        output.parent.mkdir(parents=True,exist_ok=True);inside(paths.workspace,output.parent,existing=True)
        with tempfile.TemporaryDirectory(prefix='.visualizer-',dir=output.parent) as temporary:
            staged=Path(temporary)/output.name
            args=SimpleNamespace(input=str(source),output=str(staged),mode=mode,size=size,
                color=params.get('color','0x101020'),wave_color=params.get('waveColor','cyan'),title=params.get('title'),
                bg_image=str(aux['backgroundPath']) if 'backgroundPath' in aux else None,
                cover=str(aux['coverPath']) if 'coverPath' in aux else None,font=str(font) if font else None)
            try:
                with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):original['cmd_render'](args)
            except SystemExit as error:raise ValueError('Original visualizer failed: '+stderr.getvalue().strip()) from error
            if any(digest(f)!=h for f,h in zip(authority,before)):raise ValueError('Visualizer source or auxiliary changed')
            exported=summary(staged,selected,commands)
            if not exported['video'] or not exported['audio'] or not exported['size_bytes']:raise ValueError('Original visualization has no real video/audio')
            publish([staged],[output])
        result.update({'outputInfo':{**exported,'file':str(output)},'artifacts':[{'path':output.relative_to(paths.workspace).as_posix(),
                       'sha256':'sha256:'+digest(output),'bytes':output.stat().st_size,'mediaType':'video/mp4'}]})
    if any('textfile=' in arg for command in commands for arg in command):
        result['compatibility']={'titleTransport':'utf8-textfile','expansion':'none','originalTitleTransport':'quoted-filter-text',
                                 'reason':'Observed quoted literal title ended original filter graph; preserve original drawtext layout and other filters'}
    if host_font:result['hostFont']={'path':str(host_font),'sha256':digest(host_font)}
    result.update({'originalReport':stdout.getvalue().strip(),'diagnostics':stderr.getvalue().strip()});return result
