"""Keep observed partial-frame failures outside the original denoise filters."""
import math
import json
from pathlib import Path


def audio_duration(original,files,infos):
    if files[0].suffix.lower()!='.aac':return float(infos[0]['duration_sec'])
    # Raw ADTS duration is a bitrate estimate; count actual decoded AAC samples.
    process=original['cmd_denoise'].__globals__['subprocess']
    result=process.run(['ffprobe','-v','error','-select_streams','a:0','-show_frames',
                        '-show_entries','frame=nb_samples','-of','json',str(files[0])],
                       capture_output=True,text=True,check=True)
    return sum(int(frame['nb_samples']) for frame in json.loads(result.stdout)['frames'])/int(infos[0]['sample_rate'])


def bind(original, request, files, infos):
    if request['mode']!='denoise':return None
    params = request.get('parameters',{})
    tier = params.get('tier',2)
    if tier==3 and original['_ensure_rnnoise_model'](params.get('model')):
        suffix=Path(request.get('outputPath') or files[0]).suffix.lower()
        duration=audio_duration(original,files,infos)
        if not math.isfinite(duration) or duration<=0:raise ValueError('Audio duration must be finite')
        run=original['_run_ffmpeg']
        def encoded(args, *, quiet=False):
            values=list(args);index=values.index('-af')+1
            # RNNoise's partial EOF frame produced NaNs and crashed LAME.
            values[index]='apad,'+values[index]+f',atrim=duration={duration}'
            if suffix=='.mp3':values=[*values[:-1],'-ar','48000',values[-1]]
            return run(values,quiet=quiet)
        original['cmd_denoise'].__globals__['_run_ffmpeg']=encoded
        return {'kind':'rnnoise_denoise_eof_boundary','audioDurationSeconds':duration,
                'encodingSampleRate':48000 if suffix=='.mp3' else None,
                'originalFilterChainPreserved':True,
                'reason':'Observed non-finite RNNoise partial EOF frame; pad and stop at input duration'}
    if infos[0]['codec']!='aac':return None
    if tier==1:return None
    if tier==3 and original['_ensure_rnnoise_model'](params.get('model')):return None
    stream = next(s for s in original['_probe'](files[0])['streams'] if s['codec_type']=='audio')
    duration = audio_duration(original,files,infos) if files[0].suffix.lower()=='.aac' else float(stream.get('duration') or infos[0]['duration_sec'])
    if not math.isfinite(duration) or duration<=0:raise ValueError('AAC audio duration must be finite')
    run = original['_run_ffmpeg']

    def padded(args, *, quiet=False):
        values = list(args)
        index = values.index('-af')+1
        if 'anlmdn=' in values[index]:
            # Keep original filters and sample rate; stop before their partial-frame EOF flush.
            values[index]='apad,'+values[index]+f',atrim=duration={duration}'
        return run(values,quiet=quiet)

    original['cmd_denoise'].__globals__['_run_ffmpeg']=padded
    return {'kind':'aac_denoise_eof_boundary','audioDurationSeconds':duration,
            'originalFilterChainPreserved':True,'sampleRatePreserved':True,
            'reason':'Observed AAC anlmdn final-frame crash; padding stops at original audio duration'}
