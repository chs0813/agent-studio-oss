"""Independent decoded spectral/time checks; does not import the mix implementation."""
import argparse
import array
import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys

MIME={'.wav':'audio/wav','.mp3':'audio/mpeg','.m4a':'audio/mp4'}
CODEC={'.wav':'pcm_s16le','.mp3':'mp3','.m4a':'aac'}


def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def decode(path):
    raw=subprocess.check_output(['ffmpeg','-v','error','-i',str(path),'-f','f32le','-ac','1',
                                  '-ar','8000','pipe:1'])
    values=array.array('f');values.frombytes(raw)
    if sys.byteorder!='little':values.byteswap()
    assert all(math.isfinite(x) for x in values),'Nonfinite decoded signal'
    return values


def amplitude(values,frequency,start,end):
    segment=values[round(start*8000):round(end*8000)]
    assert len(segment)>100
    sine=sum(x*math.sin(2*math.pi*frequency*i/8000) for i,x in enumerate(segment))
    cosine=sum(x*math.cos(2*math.pi*frequency*i/8000) for i,x in enumerate(segment))
    return 2*math.hypot(sine,cosine)/len(segment)


def verify(workspace):
    source=json.loads((workspace/'mix-source.json').read_text())
    results=json.loads((workspace/'mix-results.json').read_text())['results']
    assert len(results)==len(source['cases'])==15
    assert [r['key'] for r in results]==[c['key'] for c in source['cases']]
    for item in source['sources']:assert digest(workspace/item['path'])==item['sha256']
    signals={};outputs=[]
    for case,row in zip(source['cases'],results):
        envelope=row['envelope'];value=envelope['value'];request=case['request']
        assert value['kind']=='audio_mix' and value['status']=='passed'
        artifact=value['artifacts'][0];path=workspace/request['outputPath']
        assert artifact['path']==request['outputPath'] and artifact['bytes']==path.stat().st_size>100
        assert artifact['sha256']=='sha256:'+digest(path) and artifact['mediaType']==MIME[path.suffix]
        assert value['executedCommands'] and 'ffmpeg' in value['executedCommands'][0][0]
        tracks=[request[k] for k in ['voicePath','bgmPath'] if k in request]
        tracks.extend(effect['path'] for effect in request.get('sfx',[]))
        assert value['trackCount']==len(tracks) and f"({len(tracks)} 轨 /" in value['originalReport']
        assert value['ducking']==bool(request.get('voicePath') and request.get('bgmPath') and not request.get('parameters',{}).get('noDuck'))
        assert value['backend']['id']=='easel-audio-mix' and value['backend']['capability']=='audio.mix'
        assert len(value['inputInfo'])==len(value['inputSha256'])==len(tracks)
        assert [Path(info['file']).resolve() for info in value['inputInfo']]==[(workspace/p).resolve() for p in tracks]
        for info,sha in zip(value['inputInfo'],value['inputSha256']):assert digest(Path(info['file']))==sha
        probe=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams',
                                                   '-show_format','-of','json',str(path)]))
        stream=next(s for s in probe['streams'] if s['codec_type']=='audio')
        assert stream['codec_name']==CODEC[path.suffix] and stream['sample_rate']=='44100'
        assert abs(float(probe['format']['duration'])-case['seconds'])<.08,(case['key'],probe['format']['duration'])
        assert value['outputInfo']['size_bytes']==path.stat().st_size
        assert abs(value['outputInfo']['duration_sec']-float(probe['format']['duration']))<.001
        decoded=decode(path);assert abs(len(decoded)/8000-case['seconds'])<.08
        assert max(map(abs,decoded))>.005,'Silent replacement'
        signals[case['key']]=decoded
        outputs.append({'key':case['key'],'path':artifact['path'],'sha256':artifact['sha256'],
                        'decodedSeconds':len(decoded)/8000,'codec':stream['codec_name']})
    a=lambda key,hz,start,end:amplitude(signals[key],hz,start,end)
    duck_ratio=a('duck',880,1.3,1.7)/a('duck',880,.3,.7)
    no_duck_ratio=a('no-duck',880,1.3,1.7)/a('no-duck',880,.3,.7)
    assert duck_ratio<.4 and no_duck_ratio>.9,(duck_ratio,no_duck_ratio)
    assert a('no-duck',880,4.3,4.7)>.04,'BGM failed to loop'
    assert a('loop-off',880,3.3,3.7)<.001,'Loop-off still loops'
    for at in [.5,3.5]:assert a('timed-effects',1760,at+.08,at+.25)>.09
    assert a('timed-effects',1760,.1,.3)<.001 and a('timed-effects',1760,2.5,2.8)<.001
    assert a('default-effects',1760,.08,.25)>.09
    assert a('voice-only',440,1.3,1.7)>.30 and a('voice-only',880,1.3,1.7)<.001
    assert a('bgm-only',880,1.8,1.95)<a('bgm-only',880,.3,.7)*.35,'Missing final fade'
    assert a('sfx-only',1760,.1,.3)<.001 and a('sfx-only',1760,.6,.8)>.09
    assert a('sfx-only',1760,1.1,1.3)<.001 and a('sfx-only',1760,2.05,2.2)>.03
    # The second effect overlaps the original final fade: expected mean gain (2.4-2.125)/0.6.
    assert .4<a('sfx-only',1760,2.05,2.2)/a('sfx-only',1760,.6,.8)<.5
    for key in ['full-mp3','full-m4a']:
        assert a(key,440,1.3,1.7)>.29 and a(key,1760,.6,.8)>.08
        assert a(key,880,1.3,1.7)<a(key,880,.3,.45)*.4
    assert abs(a('gains',440,1.3,1.7)/a('no-duck',440,1.3,1.7)-.5)<.03
    assert abs(a('gains',880,.3,.7)/a('no-duck',880,.3,.7)-.4)<.03
    assert a('bgm-effects',880,2.3,2.7)>.04 and a('bgm-effects',1760,3.05,3.15)>.02
    assert a('bgm-extended',880,3.1,3.4)>.09
    assert a('late-effect',1760,4.3,4.7)<.001,'Late effect escaped voice duration'
    return {'status':'passed','operations':15,'outputs':outputs,'sourcesUnchanged':True,
            'duckRatio':duck_ratio,'noDuckRatio':no_duck_ratio,'naturalSpeechQualityVerified':False}


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--workspace',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path);args=parser.parse_args()
    args.output.write_text(json.dumps(verify(args.workspace),indent=2)+'\n')
