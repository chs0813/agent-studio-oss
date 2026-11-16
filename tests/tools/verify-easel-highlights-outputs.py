"""Independently decode actual clips, timing, audio and persisted candidate/manifest files."""
import argparse,hashlib,json,os,subprocess
from pathlib import Path
import runpy as _host_tools;HOST=_host_tools.run_path(str(Path(__file__).with_name('easel-production-host-tools.py')))
import numpy as np
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def verify(root):
 root=Path(root).resolve();source=json.loads((root/'highlights-source.json').read_text());results=json.loads((root/'highlights-results.json').read_text())['results'];by={r['key']:r['envelope']['value'] for r in results};assert set(by)=={c['key'] for c in source['cases']}
 tools={n:HOST[n]() for n in ['ffmpeg','ffprobe']};observations=[];hashes=[]
 def run(args):return subprocess.check_output([tools['ffmpeg'],'-v','error',*args],stderr=subprocess.DEVNULL,timeout=30)
 def probe(path):return json.loads(subprocess.check_output([tools['ffprobe'],'-v','error','-show_streams','-show_format','-of','json',str(path)],timeout=10))
 def frame(path,t):return np.frombuffer(run(['-ss',str(t),'-i',str(path),'-frames:v','1','-vf','scale=32:18','-pix_fmt','rgb24','-f','rawvideo','-']),dtype=np.uint8).astype(float)
 def audio(path,start=0,duration=.4):return np.frombuffer(run(['-i',str(path),'-ss',str(start),'-t',str(duration),'-vn','-ac','1','-ar','8000','-f','f32le','-']),dtype='<f4')
 for item in source['files']:assert sha(root/item['path'])==item['sha256']
 for producer in source['priorProducers']:assert sha(Path(producer['sourcePath']))==sha(root/producer['inputPath'])==producer['sha256']
 for case in source['cases']:
  key=case['key'];request=case['request'];value=by[key];input_file=root/request['inputPath'];inp=probe(input_file);duration=float(inp['format']['duration']);has_audio=any(s['codec_type']=='audio' for s in inp['streams']);original_video=next(s for s in inp['streams'] if s['codec_type']=='video')
  assert value['backend']['id']=='easel-highlights';assert value['sources'][0]['sha256']==sha(input_file)
  for artifact in value['artifacts']:
   p=root/artifact['path'];assert p.resolve().is_relative_to(root.resolve());assert p.is_file() and p.stat().st_size==artifact['bytes'] and 'sha256:'+sha(p)==artifact['sha256'];hashes.append({'path':artifact['path'],'sha256':sha(p)})
  if request['mode']=='energy':
   data=json.loads((root/request['outputPath']).read_text());assert data['segments']==value['candidates'];assert data['source']==str(input_file)
   if key=='energy-two':
    assert len(data['segments'])==2
    for candidate,peak in zip(data['segments'],[2,7]):assert candidate['start']<=peak<=candidate['end'] and abs(candidate['end']-candidate['start']-2)<.02
   if key=='energy-top-one':assert len(data['segments'])==1 and data['segments'][0]['start']<=7<=data['segments'][0]['end']
   if key=='energy-default':assert len(data['segments'])==1 and data['segments'][0]['start']==0 and data['segments'][0]['end']==10
   observations.append({'key':key,'candidates':data['segments']});continue
  rows=request.get('segments')
  if rows is None:
   data=json.loads((root/request['segmentsPath']).read_text());rows=data['segments'] if isinstance(data,dict) else data
   assert value['sources'][1]['sha256']==sha(root/request['segmentsPath'])
  expected=[];pad=request.get('pad',.3)
  for i,seg in enumerate(rows,1):
   start=max(0,seg['start']-pad);end=min(duration,seg['end']+pad)
   if end-start>=.3:expected.append((i,start,end,seg.get('label',f'highlight_{i:02d}')))
  manifest=root/request['outputDir']/'highlights.json';data=json.loads(manifest.read_text());assert data['clips']==value['clips'] and len(data['clips'])==len(expected);clips=[]
  for clip,(index,start,end,label) in zip(data['clips'],expected):
   path=Path(clip['file']);assert path==root/request['outputDir']/f'highlight_{index:02d}.mp4';assert clip['label']==label and abs(clip['start']-start)<=.011 and abs(clip['end']-end)<=.011
   out=probe(path);video=next(s for s in out['streams'] if s['codec_type']=='video');assert any(s['codec_type']=='audio' for s in out['streams'])==has_audio;assert abs(float(out['format']['duration'])-(end-start))<.15
   if 'reframeRatio' in request:
    a,b=map(int,request['reframeRatio'].split(':'));assert abs(video['width']/video['height']-a/b)<.025;assert video['width']%2==video['height']%2==0
   else:
    assert (video['width'],video['height'])==(original_video['width'],original_video['height']);error=float(np.abs(frame(input_file,start+.2)-frame(path,.2)).mean());assert error<12, (key,error)
   correlation=None
   if has_audio:
    before=audio(input_file,start+.1);after=audio(path,.1);length=min(len(before),len(after));assert length>100
    if float(np.std(before[:length]))>.002:
     correlation=float(np.corrcoef(before[:length],after[:length])[0,1]);assert correlation>.8,(key,correlation)
   clips.append({'path':path.relative_to(root).as_posix(),'size':[video['width'],video['height']],'durationSeconds':float(out['format']['duration']),'hasAudio':has_audio,'audioCorrelation':correlation})
  if key=='smart':assert value['reframes'][0]['faceDetection']['status']=='no_face'
  observations.append({'key':key,'clips':clips})
 reuse_proof=[];reuse_file=root/'highlights-reuse.json'
 if reuse_file.is_file():
  reuse={r['key']:r['envelope']['value'] for r in json.loads(reuse_file.read_text())['results']};assert set(reuse)=={'cut','normalized'}
  for key,relative in [('cut','outputs/highlights/candidate-reuse/highlight_01.mp4'),('normalized','outputs/highlights/prior-voiceover/highlight_01.mp4')]:
   value=reuse[key];input_path=root/relative;assert value['inputSha256']==[sha(input_path)];assert value['status']=='passed'
   artifact=value['artifacts'][0];output=root/artifact['path'];assert 'sha256:'+sha(output)==artifact['sha256'] and output.stat().st_size==artifact['bytes'];out=probe(output)
   if key=='cut':assert abs(float(out['format']['duration'])-.4)<.1
   else:
    before=audio(input_path,0,.5);after=audio(output,0,.5);length=min(len(before),len(after));assert float(np.sqrt(np.mean(before[:length]**2)))>.01 and float(np.std(after[:length]))>.001
    correlation=float(np.corrcoef(before[:length],after[:length])[0,1]);assert correlation>.99
   reuse_proof.append({'key':key,'sourcePath':relative,'sourceSha256':sha(input_path),'path':artifact['path'],'sha256':sha(output),'durationSeconds':float(out['format']['duration']),**({'audioCorrelation':correlation} if key=='normalized' else {})})
 return {'status':'passed','cases':len(results),'currentArtifacts':len(hashes),'artifactFiles':hashes,'observations':observations,'unchangedInputs':len(source['files']),'unchangedPriorProducers':len(source['priorProducers']),'downstreamReuse':reuse_proof,'naturalQualityVerified':False}
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();r=verify(a.workspace);a.output.write_text(json.dumps(r,ensure_ascii=False,indent=2));print(json.dumps({k:r[k] for k in ['status','cases','currentArtifacts']}))
