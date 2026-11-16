"""Small synthetic timelines and original-script requests; no prepared final exports."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import shutil
import struct
import subprocess
import wave

POSITIONS=['center','top','bottom','top-left','top-right','bottom-left','bottom-right']


def run(*args):subprocess.run(['ffmpeg','-y','-v','error',*args],check=True)


def fixtures(workspace):
    inputs=workspace/'inputs';inputs.mkdir(exist_ok=True)
    for name,seconds,hz,gated in [('voice',6,440,True),('bgm',2,110,False)]:
        values=[round(.24*32767*math.sin(2*math.pi*hz*i/44100))
                if not gated or .5<=i/44100<1.5 or 3.5<=i/44100<4.5 else 0 for i in range(seconds*44100)]
        with wave.open(str(inputs/(name+'.wav')),'wb') as audio:
            audio.setparams((1,2,44100,0,'NONE','not compressed'))
            audio.writeframes(struct.pack('<'+'h'*len(values),*values))
    colors=[]
    for color in ['red','green','blue']:colors.extend(['-f','lavfi','-i',f'color=c={color}:s=320x180:r=10:d=2'])
    run(*colors,'-i',str(inputs/'voice.wav'),'-filter_complex','[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]',
        '-map','[v]','-map','3:a','-c:v','libx264','-preset','ultrafast','-crf','18','-g','10',
        '-pix_fmt','yuv420p','-c:a','aac',str(inputs/'timeline.mp4'))
    for name,size,fps,color in [('second','320x180',10,'yellow'),('different','160x160',24,'magenta')]:
        run('-f','lavfi','-i',f'color=c={color}:s={size}:r={fps}:d=2','-f','lavfi','-i','sine=frequency=880:duration=2',
            '-c:v','libx264','-preset','ultrafast','-crf','18','-g',str(fps),'-pix_fmt','yuv420p','-c:a','aac',str(inputs/(name+'.mp4')))
    run('-i',str(inputs/'timeline.mp4'),'-c:v','copy','-an',str(inputs/'silent.mp4'))
    run('-f','lavfi','-i','color=c=yellow:s=24x16','-frames:v','1',str(inputs/'logo.png'))
    font=Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules/vendor/skills/video-production/vendor/video-pipeline-sdk/assets/fonts/MaShanZheng-Regular.ttf'
    shutil.copyfile(font,inputs/'font.ttf')
    cases=[]
    def add(key,mode,parameters=None,source='inputs/timeline.mp4',extension='mp4',seconds=6,size=(320,180),extra=None):
        request={'operation':'video.run','mode':mode,'inputPath':source,'outputPath':f'outputs/video/{key}.{extension}',
                 'parameters':parameters or {}}
        if mode not in {'info','frame','gif','bgm'}:request['parameters'].setdefault('preset','ultrafast')
        if extra:request.update(extra)
        cases.append({'key':key,'request':request,'seconds':seconds,'size':list(size)})
    add('cut-copy','cut',{'start':1,'duration':2},seconds=2)
    add('cut-reencode','cut',{'start':1,'end':3,'reencode':True},seconds=2)
    add('concat-demuxer','concat',{'mode':'demuxer'},seconds=8,
        extra={'inputPaths':['inputs/timeline.mp4','inputs/second.mp4']})
    add('concat-filter','concat',{'mode':'filter','width':320,'height':180,'fps':10},seconds=8,
        extra={'inputPaths':['inputs/timeline.mp4','inputs/different.mp4']})
    add('speed-fast','speed',{'factor':2},seconds=3)
    add('speed-slow','speed',{'factor':.5},seconds=12)
    add('speed-silent','speed',{'factor':2},source='inputs/silent.mp4',seconds=3)
    for key,mode in [('silence-cut','silence-cut'),('mute-cut','mute-cut')]:
        add(key,mode,{'noise':-30,'minSilence':.3,'pad':0},seconds=2)
    add('silence-none','silence-cut',source='inputs/second.mp4',seconds=2)
    for position in POSITIONS:
        add('text-'+position,'text',{'text':'测试','position':position,'fontsize':24,'font':'inputs/font.ttf',
            'margin':8,'start':.5,'end':1.5,'box':position=='center','boxborderw':2})
    ratios={'16:9':(160,90),'9:16':(90,160),'1:1':(120,120),'4:3':(160,120),
            '3:4':(120,160),'4:5':(120,150),'21:9':(140,60)}
    for ratio,size in ratios.items():add('pad-'+ratio.replace(':','-'),'aspect',{'ratio':ratio,'mode':'pad','width':size[0]},size=size)
    add('crop-9-16','aspect',{'ratio':'9:16','mode':'crop','width':90},size=(90,160))
    add('frame-jpg','frame',{'time':2.5,'width':160},extension='jpg',seconds=None,size=(160,90))
    add('frame-png','frame',{'time':4.5},extension='png',seconds=None)
    add('gif','gif',{'start':1,'duration':2,'fps':5,'width':160},extension='gif',seconds=2,size=(160,90))
    add('compress-crf','compress',{'crf':30,'scale':160},size=(160,90))
    add('compress-bitrate','compress',{'bitrate':'128k','scale':160,'audioBitrate':'96k'},size=(160,90))
    add('bgm-voice','bgm',{'music':'inputs/bgm.wav','voiceVolume':1,'musicVolume':.3})
    add('bgm-silent','bgm',{'music':'inputs/bgm.wav','musicVolume':.3},source='inputs/silent.mp4')
    for position in POSITIONS:
        add('watermark-'+position,'watermark',{'logo':'inputs/logo.png','position':position,'width':24,'margin':8})
    add('watermark-opacity','watermark',{'logo':'inputs/logo.png','position':'center','width':24,'opacity':.5})
    add('chain-aspect','aspect',{'ratio':'9:16','mode':'pad','width':90},source='outputs/video/cut-reencode.mp4',seconds=2,size=(90,160))
    add('chain-compress','compress',{'scale':90,'crf':26},source='outputs/video/chain-aspect.mp4',seconds=2,size=(90,160))
    assert len(cases)==42,len(cases)
    data={'synthetic':True,'sources':[{'path':p.relative_to(workspace).as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
           for p in sorted(inputs.iterdir())],'cases':cases}
    (workspace/'video-source.json').write_text(json.dumps(data,indent=2)+'\n');return data


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--workspace',required=True,type=Path)
    fixtures(parser.parse_args().workspace)
