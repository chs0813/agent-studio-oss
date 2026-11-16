"""Pristine video_ops authority behind the stable replaceable media capability."""
import argparse
import contextlib
import io
import json
from pathlib import Path
import runpy
import tempfile

from audio_operation_request import VIDEO
from content_export_files import publish
from content_paths import digest,inside
from video_operation_request import IMAGE,prepare
from video_runtime import tools,bind

ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/video_ops.py'


def execute(paths,request):
    original=runpy.run_path(str(ORIGINAL));selected=tools();commands=[]
    font_assets=bind(original,selected,commands,request.get('mode'))
    files,aux,args,destination=prepare(paths,request,original)
    def summary(file):
        stdout=io.StringIO()
        with contextlib.redirect_stdout(stdout):original['cmd_info'](argparse.Namespace(input=str(file)))
        return json.loads(stdout.getvalue())
    infos=[summary(file) for file in files]
    if any(not info['video'] for info in infos):raise ValueError('Input has no video stream')
    authority=files+aux;before=[digest(file) for file in authority]
    result={'kind':'video','mode':request['mode'],'status':'passed','inputInfo':infos,
            'inputSha256':before[:len(files)],'auxiliaryFiles':[{'path':str(file),'sha256':sha}
             for file,sha in zip(aux,before[len(files):])],'runtimeTools':selected,'executedCommands':commands,'artifacts':[]}
    if destination is None:return result
    if request['mode']=='gif':result['compatibility']={'paletteStatistics':'full',
        'originalPaletteStatistics':'diff','reason':'Observed diff palette omitted a whole-scene color transition'}
    destination.parent.mkdir(parents=True,exist_ok=True);inside(paths.workspace,destination.parent,existing=True)
    stdout,stderr=io.StringIO(),io.StringIO()
    with tempfile.TemporaryDirectory(prefix='.video-',dir=destination.parent) as temporary:
        staged=Path(temporary)/destination.name
        try:
            with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):
                parsed=original['build_parser']().parse_args([*args,'-o',str(staged)])
                parsed.func(parsed)
        except SystemExit as error:raise ValueError('Original video failed: '+stderr.getvalue().strip()) from error
        if any(digest(file)!=sha for file,sha in zip(authority,before)):raise ValueError('Video source or auxiliary changed')
        if any(digest(Path(asset['path']))!=asset['sha256'] for asset in font_assets):
            raise ValueError('Selected text font changed during rendering')
        result['auxiliaryFiles'].extend(asset for asset in font_assets if asset not in result['auxiliaryFiles'])
        info=summary(staged)
        if not info['video'] or not info['size_bytes']:raise ValueError('Original video/image export is empty')
        publish([staged],[destination])
    result.update({'outputInfo':{**info,'path':str(destination)},'originalReport':stdout.getvalue().strip(),
                   'diagnostics':stderr.getvalue().strip(),'artifacts':[{'path':destination.relative_to(paths.workspace).as_posix(),
                    'sha256':'sha256:'+digest(destination),'bytes':destination.stat().st_size,
                    'mediaType':(IMAGE|VIDEO)[destination.suffix.lower()]}]})
    return result
