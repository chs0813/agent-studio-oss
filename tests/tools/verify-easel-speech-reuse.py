"""Actual speech file identities and preserved waveform with added BGM."""
import hashlib
import json
import math
from pathlib import Path
import runpy

AUDIO=runpy.run_path(str(Path(__file__).with_name('verify-easel-audio-mix-outputs.py')))
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()


def verify(workspace):
    rows=json.loads((workspace/'tts-reuse.json').read_text())['results']
    assert [r['key'] for r in rows]==['normalized','mix']
    base=workspace/'outputs/speech/baseline.mp3';normalized=workspace/'outputs/speech-reuse/normalized.wav';mix=workspace/'outputs/speech-reuse/mix.wav'
    for row,file,inputs in zip(rows,[normalized,mix],[[base],[normalized,workspace/'inputs/bgm.wav']]):
        value=row['envelope']['value'];assert value['status']=='passed' and len(value['artifacts'])==1
        assert value['inputSha256']==[sha(p) for p in inputs]
        for info,path in zip(value['inputInfo'],inputs):assert Path(info['file']).resolve()==path.resolve()
        artifact=value['artifacts'][0];assert artifact['path']==file.relative_to(workspace).as_posix()
        assert artifact['sha256']=='sha256:'+sha(file) and artifact['bytes']==file.stat().st_size and artifact['mediaType']=='audio/wav'
        assert value['outputInfo']['codec']=='pcm_s16le' and value['backend']['capability'] in {'audio.run','audio.mix'}
    a,b,c=[AUDIO['decode'](file) for file in [base,normalized,mix]]
    assert max(len(a),len(b),len(c))-min(len(a),len(b),len(c))<=8,'Speech duration not preserved'
    def rms(values):return math.sqrt(sum(v*v for v in values)/len(values))
    def correlation(left,right):
        # Exclude original mixer final fade while retaining both spoken sentences.
        left=left[2400:28000];right=right[2400:28000]
        return sum(x*y for x,y in zip(left,right))/math.sqrt(sum(x*x for x in left)*sum(y*y for y in right))
    normalized_corr=correlation(a,b);mix_corr=correlation(b,c)
    assert normalized_corr>.95 and mix_corr>.95,'Actual generated speech was not reused'
    gain=rms(b)/rms(a);assert gain>1.3,'This fixture was not actually normalized'
    bgm_gain=AUDIO['amplitude'](c,110,3,3.4)-AUDIO['amplitude'](b,110,3,3.4)
    assert bgm_gain>.02,'Actual BGM was not added to the speech'
    return {'status':'passed','normalizedCorrelation':normalized_corr,'mixedCorrelation':mix_corr,
            'normalizedRmsGain':gain,'added110HzAmplitude':bgm_gain,'actualInputHashesVerified':True}
