"""Independent real cloud preset speech and existing-consumer owner checks; no clone-quality inference."""
import argparse,array,hashlib,json,math,os,re,subprocess
from pathlib import Path
import runpy as _host_tools;HOST=_host_tools.run_path(str(Path(__file__).with_name('easel-production-host-tools.py')))
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def verify(root):
 source=json.loads((root/'voice-source.json').read_text());queries=json.loads((root/'outputs/voice-queries.json').read_text());results=json.loads((root/'outputs/voice-results.json').read_text())['results'];reuse=json.loads((root/'outputs/voice-reuse.json').read_text())['results'];backends=json.loads((root/'outputs/voice-backends.json').read_text());assert len(queries)==7 and len(results)==5
 assert all(r['value']['bindings']['voice.clone']=='easel-voice-clone' for r in backends.values());assert queries['minimax']['value']['data']['configured'];assert queries['providers']['value']['data']['accessVerified'] is False;assert 'selftest 通过' in queries['selftest']['value']['originalReport']
 for name in ['minimax','dashscope','fish-audio','openai-compatible','gemini']:assert queries[name]['value']['data']['accessVerified'] is False and queries[name]['value']['executedRequests']==[]
 for f in source['fixtures']:assert sha(root/f['path'])==f['sha256']
 ff=HOST['speech_ffmpeg']();probe=HOST['speech_ffprobe']();cloud=[];codecs={}
 def decode(file,selector='0:a:0',fmt='f32le'):
  args=[ff,'-v','error','-i',str(file),'-map',selector]
  if fmt=='f32le':args+=['-ac','1','-ar','8000']
  return subprocess.check_output([*args,'-f',fmt,'-'])
 for row in [*results,*reuse]:
  v=row['envelope']['value'];assert v['status']=='passed'
  for a in v['artifacts']:
   p=root/a['path'];assert sha(p)==a['sha256'].removeprefix('sha256:') and p.stat().st_size==a['bytes'] and a['bytes']>0
   if p.suffix in {'.mp3','.wav'}:
    info=json.loads(subprocess.check_output([probe,'-v','error','-show_streams','-show_format','-of','json',str(p)]));codec=next(s['codec_name'] for s in info['streams'] if s['codec_type']=='audio');assert float(info['format']['duration'])>0;codecs[a['path']]=codec;pcm=decode(p);assert any(pcm)
  if row['key']=='plan':
   assert not v['data']['externalExecuted'] and v['executedRequests']==[] and v['data']['sample']['durationSec']==12 and v['data']['sampleRightsMustBeUserConfirmed'];assert v['data']['sample']['sha256']==sha(root/source['sample'])
  elif row['key'] in {'mp3','wav'}:
   assert v['kind']=='voice' and v['backend']['id']=='easel-voice-clone';assert v['data']['provider']=='minimax' and v['data']['voiceId']==source['publicVoiceId'] and v['data']['sampleCloningVerified'] is False;cloud+=v['executedRequests'];m=v['executedRequests'][0]['requestMetadata'];assert m['model']==source['model'] and m['voiceId']==source['publicVoiceId'];assert m['emotion']==('surprised' if row['key']=='mp3' else 'happy');assert m['speed']==(1.1 if row['key']=='mp3' else .95)
  elif row['key']=='dub':
   assert v['kind']=='dubbing' and len(v['lineReports'])==1;line=v['lineReports'][0];assert line['resolvedEngine']=='clone' and line['voice']==source['publicVoiceId'];assert line['voiceBackend']['backend']['id']=='easel-voice-clone';cloud+=line['voiceBackend']['executedRequests'];assert line['durationSec']>0
   expected=json.loads((root/'outputs/voice/lines.json').read_text())['lines'][0]['text'];assert expected in (root/'outputs/voice/dub.srt').read_text()
  elif row['key']=='tts':
   assert v['kind']=='speech' and len(v['voiceCalls'])==1;call=v['voiceCalls'][0];assert call['backend']['id']=='easel-voice-clone';cloud+=call['executedRequests'];assert (root/'outputs/voice/tts.srt').stat().st_size>0
 assert sha(root/'voice-source.json')==sha(root/'outputs/voice-source.json')
 assert len(cloud)==4 and all(c['url']=='https://api.minimax.cn/v1/t2a_v2' and c['providerCode']==0 and 'GroupId' not in c['url'] for c in cloud)
 assert codecs['outputs/voice/public.mp3']=='mp3' and codecs['outputs/voice/public.wav']=='pcm_s16le'
 video=root/'outputs/voice-reuse/voice-video.mp4';mixed=root/'outputs/voice-reuse/mixed.wav';assert decode(video,selector='0:v:0',fmt='md5')==decode(root/source['video'],selector='0:v:0',fmt='md5')
 a=array.array('f');a.frombytes(decode(mixed));b=array.array('f');b.frombytes(decode(video));n=min(len(a),len(b));correlation=sum(a[i]*b[i] for i in range(n))/math.sqrt(sum(a[i]*a[i] for i in range(n))*sum(b[i]*b[i] for i in range(n)));assert correlation>.97,correlation
 return {'status':'passed','actualCloudSpeechCalls':len(cloud),'publicPresetOnly':True,'emotionAndSpeedRequestsObserved':True,'selectedVoiceOwnerConsumersVerified':['direct voice.clone','original multivoice','original closed TTS'],'originalMP3WAVAndSubtitlesVerified':True,'noEnrollmentOrUploadObserved':True,'decodedVideoUnchanged':True,'audioCorrelation':correlation,'sampleCloningVerified':False,'naturalQualityVerified':False,'lipSyncVerified':False}
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();result=verify(a.workspace);a.output.write_text(json.dumps(result,ensure_ascii=False,indent=2));print(json.dumps(result))
