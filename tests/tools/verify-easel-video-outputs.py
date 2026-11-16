"""Independent pixels, timestamps, frequencies and bitstreams; no video implementation import."""
import argparse
import hashlib
import json
from pathlib import Path
import runpy
import subprocess

AUDIO=runpy.run_path(str(Path(__file__).with_name('verify-easel-audio-mix-outputs.py')))
MIME={'.mp4':'video/mp4','.jpg':'image/jpeg','.png':'image/png','.gif':'image/gif'}


def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def probe(path):return json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(path)]))


def frame(path,at=0):
    p=probe(path);stream=next(s for s in p['streams'] if s['codec_type']=='video')
    raw=subprocess.check_output(['ffmpeg','-v','error','-ss',str(at),'-i',str(path),'-frames:v','1',
                                 '-pix_fmt','rgb24','-f','rawvideo','pipe:1'])
    assert len(raw)==stream['width']*stream['height']*3,'No actual decoded frame'
    return raw,stream['width'],stream['height']


def color(path,at,channel):
    raw,_,_=frame(path,at);means=[sum(raw[i::3])/(len(raw)/3) for i in range(3)]
    assert means[channel]>90 and means[channel]>max(means[i] for i in range(3) if i!=channel)*1.8,(path,at,means)


def diff_box(before,after):
    a,w,h=before;b,wb,hb=after;assert (w,h)==(wb,hb)
    points=[(i//3%w,i//3//w) for i in range(0,len(a),3) if max(abs(a[i+j]-b[i+j]) for j in range(3))>45]
    assert len(points)>25,'No actual overlay'
    return sum(x for x,y in points)/len(points),sum(y for x,y in points)/len(points)


def position(before,after,name):
    x,y=diff_box(before,after);_,w,h=before
    if 'left' in name:assert x<w*.3
    elif 'right' in name:assert x>w*.7
    else:assert w*.35<x<w*.65
    if 'top' in name:assert y<h*.3
    elif 'bottom' in name:assert y>h*.7
    else:assert h*.35<y<h*.65


def bitstream(path,kind):
    return hashlib.sha256(subprocess.check_output(['ffmpeg','-v','error','-i',str(path),'-map','0:'+kind,
        '-c','copy','-f','h264' if kind=='v' else 'adts','pipe:1'])).hexdigest()


def verify(workspace):
    source=json.loads((workspace/'video-source.json').read_text());rows=json.loads((workspace/'video-results.json').read_text())['results']
    assert len(rows)==len(source['cases'])==42 and [r['key'] for r in rows]==[c['key'] for c in source['cases']]
    for file in source['sources']:assert sha(workspace/file['path'])==file['sha256']
    paths={};records=[]
    for case,row in zip(source['cases'],rows):
        request=case['request'];value=row['envelope']['value'];file=workspace/request['outputPath'];paths[case['key']]=file
        assert value['kind']=='video' and value['mode']==request['mode'] and value['status']=='passed'
        assert value['backend']['id']=='easel-video-ops' and value['backend']['capability']=='video.run'
        artifact=value['artifacts'][0];assert artifact['path']==request['outputPath']
        assert artifact['bytes']==file.stat().st_size>100 and artifact['sha256']=='sha256:'+sha(file)
        assert artifact['mediaType']==MIME[file.suffix] and value['originalReport'] and value['executedCommands']
        expected=request.get('inputPaths',[request['inputPath']])
        assert len(value['inputInfo'])==len(value['inputSha256'])==len(expected)
        for info,digest,name in zip(value['inputInfo'],value['inputSha256'],expected):
            assert Path(info['path']).resolve()==(workspace/name).resolve() and sha(workspace/name)==digest
        for auxiliary in value['auxiliaryFiles']:assert sha(Path(auxiliary['path']))==auxiliary['sha256']
        p=probe(file);stream=next(s for s in p['streams'] if s['codec_type']=='video')
        assert [stream['width'],stream['height']]==case['size'],case['key']
        assert value['outputInfo']['size_bytes']==file.stat().st_size
        if case['seconds'] is not None:
            duration=float(p['format']['duration']);assert abs(duration-case['seconds'])<.25,(case['key'],duration)
            assert abs(value['outputInfo']['duration_sec']-duration)<.001
        else:duration=None
        records.append({'key':case['key'],'path':artifact['path'],'sha256':artifact['sha256'],
                        'duration':duration,'size':case['size'],'codec':stream['codec_name']})
    base=workspace/'inputs/timeline.mp4'
    for key in ['cut-copy','cut-reencode']:
        color(paths[key],.2,0);color(paths[key],1.4,1)
    for key in ['concat-demuxer','concat-filter']:
        color(paths[key],.5,0);color(paths[key],2.5,1);color(paths[key],4.5,2)
    raw,_,_=frame(paths['concat-demuxer'],7);assert sum(raw[0::3])/len(raw)*3>180 and sum(raw[1::3])/len(raw)*3>180
    raw,_,_=frame(paths['concat-filter'],7);assert sum(raw[0::3])/len(raw)*3>100 and sum(raw[2::3])/len(raw)*3>100
    for key,times in [('speed-fast',[.5,1.5,2.5]),('speed-slow',[1,5,9]),('speed-silent',[.5,1.5,2.5])]:
        for at,channel in zip(times,[0,1,2]):color(paths[key],at,channel)
    assert not any(s['codec_type']=='audio' for s in probe(paths['speed-silent'])['streams'])
    for key in ['speed-fast','speed-slow','silence-cut','mute-cut']:
        values=AUDIO['decode'](paths[key]);start=1.35 if key=='speed-slow' else .35
        assert AUDIO['amplitude'](values,440,start,start+.2)>.03,key
    assert bitstream(paths['silence-none'],'v')==bitstream(workspace/'inputs/second.mp4','v')
    plain=frame(base,.8)
    for name in ['center','top','bottom','top-left','top-right','bottom-left','bottom-right']:
        position(plain,frame(paths['text-'+name],.8),name)
        before,w,h=frame(base,.2);after,_,_=frame(paths['text-'+name],.2)
        assert sum(abs(a-b) for a,b in zip(before,after))/len(before)<3,'Text outside requested time'
        position(plain,frame(paths['watermark-'+name],.8),name)
    position(plain,frame(paths['watermark-opacity'],.8),'center')
    opacity,_,_=frame(paths['watermark-opacity'],.8);opaque,_,_=frame(paths['watermark-center'],.8)
    index=((180//2)*320+320//2)*3;assert .35<opacity[index+1]/opaque[index+1]<.65
    for case in source['cases']:
        if case['key'].startswith('pad-') and case['key']!='pad-16-9':
            raw,_,_=frame(paths[case['key']],.5);assert sum(1 for i in range(0,len(raw),3) if max(raw[i:i+3])<10)>len(raw)/30
    raw,_,_=frame(paths['crop-9-16'],.5);assert sum(raw[0::3])/(len(raw)/3)>220
    color(paths['frame-jpg'],0,1);color(paths['frame-png'],0,2)
    color(paths['gif'],.2,0);color(paths['gif'],1.5,1)
    assert int(next(s for s in probe(paths['gif'])['streams'] if s['codec_type']=='video')['nb_frames'])>=8
    for key,source_name in [('bgm-voice','timeline.mp4'),('bgm-silent','silent.mp4')]:
        assert bitstream(paths[key],'v')==bitstream(workspace/'inputs'/source_name,'v')
        values=AUDIO['decode'](paths[key]);assert AUDIO['amplitude'](values,110,4.8,5.2)>.02,'BGM did not loop'
    for key in ['compress-crf','compress-bitrate']:
        for at,channel in [(1,0),(3,1),(5,2)]:color(paths[key],at,channel)
    assert paths['chain-aspect'].is_file() and paths['chain-compress'].is_file()
    return {'status':'passed','operations':42,'outputs':records,'sourcesUnchanged':True,
            'pixelsSignalsAndStreamsVerified':True,'naturalBusinessUseVerified':False}


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--workspace',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path);args=parser.parse_args()
    args.output.write_text(json.dumps(verify(args.workspace),indent=2)+'\n')
