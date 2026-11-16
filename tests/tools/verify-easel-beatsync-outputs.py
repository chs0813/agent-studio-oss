"""Independent frame/color/cut and audio-phase checks against actual producer bytes."""
import argparse,hashlib,json,subprocess
from pathlib import Path
import numpy as np

def decoded(path,tool,audio=False):
 args=[tool,'-v','error','-i',str(path)]
 args+=['-vn','-ac','1','-ar','22050','-f','f32le','-'] if audio else ['-an','-vf','scale=32:24','-pix_fmt','rgb24','-f','rawvideo','-']
 data=subprocess.check_output(args)
 return np.frombuffer(data,dtype='<f4') if audio else np.frombuffer(data,dtype=np.uint8).reshape((-1,24,32,3))

def verify_one(root,case,value):
 request=case['request'];params=request['parameters'];audio=next(a for a in value['artifacts'] if a['mediaType']=='video/mp4');file=root/audio['path']
 assert audio['sha256']=='sha256:'+hashlib.sha256(file.read_bytes()).hexdigest()
 assert audio['bytes']==file.stat().st_size
 tools=value['runtimeTools']
 for t in tools.values():assert hashlib.sha256(Path(t['path']).read_bytes()).hexdigest()==t['sha256']
 frames=decoded(file,tools['ffmpeg']['path']);fps=30
 info=value['inputInfo'];limit=min(info['durationSeconds'],params.get('maxDuration',info['durationSeconds']))
 cuts=value['beats'][::params.get('every',2)]
 if cuts[0]>0:cuts=[0.0,*cuts]
 if cuts[-1]<info['durationSeconds']:cuts.append(info['durationSeconds'])
 expected=[(a,min(b,limit)) for a,b in zip(cuts,cuts[1:]) if b-a>=.12 and a<limit]
 assert len(expected)==len(value['segments'])
 width,height=[int(x) for x in params['size'].split('x')]
 assert value['outputInfo']['width']==width and value['outputInfo']['height']==height and value['outputInfo']['hasAudio']
 assert abs(len(frames)/fps-limit)<=1/fps+.001,('duration drift',case['key'],len(frames)/fps,limit)
 materials=request.get('inputPaths') or [p.relative_to(root).as_posix() for p in sorted((root/request['imagesDir']).iterdir()) if p.suffix.lower() in {'.png','.mp4'}]
 average=frames.mean(axis=(1,2));labels=np.argmax(average,axis=1)
 palette={'red':0,'blue':2,'green':1};errors=[];zooms=[];flashes=[]
 for i,(start,end) in enumerate(expected):
  reported=value['segments'][i];assert abs(reported['start']-start)<1e-6 and abs(reported['end']-end)<1e-6
  source=materials[i%len(materials)];assert Path(reported['source']).resolve()==(root/source).resolve()
  color=next((channel for name,channel in palette.items() if name in Path(source).name),None)
  a=round(start*fps);b=min(len(frames),round(end*fps))
  if color is None and Path(source).suffix.lower() in {'.mp4','.mov','.mkv','.avi','.webm'}:
   graph=f'scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},setsar=1,fps=30,scale=32:24'
   raw=subprocess.check_output([tools['ffmpeg']['path'],'-v','error','-i',str(root/source),'-an','-vf',graph,'-pix_fmt','rgb24','-f','rawvideo','-'])
   material=np.frombuffer(raw,dtype=np.uint8).reshape((-1,24,32,3));center=(a+b)//2
   difference=float(np.abs(frames[center].astype(float)-material[(center-a)%len(material)].astype(float)).mean())
   assert difference<3,('prior video bytes were not actually reused',case['key'],i,difference)
  if color is not None and params.get('effect','zoom')!='flash':
   center=(a+b)//2;assert labels[center]==color,(case['key'],i,'wrong material')
   if i>0:
    candidates=np.flatnonzero((labels[max(0,a-4):min(len(frames),a+5)]==color))+max(0,a-4)
    previous=next((channel for name,channel in palette.items() if name in Path(materials[(i-1)%len(materials)]).name),None)
    if previous is not None and previous!=color:
     assert candidates.size and abs(int(candidates[0])-a)<=1,('cut drift',case['key'],i,a,candidates.tolist())
     errors.append(abs(int(candidates[0])/fps-start))
  if params.get('effect')=='flash' and b-a>6:
   near=average[max(0,a-1):min(len(frames),a+2)].min(axis=1)
   assert near.max()>220,('missing white flash',case['key'],i);flashes.append(float(near.max()))
  if params.get('effect')=='zoom' and b-a>10:
   difference=float(np.abs(frames[min(a+3,b-1)].astype(float)-frames[b-2].astype(float)).mean())
   assert difference>0.5,('static zoom',case['key'],i,difference);zooms.append(difference)
 original=decoded(root/request['musicPath'],tools['ffmpeg']['path'],audio=True);actual=decoded(file,tools['ffmpeg']['path'],audio=True)
 # Compare before the unchanged original end-fade, and require actual start phase.
 count=min(len(original),len(actual),int(max(.2,limit-min(1.5,limit/4)-.15)*22050))
 x=original[:count];y=actual[:count];energy=float(np.dot(x,x))
 correlation=float(np.dot(x,y)/np.sqrt(energy*np.dot(y,y))) if energy else None
 if correlation is not None:assert correlation>.97,('music phase changed',case['key'],correlation)
 else:assert np.max(np.abs(y))<.001
 return {'key':case['key'],'frames':len(frames),'segments':len(expected),'cutErrorsSeconds':errors,'musicCorrelation':correlation,'zoomDifferences':zooms,'whiteFlashBrightness':flashes}

def verify(root):
 source=json.loads((root/'beatsync-source.json').read_text());results=json.loads((root/'beatsync-results.json').read_text())['results'];rows=[]
 for case in source['cases']:
  row=next(x for x in results if x['key']==case['key']);rows.append(verify_one(root,case,row['envelope']['value']))
 for s in source['sources']:assert hashlib.sha256((root/s['path']).read_bytes()).hexdigest()==s['sha256']
 for s in source['priorProducers']:assert hashlib.sha256(Path(s['archive']).read_bytes()).hexdigest()==hashlib.sha256((root/s['path']).read_bytes()).hexdigest()==s['sha256']
 reuse=json.loads((root/'beatsync-reuse.json').read_text())['results']
 baseline=next(x for x in results if x['key']=='none-every2')['envelope']['value']
 tool=baseline['runtimeTools']['ffmpeg']['path'];basefile=root/baseline['artifacts'][0]['path'];baseframes=decoded(basefile,tool);baseaudio=decoded(basefile,tool,audio=True)
 cut=next(x for x in reuse if x['key']=='cut')['envelope']['value'];cutfile=root/cut['artifacts'][0]['path'];cutframes=decoded(cutfile,tool)
 assert len(cutframes)==60
 cutDifference=float(np.abs(cutframes.astype(float)-baseframes[15:75].astype(float)).mean());assert cutDifference<3,('downstream cut source differs',cutDifference)
 normal=next(x for x in reuse if x['key']=='normalized')['envelope']['value'];normalfile=root/normal['artifacts'][0]['path'];normalaudio=decoded(normalfile,tool,audio=True)
 assert abs(len(normalaudio)-len(baseaudio))<=1024
 count=min(len(normalaudio),len(baseaudio));x=baseaudio[:count];y=normalaudio[:count];correlation=float(np.dot(x,y)/np.sqrt(np.dot(x,x)*np.dot(y,y)));assert correlation>.97
 for value in [cut,normal]:
  for a in value['artifacts']:
   f=root/a['path'];assert a['sha256']=='sha256:'+hashlib.sha256(f.read_bytes()).hexdigest()
 return {'rows':rows,'sourcesUnchanged':True,'realPriorProducerReuseVerified':True,'actualDownstreamCutAndNormalizationVerified':True,'downstreamCutFrameDifference':cutDifference,'downstreamNormalizationCorrelation':correlation,'naturalMusicQualityVerified':False}
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);p.add_argument('--output',type=Path,required=True);args=p.parse_args();args.output.write_text(json.dumps(verify(args.workspace),indent=2)+'\n')
