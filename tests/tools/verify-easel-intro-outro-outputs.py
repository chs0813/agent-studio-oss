"""Independent decode, segment order, silence, frame count and foreground audio checks."""
import argparse,hashlib,json,subprocess
from pathlib import Path
import numpy as np
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def verify(root):
 source=json.loads((root/'intro-outro-source.json').read_text());rows=json.loads((root/'intro-outro-results.json').read_text())['results'];assert len(rows)==len(source['cases'])==35
 values={r['key']:r['envelope']['value'] for r in rows};tools=values['plain-red']['runtimeTools'];ff=tools['ffmpeg']['path'];fp=tools['ffprobe']['path']
 for t in tools.values():assert sha(Path(t['path']))==t['sha256']
 def probe(p):return json.loads(subprocess.check_output([fp,'-v','error','-show_streams','-show_format','-of','json',str(p)]))
 def frames(p):
  raw=subprocess.check_output([ff,'-v','error','-i',str(p),'-vf','scale=32:24','-f','rawvideo','-pix_fmt','rgb24','pipe:1']);return np.frombuffer(raw,dtype=np.uint8).reshape(-1,24,32,3).astype(float)
 rate=44100
 def audio(p):return np.frombuffer(subprocess.check_output([ff,'-v','error','-i',str(p),'-vn','-ac','1','-ar',str(rate),'-f','f32le','pipe:1']),dtype=np.float32)
 def correlation(a,b):
  n=min(len(a),len(b));assert n>100;return float(np.corrcoef(a[:n],b[:n])[0,1])
 decoded={};evidence=[]
 for case in source['cases']:
  key=case['key'];request=case['request'];v=values[key];p=root/request['outputPath'];assert v['kind']=='introoutro' and v['status']=='passed';a=v['artifacts'];assert len(a)==1 and a[0]['sha256']=='sha256:'+sha(p) and a[0]['bytes']==p.stat().st_size
  for entry in v.get('sources',[]):assert sha(Path(entry['path']))==entry['sha256']
  if v.get('fontInfo'):assert sha(Path(v['fontInfo']['path']))==v['fontInfo']['sha256']
  r=probe(p);streams=r['streams'];video=next(s for s in streams if s['codec_type']=='video');assert any(s['codec_type']=='audio' for s in streams);x=frames(p);decoded[key]=x
  size=request.get('parameters',{}).get('size','1080x1920') if request['mode']=='card' else request.get('parameters',{}).get('size')
  expected=tuple(map(int,size.split('x'))) if size else (v['inputInfo']['mainPath']['width'],v['inputInfo']['mainPath']['height'])
  assert (video['width'],video['height'])==expected;assert video['r_frame_rate']=='30/1';assert abs(len(x)-int(video['nb_frames']))<=1,(key,len(x),video['nb_frames']);assert abs(len(x)/30-float(video['duration']))<.08
  row={'key':key,'frames':len(x),'size':list(expected),'videoDuration':float(video['duration'])}
  if request['mode']=='card':
   duration=max(.5,request.get('parameters',{}).get('duration',2.5));assert abs(len(x)/30-duration)<.04
   sound=audio(p);peak=float(np.max(np.abs(sound)));assert peak<1e-5;row['silentPeak']=peak
   if key in ['plain-default','plain-red','plain-blue-outro','gradient','image-png','image-jpg','image-jpeg','image-webp','image-bmp','image-gif','image-tiff']:
    first,last,middle=(float(x[0].mean()),float(x[-1].mean()),float(x[len(x)//2].mean()));assert first<middle*.25+1 and last<middle*.4,(key,first,last,middle);row.update(fadeMeanFirst=first,fadeMeanLast=last,fadeMeanMiddle=middle)
   mid=x[len(x)//2]
   if key=='plain-red':assert mid[:,:,0].mean()>240 and mid[:,:,2].mean()<10
   if key=='plain-blue-outro':assert mid[:,:,2].mean()>240 and mid[:,:,0].mean()<10
   if key.startswith('image-'):assert mid[12,16,2]>220 and mid[12,1,0]>150
   if key=='gradient':
    spread=float(np.ptp(mid[:,:,0]));assert mid[:,:,0].max()>180 and mid[:,:,2].max()>240 and spread>150 and mid[:,:,1].mean()<5;row['actualGradientRedSpatialRange']=spread
   if key.startswith('logo-'):
    assert mid[7,16,1]>180,(key,mid[7,16]);assert mid[6,13,1]<120,(key,mid[6,13]);row['actualLogoAndTransparentBorderVerified']=True
  else:
   inputs=[request[n] for n in ['introPath','mainPath','outroPath'] if n in request];transition=request.get('parameters',{}).get('transition','none');td=v.get('effectiveTransDuration',0)
   total=sum(float(next(s for s in probe(root/n)['streams'] if s['codec_type']=='video')['duration']) for n in inputs);assert abs(len(x)/30-(total-td*(len(inputs)-1)))<.16,(key,len(x)/30,total,td)
   if transition!='none':assert td>0 and td<min(v['normalizedSegmentDurations'])
   if request.get('introPath'):assert x[min(12,len(x)-1),12,16,0]>150,(key,'intro sequence')
   if request.get('outroPath'):assert x[max(0,len(x)-12),12,16,2]>150,(key,'outro sequence')
   if key=='forced-portrait':assert x[len(x)//2,:3].mean()<3 and x[len(x)//2,12,16,0]>180
   if key in ['transition-none','intro-only','outro-only','prior-voiceover']:
    src=audio(root/request['mainPath']);out=audio(p);source_streams=probe(root/request['mainPath'])['streams'];sv=next(s for s in source_streams if s['codec_type']=='video');sa=next(s for s in source_streams if s['codec_type']=='audio');oa=next(s for s in streams if s['codec_type']=='audio')
    intro_duration=float(next(s for s in probe(root/request['introPath'])['streams'] if s['codec_type']=='video')['duration']) if request.get('introPath') else 0
    offset=round(rate*(intro_duration+float(video.get('start_time',0))-float(oa.get('start_time',0))+float(sa.get('start_time',0))-float(sv.get('start_time',0))));start=round(rate*.3);end=round(rate*1.3);reference=src[start:end];radius=round(rate/30)
    window=out[offset+start-radius:offset+end+radius];scores=np.correlate(window.astype(float),reference.astype(float),'valid');shift=int(np.argmax(scores))-radius;best=correlation(reference,out[offset+start+shift:offset+end+shift])
    assert best>.97,(key,best);row.update(mainAudioCorrelation=best,waveformAlignmentWithinOneVideoFrameMilliseconds=shift*1000/rate,audioComparisonSampleRate=rate)
   if key=='silent-main':assert float(np.max(np.abs(audio(p))))<1e-5
  evidence.append(row)
 for key in ['title','subtitle','cta','font-literal-path']:
  difference=float(np.abs(decoded[key]-decoded['plain-red']).mean());assert difference>.25,(key,difference);next(r for r in evidence if r['key']==key)['textPixelDifference']=difference
 assert decoded['literal-text'][15].std()>20
 for key in ['transition-fade','transition-fadeblack','transition-fadewhite','transition-wipeleft','transition-slideup','transition-circleopen']:
  window=decoded[key][23:31];baseline=decoded['transition-none'][23:31];difference=float(np.abs(window-baseline).mean());assert difference>2,(key,difference);next(r for r in evidence if r['key']==key)['transitionWindowDifference']=difference
 for a in source['sources']:assert sha(root/a['path'])==a['sha256']
 for a in source['priorProducers']:assert sha(Path(a['archivePath']))==a['sha256']==sha(root/a['path'])
 result={'rows':evidence,'sourcesUnchanged':True,'actualPriorGreenScreenAndVoiceoverReuseVerified':True,'naturalCreativeQualityVerified':False}
 reuse=root/'intro-outro-reuse.json'
 if reuse.exists():
  reused=json.loads(reuse.read_text())['results'];assert {r['key'] for r in reused}=={'cut','normalized'}
  for r in reused:
   for a in r['envelope']['value']['artifacts']:p=root/a['path'];assert a['sha256']=='sha256:'+sha(p)
  cut=frames(root/'outputs/intro-outro-reuse/cut.mp4');base=decoded['transition-none'][42:42+len(cut)];difference=float(np.abs(cut-base).mean());assert abs(len(cut)/30-1.2)<.1 and difference<3
  src=audio(root/'outputs/intro-outro/prior-voiceover.mp4');normalized=audio(root/'outputs/intro-outro-reuse/normalized.wav');corr=correlation(src,normalized);assert corr>.97
  result.update(actualDownstreamCutAndNormalizationVerified=True,downstreamCutFrameDifference=difference,downstreamNormalizationCorrelation=corr)
 return result
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();a.output.write_text(json.dumps(verify(a.workspace),ensure_ascii=False,indent=2)+'\n')
