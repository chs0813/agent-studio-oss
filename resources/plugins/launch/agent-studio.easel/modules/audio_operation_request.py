"""Translate workspace-owned JSON audio parameters into the original argparse contract."""
import math
from pathlib import Path
import re

from content_paths import component, inside

MODES = {'info','trim','convert','normalize','extract','concat','fade','speed','denoise'}
AUDIO = {'.wav':'audio/wav','.mp3':'audio/mpeg','.m4a':'audio/mp4',
         '.aac':'audio/aac','.flac':'audio/flac'}
VIDEO = {'.mp4':'video/mp4','.mkv':'video/x-matroska','.mov':'video/quicktime'}
PARAMETERS = {'info':{'raw'},'trim':{'start','end','duration'},
              'convert':{'bitrate','sampleRate','channels'},
              'normalize':{'i','tp','lra','bitrate'},'extract':{'copy','bitrate'},
              'concat':{'bitrate'},'fade':{'fadeIn','fadeOut'},
              'speed':{'factor'},'denoise':{'tier','mix','model'}}
FLAGS = {'sampleRate':'sample-rate','fadeIn':'fade-in','fadeOut':'fade-out'}


def parameters(paths, mode, request):
    values = request.get('parameters',{})
    if not isinstance(values,dict) or set(values)-PARAMETERS[mode]:
        raise ValueError('Use original parameters for the selected audio mode')
    if mode=='trim' and 'end' in values and 'duration' in values:
        raise ValueError('Choose trim end or duration')
    if mode=='speed' and 'factor' not in values:
        raise ValueError('Speed factor is required')
    result = []
    for name,value in values.items():
        if name in {'raw','copy'}:
            if type(value) is not bool:raise ValueError('Audio flags must be boolean')
            if value:result.append('--'+name)
            continue
        if name in {'sampleRate','channels','tier'}:
            if type(value) is not int or value<=0 or (name=='tier' and value not in {1,2,3}):
                raise ValueError('Invalid original integer audio parameter')
        elif name in {'i','tp','lra','fadeIn','fadeOut','factor','mix'}:
            if type(value) not in {int,float} or not math.isfinite(value):
                raise ValueError('Audio parameter must be finite numeric data')
            if name=='factor' and value<=0:raise ValueError('Speed factor must be positive')
            if name in {'fadeIn','fadeOut'} and value<0:raise ValueError('Fade seconds must be nonnegative')
            if name=='mix' and not 0<=value<=1:raise ValueError('Mix must be between zero and one')
        elif name in {'start','end','duration'}:
            if (type(value) not in {str,int,float} or isinstance(value,bool)
                    or not re.fullmatch(r'\d+(?:\.\d+)?|\d+:\d+:\d+(?:\.\d+)?',str(value))):
                raise ValueError('Use original positive audio timestamp or seconds')
        elif name=='bitrate':
            if not isinstance(value,str) or not re.fullmatch(r'\d+(?:\.\d+)?[kKmM]?',value):
                raise ValueError('Use an original numeric audio bitrate')
        elif name=='model':
            if not isinstance(value,str) or not value:raise ValueError('Model path is required')
            value = str(inside(paths.workspace,paths.workspace/value))
        result.extend(['--'+FLAGS.get(name,name),str(value)])
    return result


def inputs(paths, mode, request):
    names = request.get('inputPaths') if mode=='concat' else [request.get('inputPath')]
    if not isinstance(names,list) or len(names)<(2 if mode=='concat' else 1):
        raise ValueError('Provide original workspace audio input files')
    files = [paths.workspace_file(name) for name in names]
    if any(not p.is_file() or p.suffix.lower() not in AUDIO|VIDEO for p in files):
        raise ValueError('Use original supported audio/video files in the execution workspace')
    return files


def output(paths, mode, request, source):
    extension = source.suffix.lower() if mode=='denoise' and source.suffix.lower() in VIDEO else (
        '.mp3' if mode=='convert' else '.m4a' if mode=='extract' else '.wav')
    name = request.get('outputPath')
    if name is None:
        name = f'outputs/{component(request.get("topic",source.stem))}/{component(source.stem)}-{mode}{extension}'
    if not isinstance(name,str) or Path(name).is_absolute() or Path(name).parts[:1]!=('outputs',):
        raise ValueError('Write audio exports under workspace outputs')
    root = inside(paths.workspace,paths.workspace/'outputs')
    path = inside(root,paths.workspace/name)
    if path.suffix.lower() not in AUDIO and not (mode=='denoise' and source.suffix.lower() in VIDEO
                                               and path.suffix.lower() in VIDEO):
        raise ValueError('Use an original audio export format; video is preserved only for denoise')
    if path.exists() or path.is_symlink():raise ValueError('Audio output already exists')
    return path
