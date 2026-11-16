"""Use the original argparse contract rather than duplicating its option definitions."""
import argparse
import math
from pathlib import Path
import re

from audio_operation_request import VIDEO
from content_paths import component,inside

IMAGE={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.gif':'image/gif'}


def seconds(value):
    if type(value) not in {int,float,str} or not re.fullmatch(r'\d+(?:\.\d+)?|\d+:\d+(?::\d+)?(?:\.\d+)?',str(value)):
        raise ValueError('Use nonnegative original video seconds or timestamps')
    total=0.0
    for part in str(value).split(':'):total=total*60+float(part)
    if not math.isfinite(total):raise ValueError('Video time must be finite')
    return total


def prepare(paths,request,original):
    sub=next(a for a in original['build_parser']()._actions if isinstance(a,argparse._SubParsersAction))
    mode=request.get('mode')
    if mode not in sub.choices:raise ValueError('Choose an original video operation')
    names=request.get('inputPaths') if mode=='concat' else [request.get('inputPath')]
    if not isinstance(names,list) or len(names)<(2 if mode=='concat' else 1):raise ValueError('Provide original workspace video inputs')
    files=[paths.workspace_file(n) for n in names]
    if any(not p.is_file() or p.suffix.lower() not in VIDEO for p in files):raise ValueError('Use supported workspace video files')
    args=[mode,'-i',*map(str,files)] if mode=='concat' else [mode,'-i',str(files[0])]
    actions={a.dest.split('_')[0]+''.join(p.title() for p in a.dest.split('_')[1:]):a
             for a in sub.choices[mode]._actions if a.dest not in {'input','inputs','output','help'}}
    values=request.get('parameters',{})
    if not isinstance(values,dict) or set(values)-actions.keys():raise ValueError('Use original parameters for this video mode')
    aux=[]
    for name,value in values.items():
        action=actions[name];flag=next(o for o in action.option_strings if o.startswith('--'))
        if isinstance(action,argparse._StoreTrueAction):
            if type(value) is not bool:raise ValueError('Video flags must be boolean')
            if value:args.append(flag)
            continue
        if action.type in {int,float}:
            if type(value) not in ({int} if action.type is int else {int,float}) or not math.isfinite(value):
                raise ValueError('Video numeric parameters must be finite and correctly typed')
        elif name in {'start','end','duration','time'}:seconds(value)
        elif not isinstance(value,str) or not value:raise ValueError('Original video parameter must be text')
        if action.choices and value not in action.choices:raise ValueError('Invalid original video option')
        if name in {'width','height','fps','fontsize','factor','minSilence','duration'} and (seconds(value) if name=='duration' else float(value))<=0:
            raise ValueError('Video dimensions, rates and duration must be positive')
        if name in {'pad','margin','boxborderw','voiceVolume','musicVolume'} and value<0:raise ValueError('Video parameter must be nonnegative')
        if name=='opacity' and not 0<=value<=1:raise ValueError('Watermark opacity must be between zero and one')
        if name in {'color','boxcolor','padcolor'} and not re.fullmatch(r'[A-Za-z0-9_#]+(?:@(?:0(?:\.\d+)?|1(?:\.0+)?))?',value):
            raise ValueError('Use a named or hex original video color')
        if name in {'music','logo','font'}:
            file=paths.workspace_file(value)
            if not file.is_file():raise ValueError('Provide an existing workspace auxiliary file')
            aux.append(file);value=str(file)
        args.extend([flag,str(value)])
    if mode in {'cut','gif'}:
        if 'end' in values and 'duration' in values:raise ValueError('Choose end or duration')
        if 'end' in values and seconds(values['end'])<=seconds(values.get('start',0)):raise ValueError('Video end must follow start')
    # cmd_cut places -to after the seek; pass the original duration flag to honor absolute end.
    if mode=='cut' and 'end' in values:
        index=args.index('--end');args[index:index+2]=['--duration',str(seconds(values['end'])-seconds(values.get('start',0)))]
    if mode=='info':return files,aux,args,None
    extension='.jpg' if mode=='frame' else '.gif' if mode=='gif' else '.mp4'
    name=request.get('outputPath')
    if name is None:name=f'outputs/{component(request.get("topic",files[0].stem))}/{component(files[0].stem)}-{mode}{extension}'
    if not isinstance(name,str) or Path(name).is_absolute() or Path(name).parts[:1]!=('outputs',):raise ValueError('Export video under workspace outputs')
    destination=inside(inside(paths.workspace,paths.workspace/'outputs'),paths.workspace/name)
    allowed={'.jpg','.jpeg','.png'} if mode=='frame' else {'.gif'} if mode=='gif' else VIDEO
    if destination.suffix.lower() not in allowed:raise ValueError('Use an original output format for this video mode')
    if destination.exists() or destination.is_symlink():raise ValueError('Video output already exists')
    return files,aux,args,destination
