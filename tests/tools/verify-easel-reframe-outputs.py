"""Independent decoded geometry/face/audio packet checks, not original selftest claims."""
import argparse,hashlib,json,os,subprocess
from pathlib import Path
import runpy as _host_tools;HOST=_host_tools.run_path(str(Path(__file__).with_name('easel-production-host-tools.py')))
import cv2,numpy as np
from PIL import Image
FF=HOST['ffmpeg']();PROBE=HOST['ffprobe']()
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def info(p):
 r=json.loads(subprocess.check_output([PROBE,'-v','error','-show_streams','-show_format','-of','json',str(p)]));v=next(x for x in r['streams'] if x['codec_type']=='video');return v,r
def frame(p,w,h):
 data=subprocess.check_output([FF,'-v','error','-ss','0.5','-i',str(p),'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-']);return np.frombuffer(data,np.uint8).reshape(h,w,3)
def packets(p):
 r=json.loads(subprocess.check_output([PROBE,'-v','error','-select_streams','a:0','-show_packets','-show_data_hash','sha256','-of','json',str(p)]));return [x['data_hash'] for x in r.get('packets',[])]
def verify(root):
 source=json.loads((root/'reframe-source.json').read_text());results=json.loads((root/'reframe-results.json').read_text())['results'];by_key={r['key']:r['envelope']['value'] for r in results};assert len(by_key)==len(source['cases'])==36
 for s in source['sources']:assert sha(root/s['path'])==s['sha256']
 for s in source['priorProducers']:assert sha(Path(s['archivePath']))==s['sha256']
 cascade=cv2.CascadeClassifier(cv2.data.haarcascades+'haarcascade_frontalface_default.xml');rows=[]
 for case in source['cases']:
  request=case['request'];value=by_key[case['key']];p=root/request['inputPath'];out=root/request['outputPath'];sv,sr=info(p);ov,orr=info(out);sw,sh=sv['width'],sv['height'];w,h=ov['width'],ov['height'];params=request.get('parameters',{})
  if 'size' in params:
   requested=[int(x) for x in params['size'].lower().split('x')];expected=tuple(int(round(x/2))*2 for x in requested)
  else:
   rw,rh=[int(x) for x in request['ratio'].split(':')];long=max(sw,sh);raw=(long*rw/rh,long) if rw<rh else (long,long*rh/rw);expected=tuple(int(round(x/2))*2 for x in raw)
  assert (w,h)==expected,(case['key'],(w,h),expected);assert abs(float(orr['format']['duration'])-float(sr['format']['duration']))<.13
  entry=value['artifacts'][0];assert entry['sha256']=='sha256:'+sha(out) and entry['bytes']==out.stat().st_size
  assert value['sources'][0]['sha256']==sha(p);assert packets(p)==packets(out),(case['key'],'audio packets changed')
  input_pixels=frame(p,sw,sh);pixels=frame(out,w,h);strategy=request['strategy'];row={'key':case['key'],'width':w,'height':h,'audioPacketsUnchanged':len(packets(out)),'sha256':sha(out)}
  if strategy=='smart':
   faces=cascade.detectMultiScale(cv2.cvtColor(input_pixels,cv2.COLOR_RGB2GRAY),1.1,5,minSize=(40,40));positive=case['key'].startswith('face-')
   assert value['faceDetection']['status']==('detected' if positive else 'no_face'),case['key']
   if positive:
    if case['key']=='face-median':
     cap=cv2.VideoCapture(str(p));cap.set(cv2.CAP_PROP_POS_MSEC,900);ok,late=cap.read();cap.release();assert ok;late_faces=cascade.detectMultiScale(cv2.cvtColor(late,cv2.COLOR_BGR2GRAY),1.1,5,minSize=(40,40));assert len(late_faces)>0;lx,ly,lw,lh=max(late_faces,key=lambda f:int(f[2])*int(f[3]));assert (int(lx)+int(lw)/2)/sw>.7 and value['effectiveFocus']['x']<.25;row['medianUsesMajorityLeftDespiteLastFaceRight']=True
    assert len(faces)>0;fx,fy,fw,fh=max(faces,key=lambda f:int(f[2])*int(f[3]));point=(int(fx)+int(fw)/2)/sw
    assert abs(value['effectiveFocus']['x']-point)<.035,(case['key'],point,value['effectiveFocus'])
    detected=cascade.detectMultiScale(cv2.cvtColor(pixels,cv2.COLOR_RGB2GRAY),1.1,5,minSize=(40,40));assert len(detected)>0
    ox,oy,ow,oh=max(detected,key=lambda f:int(f[2])*int(f[3]));center=(int(ox)+int(ow)/2)/w;assert abs(center-.5)<.09,(case['key'],center);row['outputFaceCenterX']=center
   else:assert value['effectiveFocus']['x']==.5
  if strategy in ('crop','smart'):
   aspect=w/h
   cw,ch=(sh*aspect,sh) if sw/sh>aspect else (sw,sw/aspect);cw,ch=[int(round(n/2))*2 for n in (cw,ch)]
   fx,fy=value['effectiveFocus']['x'],value['effectiveFocus']['y'];x=int(min(max(0,fx*sw-cw/2),sw-cw))//2*2;y=int(min(max(0,fy*sh-ch/2),sh-ch))//2*2
   expected_pixels=np.asarray(Image.fromarray(input_pixels).crop((x,y,x+cw,y+ch)).resize((w,h),Image.Resampling.BICUBIC));error=float(np.abs(pixels.astype(float)-expected_pixels).mean());assert error<10,(case['key'],error);row['cropMeanPixelError']=error
  else:
   scale=min(w/sw,h/sh);fw,fh=[int(round(n*scale/2))*2 for n in (sw,sh)];x=(w-fw)//2;y=(h-fh)//2
   expected_pixels=np.asarray(Image.fromarray(input_pixels).resize((fw,fh),Image.Resampling.BICUBIC));error=float(np.abs(pixels[y+4:y+fh-4,x+4:x+fw-4].astype(float)-expected_pixels[4:fh-4,4:fw-4]).mean());assert error<12,(case['key'],error)
   borders=np.concatenate((pixels[:2].reshape(-1,3),pixels[-2:].reshape(-1,3),pixels[:,:2].reshape(-1,3),pixels[:,-2:].reshape(-1,3)));assert float(borders.mean())>8,(case['key'],'black bars');row['foregroundMeanPixelError']=error
  rows.append(row)
 if (root/'reframe-reuse.json').exists():
  reuse=json.loads((root/'reframe-reuse.json').read_text())['results'];assert len(reuse)==2
  for r in reuse:
   for a in r['envelope']['value']['artifacts']:assert a['sha256']=='sha256:'+sha(root/a['path'])
  cut=root/'outputs/reframe-reuse/cut.mp4';v,r=info(cut);assert abs(float(r['format']['duration'])-.6)<.1 and (v['width'],v['height'])==(360,640)
  def audio(p):return np.frombuffer(subprocess.check_output([FF,'-v','error','-i',str(p),'-vn','-ac','1','-ar','44100','-f','f32le','-']),np.float32)
  before=audio(root/'outputs/reframe/prior-voiceover.mp4');after=audio(root/'outputs/reframe-reuse/normalized.wav');n=min(len(before),len(after));corr=float(np.corrcoef(before[:n],after[:n])[0,1]);assert corr>.99,corr
 else:corr=None
 return {'status':'passed','cases':rows,'priorProducersUnchanged':len(source['priorProducers']),'sourceFilesUnchanged':len(source['sources']),'normalizedAudioCorrelation':corr,'naturalCameraQualityVerified':False}
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();r=verify(a.workspace);a.output.write_text(json.dumps(r,indent=2)+'\n');print(json.dumps({'status':r['status'],'cases':len(r['cases']),'priorProducersUnchanged':r['priorProducersUnchanged']}))
