"""Synthetic, spectrally distinct source tracks; no prepared mixed output."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import struct
import wave


def tone(path, frequency, seconds, amplitude, gated=False):
    rate = 44100
    values = []
    for index in range(round(seconds*rate)):
        at = index/rate
        active = not gated or 1<=at<2 or 3<=at<4
        values.append(round(amplitude*32767*math.sin(2*math.pi*frequency*at)) if active else 0)
    with wave.open(str(path),'wb') as audio:
        audio.setparams((1,2,rate,0,'NONE','not compressed'))
        audio.writeframes(struct.pack('<'+'h'*len(values),*values))


def fixtures(workspace):
    inputs = workspace/'inputs'
    inputs.mkdir(exist_ok=True)
    for name,freq,duration,amp,gated in [('voice',440,6,.32,True),('bgm',880,2,.2,False),
                                         ('effect',1760,.4,.12,False)]:
        tone(inputs/(name+'.wav'),freq,duration,amp,gated)
    voice, bgm, sfx = 'inputs/voice.wav','inputs/bgm.wav','inputs/effect.wav'
    base = {'voicePath':voice,'bgmPath':bgm}
    cases = []
    def add(key,fields,seconds=6,extension='wav'):
        request = {'operation':'audio.mix',**fields,'outputPath':f'outputs/mix/{key}.{extension}'}
        cases.append({'key':key,'request':request,'seconds':seconds})
    add('duck',base)
    add('no-duck',{**base,'parameters':{'noDuck':True}})
    add('loop-off',{**base,'parameters':{'bgmLoopOff':True,'noDuck':True}})
    effects = [{'path':sfx,'at':.5},{'path':sfx,'at':3.5}]
    add('timed-effects',{'voicePath':voice,'sfx':effects})
    add('default-effects',{'voicePath':voice,'sfx':[{'path':sfx}]})
    add('voice-only',{'voicePath':voice})
    add('bgm-only',{'bgmPath':bgm},2)
    add('sfx-only',{'sfx':[{'path':sfx,'at':.5},{'path':sfx,'at':2}]},2.4)
    add('full-mp3',{**base,'sfx':effects},extension='mp3')
    add('full-m4a',{**base,'sfx':effects},extension='m4a')
    add('duration-override',{**base,'parameters':{'duration':4}},4)
    add('gains',{**base,'parameters':{'noDuck':True,'voiceVolume':.5,'bgmVolume':.1}})
    add('bgm-effects',{'bgmPath':bgm,'sfx':[{'path':sfx,'at':3}]},3.4)
    add('bgm-extended',{'bgmPath':bgm,'parameters':{'duration':5,'bgmVolume':.5}},5)
    add('late-effect',{'voicePath':voice,'sfx':[{'path':sfx,'at':8}]})
    data = {'synthetic':True,'sources':[{'path':p.relative_to(workspace).as_posix(),
            'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(inputs.glob('*.wav'))],
            'cases':cases}
    (workspace/'mix-source.json').write_text(json.dumps(data,indent=2)+'\n')
    return data


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--workspace',required=True,type=Path)
    fixtures(parser.parse_args().workspace)
