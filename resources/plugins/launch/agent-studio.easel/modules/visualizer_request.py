"""Workspace fields for the original audio_viz cmd_render namespace."""
from pathlib import Path
import re
from speech_operation_request import destination
from content_paths import component


def prepare(paths,request):
    if request.get('mode') not in {'render','selftest'}:raise ValueError('Choose original render or selftest')
    if request['mode']=='selftest':
        if set(request)-{'operation','mode'}:raise ValueError('Selftest takes no rendering fields')
        return None
    if set(request)-{'operation','mode','visualization','size','inputPath','outputPath','topic','coverPath','backgroundPath','fontPath','parameters'}:
        raise ValueError('Use original visualizer fields')
    size=request.get('size')
    if not isinstance(size,str) or not re.fullmatch(r'[1-9]\d*x[1-9]\d*',size):raise ValueError('Explicit confirmed size WxH is required')
    if any(int(n)%2 for n in size.split('x')):raise ValueError('Original yuv420 video dimensions must be even')
    mode=request.get('visualization','cqt')
    if mode not in {'cqt','waves','bars','spectrum'}:raise ValueError('Use an original visualization mode')
    source=paths.workspace_file(request.get('inputPath'));topic=component(request.get('topic',source.stem))
    output=destination(paths,request.get('outputPath',f'outputs/{topic}/{topic}-viz.mp4'),{'.mp4'})
    params=request.get('parameters',{})
    if not isinstance(params,dict) or set(params)-{'color','waveColor','title'}:raise ValueError('Use original color/waveColor/title parameters')
    color=re.compile(r'(?:[A-Za-z]+|(?:0x|#)?[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)(?:@(?:0(?:\.\d+)?|1(?:\.0+)?))?')
    for name in ['color','waveColor']:
        value=params.get(name)
        if value is not None and (not isinstance(value,str) or not all(color.fullmatch(c) for c in value.split('|')) or (name=='color' and '|' in value)):
            raise ValueError('Use literal original colors without filter syntax')
    title=params.get('title')
    if title is not None and (not isinstance(title,str) or '\x00' in title):raise ValueError('Original title must be text')
    auxiliary={key:paths.workspace_file(request[key]) for key in ['coverPath','backgroundPath','fontPath'] if key in request}
    return source,output,mode,size,params,auxiliary
