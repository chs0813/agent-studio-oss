"""Public synthetic speech requests; no paid provider or real user text."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

TEXT='这是合成测试旁白。让每个模块都能自由更换。'


def fixtures(workspace):
    workspace.mkdir(parents=True,exist_ok=True);inputs=workspace/'inputs';inputs.mkdir(exist_ok=True)
    (inputs/'script.txt').write_text(TEXT,encoding='utf-8')
    (inputs/'long-script.txt').write_text(TEXT+'\n第二句继续测试，字幕要与实际语音对应。',encoding='utf-8')
    subprocess.run(['ffmpeg','-v','error','-y','-f','lavfi','-i','sine=frequency=110:duration=2:sample_rate=44100',
                    str(inputs/'bgm.wav')],check=True)
    cases=[]
    for key,parameters,text_file,extension in [
        ('baseline',{},None,'mp3'),('fast',{'rate':'+50%'},None,'mp3'),
        ('slow',{'rate':'-25%'},None,'mp3'),('quiet',{'volume':'-50%'},None,'mp3'),
        ('high-pitch',{'pitch':'+50Hz'},None,'mp3'),('male',{'voice':'zh-CN-YunxiNeural'},None,'mp3'),
        ('taiwan-wav',{'voice':'zh-TW-HsiaoChenNeural','format':'wav'},'inputs/script.txt','wav'),
        ('hk-m4a',{'voice':'zh-HK-HiuMaanNeural','format':'m4a'},'inputs/script.txt','m4a'),
        ('auto',{'engine':'auto'},None,'mp3'),('long-file',{},'inputs/long-script.txt','mp3')]:
        request={'operation':'tts.run','mode':'speak','outputPath':f'outputs/speech/{key}.{extension}',
            'subtitlePath':f'outputs/speech/{key}.srt',
            'parameters':{'engine':'edge','voice':'zh-CN-XiaoxiaoNeural',**parameters}}
        request.update({'textPath':text_file} if text_file else {'text':TEXT})
        cases.append({'key':key,'request':request,'text':(workspace/text_file).read_text() if text_file else TEXT})
    sources=[{'path':p.relative_to(workspace).as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(inputs.iterdir())]
    value={'kind':'synthetic_speech','cases':cases,'sources':sources,'paidClosedProvidersVerified':False}
    (workspace/'tts-source.json').write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n')
    return value


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--workspace',required=True,type=Path);fixtures(p.parse_args().workspace)
