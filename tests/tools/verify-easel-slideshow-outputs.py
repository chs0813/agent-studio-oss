"""Decode real frames/audio independently of the original renderer's success report."""
import argparse,hashlib,json,os,subprocess
from pathlib import Path
import numpy as np

def verify(workspace,output=None):
 source=json.loads((workspace/'slideshow-source.json').read_text());rows=json.loads((workspace/'slideshow-results.json').read_text())['results'];assert len(rows)==len(source['cases'])
 mapped={r['key']:r['envelope']['value'] for r in rows};ffmpeg=os.environ.get('ORCA_EASEL_VIDEO_FFMPEG','ffmpeg');sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
 def frames(p):
  raw=subprocess.check_output([ffmpeg,'-v','error','-i',str(p),'-vf','scale=32:24','-f','rawvideo','-pix_fmt','rgb24','-'],stderr=subprocess.DEVNULL)
  return np.frombuffer(raw,np.uint8).reshape(-1,24,32,3).astype(float)
 def audio(p):
  raw=subprocess.check_output([ffmpeg,'-v','error','-i',str(p),'-map','0:a:0','-f','f32le','-ac','1','-ar','44100','-'],stderr=subprocess.DEVNULL)
  return np.frombuffer(raw,np.float32)
 def stream_info(p):
  ffprobe=os.environ.get('ORCA_EASEL_VIDEO_FFPROBE','ffprobe');return json.loads(subprocess.check_output([ffprobe,'-v','error','-show_streams','-show_format','-of','json',str(p)]))
 checks=[];decoded={}
 for case in source['cases']:
  key=case['key'];v=mapped[key];request=case['request'];params=request['parameters'];path=workspace/v['artifacts'][0]['path'];assert path==workspace/request['outputPath'];a=v['artifacts'][0];assert a['sha256']=='sha256:'+sha(path) and a['bytes']==path.stat().st_size and a['mediaType']=='video/mp4'
  for tool in v['runtimeTools'].values():assert sha(Path(tool['path']))==tool['sha256']
  assert sha(Path(v['fontInfo']['path']))==v['fontInfo']['sha256']
  f=frames(path);decoded[key]=f;info=stream_info(path);video=next(s for s in info['streams'] if s['codec_type']=='video');assert (video['width'],video['height'])==tuple(int(n) for n in params['size'].split('x'));assert any(s['codec_type']=='audio' for s in info['streams'])
  count=2 if 'imagesDir' in request else len(request['inputPaths']);per=max(.8,params.get('per',3));td=max(.2,params.get('transDuration',.7));td=per/2 if td>=per else td;transition=params.get('transition','fade') if count>1 else 'none';expected=count*per-(count-1)*td if transition!='none' else count*per
  assert abs(len(f)-round(expected*30))<=1,(key,len(f),expected);assert abs(float(info['format']['duration'])-expected)<.12
  assert v['imageCount']==count and v['per']==per and v['transition']==transition
  metric={}
  if key.startswith('transition-'):
   assert f[0,:,:,0].mean()>240 and f[-1,:,:,2].mean()>240,key
   if transition!='none':
    mid=f[round((per-td/2)*30)];avg=mid.mean(axis=(0,1));metric['transitionMidRgb']=avg.tolist()
    window=f[round((per-td)*30):round(per*30)+1];brightness=window.mean(axis=(1,2,3))
    if transition=='fadeblack':
     metric['darkestTransitionMean']=float(brightness.min());assert brightness.min()<45,(key,brightness)
    elif transition=='fadewhite':
     metric['brightestTransitionMean']=float(brightness.max());assert brightness.max()>210,(key,brightness)
    else:assert avg[0]>25 and avg[2]>25,(key,avg)
   else:assert f[29,:,:,0].mean()>240 and f[30,:,:,2].mean()>240
  if key=='kenburns-portrait':
   change=float(np.abs(f[0]-f[20]).mean());assert change>1;metric['kenburnsFrameDifference']=change
  if key=='static-pad':assert f[0,:5,:,:].max()<10
  if key=='static-crop':assert f[0,:5,:,0].mean()>180
  signal=audio(path)
  if request.get('bgmPath'):
   src=audio(workspace/request['bgmPath']);expected_audio=np.resize(src,len(signal));fade=min(2,expected/4);n=min(len(signal),round((expected-fade-.04)*44100));correlation=float(np.corrcoef(signal[:n],expected_audio[:n])[0,1]);assert correlation>.96,(key,correlation);metric['bgmCorrelation']=correlation
   if key=='bgm-loop-fade':
    gain=float(np.dot(signal[:n],expected_audio[:n])/np.dot(expected_audio[:n],expected_audio[:n]));assert abs(gain-.3)<.03;tail=float(np.sqrt(np.mean(signal[-2205:]**2)));head=float(np.sqrt(np.mean(signal[:2205]**2)));assert tail<head*.2;metric.update(bgmGain=gain,tailToHeadRms=tail/head)
  else:assert np.max(np.abs(signal))<.001
  checks.append({'key':key,'frames':len(f),'expectedDuration':expected,**metric})
 assert np.array_equal(decoded['captions-text'],decoded['captions-file']) and np.array_equal(decoded['captions-text'],decoded['captions-precedence'])
 base=decoded['transition-none'];caption=decoded['captions-text'];difference=float(np.abs(caption[0]-base[0]).mean());assert difference>2
 literal_difference=float(np.abs(decoded['captions-punctuation'][0]-base[0]).mean());assert literal_difference>2
 for s in source['sources']:assert sha(workspace/s['path'])==s['sha256']
 prior=source['priorProducer'];assert sha(Path(prior['archivePath']))==prior['sha256']==sha(workspace/prior['path'])
 reuse_file=workspace/'slideshow-reuse.json';reuse_metrics={}
 if reuse_file.exists():
  reuse=json.loads(reuse_file.read_text())['results'];assert len(reuse)==2
  values={r['key']:r['envelope']['value'] for r in reuse}
  for v in values.values():
   for a in v['artifacts']:
    p=workspace/a['path'];assert a['sha256']=='sha256:'+sha(p) and a['bytes']==p.stat().st_size
  cut=frames(workspace/'outputs/slideshow-reuse/cut.mp4');assert len(cut)==30
  diff=float(np.abs(cut-decoded['transition-none'][15:45]).mean());assert diff<3
  before=audio(workspace/'outputs/slideshow/bgm-loop-fade.mp4');after=audio(workspace/'outputs/slideshow-reuse/normalized.wav');n=min(len(before),len(after));corr=float(np.corrcoef(before[:n],after[:n])[0,1]);assert corr>.96
  reuse_metrics={'actualDownstreamCutAndNormalizationVerified':True,'downstreamCutFrameDifference':diff,'downstreamNormalizationCorrelation':corr}
 result={'rows':checks,'captionFrameDifference':difference,'literalCaptionFrameDifference':literal_difference,'sourcesUnchanged':True,'realPriorVoiceoverReuseVerified':True,'naturalBusinessQualityVerified':False,**reuse_metrics}
 if output:output.write_text(json.dumps(result,indent=2)+'\n')
 return result
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',required=True,type=Path);p.add_argument('--output',type=Path);a=p.parse_args();verify(a.workspace,a.output)
