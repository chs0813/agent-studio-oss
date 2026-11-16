"""Independent decoded color masks, spill channels, foreground audio and reuse evidence."""
import argparse,hashlib,json,os,subprocess
from pathlib import Path
import numpy as np

def verify(workspace,output=None):
 source=json.loads((workspace/'chromakey-source.json').read_text());rows=json.loads((workspace/'chromakey-results.json').read_text())['results'];assert len(rows)==len(source['cases']);values={r['key']:r['envelope']['value'] for r in rows}
 ffmpeg=os.environ.get('ORCA_EASEL_VIDEO_FFMPEG','ffmpeg');ffprobe=os.environ.get('ORCA_EASEL_VIDEO_FFPROBE','ffprobe');sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
 def info(p):return json.loads(subprocess.check_output([ffprobe,'-v','error','-show_streams','-show_format','-of','json',str(p)]))
 def frames(p):
  raw=subprocess.check_output([ffmpeg,'-v','error','-i',str(p),'-vf','scale=32:24','-f','rawvideo','-pix_fmt','rgb24','-'],stderr=subprocess.DEVNULL);return np.frombuffer(raw,np.uint8).reshape(-1,24,32,3).astype(float)
 def audio(p):
  raw=subprocess.check_output([ffmpeg,'-v','error','-i',str(p),'-map','0:a:0','-f','f32le','-ac','1','-ar','44100','-'],stderr=subprocess.DEVNULL);return np.frombuffer(raw,np.float32)
 decoded={};checks=[]
 for case in source['cases']:
  key=case['key'];request=case['request'];v=values[key];a=v['artifacts'][0];p=workspace/a['path'];assert p==workspace/request['outputPath'] and a['sha256']=='sha256:'+sha(p) and a['bytes']==p.stat().st_size and a['mediaType']=='video/mp4'
  for tool in v['runtimeTools'].values():assert sha(Path(tool['path']))==tool['sha256']
  foreground=workspace/request['inputPath'];fg_info=info(foreground);out_info=info(p);fv=next(s for s in fg_info['streams'] if s['codec_type']=='video');ov=next(s for s in out_info['streams'] if s['codec_type']=='video');assert (fv['width'],fv['height'])==(ov['width'],ov['height'])
  dur=float(fg_info['format']['duration']);assert abs(float(out_info['format']['duration'])-dur)<.12
  fg_audio=any(s['codec_type']=='audio' for s in fg_info['streams']);assert fg_audio==any(s['codec_type']=='audio' for s in out_info['streams'])==v['outputInfo']['hasAudio']
  f=frames(p);decoded[key]=f;fps_num,fps_den=(int(n) for n in ov['avg_frame_rate'].split('/'));assert abs(len(f)-round(dur*fps_num/fps_den))<=2,(key,len(f),dur,ov['avg_frame_rate'])
  center=f[:,12,16].mean(axis=0);corner=f[:,2,2].mean(axis=0);metric={'key':key,'frames':len(f),'centerRgb':center.tolist(),'cornerRgb':corner.tolist()}
  if key=='avi-moving-subject':
   original=frames(foreground);count=min(len(f),len(original));errors=[]
   for n in range(count):
    mask=(f[n,:,:,0]>180)&(f[n,:,:,1]<80)&(f[n,:,:,2]<80);expected_mask=(original[n,:,:,0]>180)&(original[n,:,:,1]<80)&(original[n,:,:,2]<80);assert mask.any() and expected_mask.any()
    errors.append(abs(float(np.where(mask)[1].mean())-float(np.where(expected_mask)[1].mean())))
   assert max(errors)<1;metric['maximumSubjectMotionCentroidErrorPixels']=max(errors)
  elif key in ('blue-subject','red-subject'):assert center[1]>220 and center[0]<20 and center[2]<20,(key,center)
  elif key=='blend-high':assert center[0]>30,(key,center)
  else:assert center[0]>220,(key,center)
  if key=='blue-spill':assert center[2]<170,(key,center)
  if key=='green-spill':assert center[1]<170,(key,center)
  if request['background']['kind']=='blur':assert corner[1]>220,(key,corner)
  elif request['background'].get('color')=='white':assert corner.min()>230,(key,corner)
  elif key=='prior-slideshow':
   bg=frames(workspace/request['background']['path']);n=min(len(bg),len(f));diff=float(np.abs(f[:n,2,2]-bg[:n,2,2]).mean());assert diff<5;metric['actualPriorBackgroundPixelDifference']=diff
  else:assert corner[2]>220 and corner[1]<20,(key,corner)
  if fg_audio:
   before=audio(foreground);after=audio(p);n=min(len(before),len(after));corr=float(np.corrcoef(before[:n],after[:n])[0,1]);assert corr>.98,(key,corr);metric['foregroundAudioCorrelation']=corr
  checks.append(metric)
 blur_diff=float(np.abs(decoded['blur-default'][0]-decoded['blur-zero'][0]).mean());assert blur_diff>2
 for s in source['sources']:assert sha(workspace/s['path'])==s['sha256']
 for prior in source['priorProducers']:assert sha(Path(prior['archivePath']))==prior['sha256']==sha(workspace/prior['path'])
 reuse_metrics={}
 if (workspace/'chromakey-reuse.json').exists():
  reuse=json.loads((workspace/'chromakey-reuse.json').read_text())['results'];assert len(reuse)==2
  for r in reuse:
   for a in r['envelope']['value']['artifacts']:
    p=workspace/a['path'];assert a['sha256']=='sha256:'+sha(p) and a['bytes']==p.stat().st_size
  cut=frames(workspace/'outputs/chromakey-reuse/cut.mp4');base=decoded['color-blue'];fps=len(base)/2;start=round(.4*fps);end=round(1.6*fps);assert abs(len(cut)-(end-start))<=1
  n=min(len(cut),end-start);diff=float(np.abs(cut[:n]-base[start:start+n]).mean());assert diff<3
  before=audio(workspace/'outputs/chromakey/prior-voiceover.mp4');after=audio(workspace/'outputs/chromakey-reuse/normalized.wav');n=min(len(before),len(after));corr=float(np.corrcoef(before[:n],after[:n])[0,1]);assert corr>.97
  reuse_metrics={'actualDownstreamCutAndNormalizationVerified':True,'downstreamCutFrameDifference':diff,'downstreamNormalizationCorrelation':corr}
 result={'rows':checks,'blurFrameDifference':blur_diff,'sourcesUnchanged':True,'actualPriorVideoAndVoiceoverReuseVerified':True,'naturalCameraQualityVerified':False,**reuse_metrics}
 if output:output.write_text(json.dumps(result,indent=2)+'\n')
 return result
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',required=True,type=Path);p.add_argument('--output',type=Path);a=p.parse_args();verify(a.workspace,a.output)
