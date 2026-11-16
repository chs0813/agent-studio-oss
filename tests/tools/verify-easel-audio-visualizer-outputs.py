"""Decode actual frames/audio independently of the adapter metadata and graph."""
import argparse,hashlib,json,math,runpy,statistics,subprocess
from pathlib import Path
AUDIO=runpy.run_path(str(Path(__file__).with_name('verify-easel-audio-mix-outputs.py')))
VIDEO=runpy.run_path(str(Path(__file__).with_name('verify-easel-video-outputs.py')))
sha=lambda f:hashlib.sha256(f.read_bytes()).hexdigest()


def correlation(a,b):
 n=min(len(a),len(b));a=a[800:n-800];b=b[800:n-800]
 return sum(x*y for x,y in zip(a,b))/math.sqrt(sum(x*x for x in a)*sum(y*y for y in b))


def pixels(frame,box):
 raw,w,h=frame;x0,y0,x1,y1=map(int,box)
 return [tuple(raw[(y*w+x)*3:(y*w+x)*3+3]) for y in range(y0,y1) for x in range(x0,x1)]


def verify(workspace,require_reuse=False):
 source=json.loads((workspace/'visualizer-source.json').read_text());rows=json.loads((workspace/'visualizer-results.json').read_text())['results']
 assert len(rows)==len(source['cases'])==15 and [r['key'] for r in rows]==[c['key'] for c in source['cases']]
 for item in source['sources']:assert sha(workspace/item['path'])==item['sha256']
 measured=[];frames={}
 for case,row in zip(source['cases'],rows):
  req=case['request'];value=row['envelope']['value'];input=workspace/req['inputPath'];out=workspace/req['outputPath']
  assert value['kind']=='audio_visualizer' and value['status']=='passed' and value['visualization']==req['visualization']
  assert value['backend']['id']=='easel-audio-viz' and value['backend']['capability']=='audio.visualize'
  assert value['inputSha256']==sha(input) and Path(value['inputInfo']['file']).resolve()==input.resolve()
  art=value['artifacts'][0];assert len(value['artifacts'])==1 and art['path']==req['outputPath'] and art['mediaType']=='video/mp4'
  assert art['sha256']=='sha256:'+sha(out) and art['bytes']==out.stat().st_size>1000
  probe=VIDEO['probe'](out);original=VIDEO['probe'](input);video=next(s for s in probe['streams'] if s['codec_type']=='video');audio=next(s for s in probe['streams'] if s['codec_type']=='audio');src=next(s for s in original['streams'] if s['codec_type']=='audio')
  width,height=map(int,req['size'].split('x'));assert (video['width'],video['height'])==(width,height)
  assert video['codec_name']=='h264' and video['pix_fmt']=='yuv420p' and audio['codec_name']=='aac'
  assert audio['sample_rate']==src['sample_rate'] and audio['channels']==src['channels'],'Original sound format lost'
  duration=float(probe['format']['duration']);assert abs(duration-float(original['format']['duration']))<.12,'Input audio duration not preserved'
  assert value['outputInfo']['size_bytes']==out.stat().st_size and abs(value['outputInfo']['duration_sec']-duration)<.001
  a,b=AUDIO['decode'](input),AUDIO['decode'](out);corr=correlation(a,b);assert corr>.97,'Original audio was not embedded'
  f=VIDEO['frame'](out,.45);g=VIDEO['frame'](out,3.45);frames[case['key']]=f
  diff=sum(abs(x-y) for x,y in zip(f[0],g[0]))/len(f[0]);assert diff>.25,'Static picture is not audio visualization'
  measured.append({'key':case['key'],'duration':duration,'size':req['size'],'sampleRate':int(audio['sample_rate']),'channels':audio['channels'],'audioCorrelation':corr,'actualFrameChange':diff})
 # This fixture separates full-width wave lines, sparse frequency bars,
 # low-frequency scrolling spectra and CQT note markers across both dimensions.
 for orientation in ['landscape','portrait']:
  for mode in ['waves','bars','spectrum','cqt']:
   case=next(c for c in source['cases'] if c['key']==mode+'-'+orientation)
   raw,w,h=VIDEO['frame'](workspace/case['request']['outputPath'],3.45)
   bright=[(i//3%w,i//3//w,tuple(raw[i:i+3])) for i in range(0,len(raw),3) if max(raw[i:i+3])>100]
   assert len(bright)>100,'No actual visualization signal'
   cyan=[(x,y) for x,y,(r,g,b) in bright if r<70 and g>100 and b>100]
   cols=len({x for x,y in cyan})/w
   if mode=='waves':assert cols>.85 and max(y for x,y,p in bright)<h*.9,'Not requested wave-line geometry'
   elif mode=='bars':assert 0<cols<.25 and max(y for x,y,p in bright)>h*.93,'Not requested sparse frequency bars'
   elif mode=='spectrum':assert min(y for x,y,p in bright)>h*.9 and max(y for x,y,p in bright)>=h-2,'Not requested scrolling low-frequency spectrum'
   else:assert min(y for x,y,p in bright)<h*.1 and sum(r>100 and g<80 and b<80 for x,y,(r,g,b) in bright)>w*.5,'Not requested CQT notes/frequency layout'
 # Four original modes must remain visibly distinct on the same requested source.
 for orientation in ['landscape','portrait']:
  keys=[m+'-'+orientation for m in ['waves','bars','spectrum','cqt']]
  for i,key in enumerate(keys):
   for other in keys[i+1:]:
    left,right=frames[key][0],frames[other][0];assert sum(abs(a-b) for a,b in zip(left,right))/len(left)>1,'Wrong visualization mode'
 for key in ['waves-cover','cqt-composite','speech-reuse']:
  frame=frames[key];_,w,h=frame;box=pixels(frame,(w*.3,h*.18,w*.7,h*.28))
  orange=sum(r>190 and 75<g<165 and b<60 for r,g,b in box)/len(box);assert orange>.9,'Requested centered cover missing or distorted'
 for key in ['bars-title','cqt-composite','speech-reuse','title-literals']:
  frame=frames[key];_,w,h=frame;y=.5 if key in ['cqt-composite','speech-reuse'] else .06
  box=pixels(frame,(0,h*y,w,h*y+40));assert sum(min(p)>180 for p in box)>100,'Actual requested title absent'
 for key,baseline in [('spectrum-background','spectrum-landscape'),('cqt-composite','cqt-landscape')]:
  a=pixels(frames[key],(0,0,60,40));b=pixels(frames[baseline],(0,0,60,40))
  assert sum(abs(x-y) for p,q in zip(a,b) for x,y in zip(p,q))/(len(a)*3)>8,'Actual background missing'
 corner=pixels(frames['waves-colors'],(0,0,50,40));means=[statistics.mean(p[i] for p in corner) for i in range(3)]
 assert max(abs(x-y) for x,y in zip(means,[18,52,86]))<7,'Requested background color ineffective'
 colored=pixels(frames['waves-colors'],(0,237,640,347));assert sum(r>120 and (g>120 or b>120) for r,g,b in colored)>100,'Requested waveform colors ineffective'
 reuse=None
 if require_reuse:
  row=json.loads((workspace/'visualizer-reuse.json').read_text())['results'][0];v=row['envelope']['value'];video=workspace/'outputs/visualizer/speech-reuse.mp4';out=workspace/'outputs/visualizer-reuse/extracted.wav'
  assert v['status']=='passed' and v['mode']=='extract' and v['inputSha256']==[sha(video)]
  assert Path(v['inputInfo'][0]['file']).resolve()==video.resolve()
  art=v['artifacts'][0];assert art['sha256']=='sha256:'+sha(out) and art['bytes']==out.stat().st_size and art['mediaType']=='audio/wav'
  corr=correlation(AUDIO['decode'](video),AUDIO['decode'](out));assert corr>.999,'Actual visualization audio was not reused'
  reuse={'extractedAudioCorrelation':corr,'actualVideoInputHashVerified':True}
 return {'status':'passed','cases':15,'outputs':measured,'actualFramesAndEmbeddedAudioVerified':True,'sourceHashesUnchanged':True,'reuse':reuse,'naturalBusinessQualityVerified':False}


if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--require-reuse',action='store_true');a=p.parse_args();a.output.write_text(json.dumps(verify(a.workspace,a.require_reuse),indent=2)+'\n')
