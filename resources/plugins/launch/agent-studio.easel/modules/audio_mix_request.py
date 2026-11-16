"""Map workspace-owned track and timing data to the original audio_mix argparse flags."""
import math

from audio_operation_request import AUDIO, output

NUMBERS={'voiceVolume':'voice-volume','bgmVolume':'bgm-volume','sfxVolume':'sfx-volume','duration':'duration'}
FLAGS={'bgmLoopOff':'bgm-loop-off','noDuck':'no-duck'}


def finite(value,name,positive=False):
    if type(value) not in {int,float} or not math.isfinite(value) or value<0 or (positive and value==0):
        raise ValueError(name+' must be finite '+('positive' if positive else 'nonnegative')+' numeric data')
    return value


def prepare(paths,request):
    args=[];files=[]
    def track(name,flag):
        if not isinstance(name,str) or not name:raise ValueError('Provide a workspace audio track path')
        path=paths.workspace_file(name)
        if not path.is_file() or path.suffix.lower() not in AUDIO:raise ValueError('Provide a supported audio track')
        files.append(path);args.extend([flag,str(path)])
    for name,flag in [('voicePath','--voice'),('bgmPath','--bgm')]:
        if name in request:track(request[name],flag)
    sfx=request.get('sfx',[])
    if not isinstance(sfx,list):raise ValueError('SFX must be an array of path and optional at seconds')
    for effect in sfx:
        if not isinstance(effect,dict) or set(effect)-{'path','at'}:raise ValueError('Use original SFX path/time fields')
        track(effect.get('path'),'--sfx')
        args.extend(['--sfx-at',str(finite(effect.get('at',0),'SFX time'))])
    if not files:raise ValueError('Provide voice, BGM or at least one SFX')
    parameters=request.get('parameters',{})
    if not isinstance(parameters,dict) or set(parameters)-(NUMBERS.keys()|FLAGS.keys()):
        raise ValueError('Use original audio-mix parameters')
    for name,value in parameters.items():
        if name in FLAGS:
            if type(value) is not bool:raise ValueError('Audio-mix flags must be boolean')
            if value:args.append('--'+FLAGS[name])
        else:args.extend(['--'+NUMBERS[name],str(finite(value,name,name=='duration'))])
    destination=output(paths,'mix',request,files[0])
    if destination.suffix.lower() not in {'.wav','.mp3','.m4a'}:
        raise ValueError('Use original audio-mix wav/mp3/m4a export formats')
    return files,args,destination
