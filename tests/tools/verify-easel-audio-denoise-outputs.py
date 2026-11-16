"""Measure decoded voice/noise and video packets independently of adapter reports."""
import argparse,hashlib,json,math,os,shlex,subprocess
from pathlib import Path
import numpy as np

MIME={'.wav':'audio/wav','.mp3':'audio/mpeg','.flac':'audio/flac','.aac':'audio/aac','.m4a':'audio/mp4','.mp4':'video/mp4','.mkv':'video/x-matroska','.mov':'video/quicktime'}
sha=lambda path:hashlib.sha256(path.read_bytes()).hexdigest()
FFMPEG=os.environ.get('ORCA_EASEL_AUDIO_FFMPEG','ffmpeg')
FFPROBE=os.environ.get('ORCA_EASEL_AUDIO_FFPROBE','ffprobe')

def decode(path):
 raw=subprocess.check_output([FFMPEG,'-v','error','-i',str(path),'-f','f32le','-ac','1','-ar','8000','pipe:1'])
 values=np.frombuffer(raw,dtype='<f4').astype(float)
 assert np.isfinite(values).all(),'Non-finite decoded audio'
 assert len(values)>16000 and np.max(np.abs(values))>.005,'Silent or truncated audio'
 return values

def probe(path):return json.loads(subprocess.check_output([FFPROBE,'-v','error','-show_streams','-show_format','-of','json',str(path)]))

def packets(path):
 value=json.loads(subprocess.check_output([FFPROBE,'-v','error','-select_streams','v:0','-show_packets','-show_data_hash','sha256','-of','json',str(path)]))
 return [p['data_hash'] for p in value.get('packets',[])]

def measure(clean,signal):
 end=min(len(clean),len(signal))-2400;start=2400
 reference=clean[start:end]
 def score(lag,stride):
  a=reference[::stride];b=signal[start+lag:end+lag:stride]
  return float(np.dot(a,b)/math.sqrt(float(np.dot(a,a)*np.dot(b,b)))) if len(a)==len(b) and np.dot(b,b)>0 else -1
 coarse=max(range(-1600,1601,8),key=lambda lag:score(lag,8))
 lag=max(range(coarse-8,coarse+9),key=lambda lag:score(lag,1));aligned=signal[start+lag:end+lag]
 gain=float(np.dot(reference,aligned)/np.dot(aligned,aligned));voice=np.abs(reference)>.01
 corr=float(np.dot(reference[voice],aligned[voice])/math.sqrt(float(np.dot(reference[voice],reference[voice])*np.dot(aligned[voice],aligned[voice]))))
 silence=[]
 for at in range(0,len(reference)-320,320):
  if np.sqrt(np.mean(reference[at:at+320]**2))<.003:silence.extend(range(at,at+320))
 assert len(silence)>2000,'Fixture has insufficient independently known noise-only regions'
 rms=float(np.sqrt(np.mean((aligned[silence]*gain)**2)))
 error=float(np.mean((reference-aligned*gain)**2));snr=10*math.log10(float(np.mean(reference**2))/error)
 return {'delayMs':lag/8,'voiceCorrelation':corr,'gainNormalizedNoiseRms':rms,'waveformSnrDb':snr}

def verify(workspace,require_reuse=False):
 source=json.loads((workspace/'denoise-source.json').read_text());rows=json.loads((workspace/'denoise-results.json').read_text())['results']
 cases=source['cases'];assert len(rows)==len(cases)==29
 by_key={r['key']:r for r in rows};assert len(by_key)==29 and set(by_key)=={c['key'] for c in cases}
 for entry in source['sources']:assert sha(workspace/entry['path'])==entry['sha256'],'Input or model mutated'
 clean=decode(workspace/'inputs/clean.wav');baselines={};measured={};signals={}
 for case in cases:
  req=case['request'];v=by_key[case['key']]['envelope']['value'];input=workspace/req['inputPath'];out=workspace/req['outputPath'];params=req.get('parameters',{});tier=params.get('tier',2);effective=2 if case['key']=='missing-model-fallback' else tier
  assert v['status']=='passed' and v['kind']=='audio' and v['mode']=='denoise'
  assert v['backend']['id']=='easel-audio-denoise' and v['backend']['capability']=='audio.denoise'
  assert v['requestedTier']==tier and v['effectiveTier']==effective
  assert v['inputSha256']==[sha(input)] and Path(v['inputInfo'][0]['file']).resolve()==input.resolve()
  artifact=v['artifacts'][0];assert len(v['artifacts'])==1 and artifact['path']==req['outputPath']
  assert artifact['sha256']=='sha256:'+sha(out) and artifact['bytes']==out.stat().st_size>100 and artifact['mediaType']==MIME[out.suffix]
  assert v['executedCommands'] and all(shlex.split(c)[0]==v['runtimeTools']['ffmpeg']['path'] for c in v['executedCommands'])
  for tool in v['runtimeTools'].values():assert sha(Path(tool['path']))==tool['sha256']
  p=probe(out);audio=next(s for s in p['streams'] if s['codec_type']=='audio');duration=float(p['format']['duration'])
  # Raw ADTS probe durations are bitrate estimates; actual samples govern tails below.
  if out.suffix!='.aac':assert abs(duration-float(probe(input)['format']['duration']))<.12,(case['key'],'Duration changed or tail missing')
  assert v['outputInfo']['size_bytes']==out.stat().st_size and abs(v['outputInfo']['duration_sec']-duration)<.001
  if out.suffix in ['.mp4','.mkv','.mov']:
   original=packets(input);assert original and packets(out)==original,'Original video payload was not copied'
  if effective==3:
   model=workspace/params['model'];assert v['modelInfo']['sha256']==sha(model)==source['modelProvenance']['sha256']
   assert v['modelInfo']['bytes']==model.stat().st_size and 'arnndn=' in v['executedCommands'][0]
   assert v['compatibility']['kind']=='rnnoise_denoise_eof_boundary'
  if case['key']=='missing-model-fallback':assert 'WARN:' in v['diagnostics'] and 'Tier3 降级为 Tier2' in v['diagnostics'] and 'afftdn=' in v['executedCommands'][0] and 'arnndn=' not in v['executedCommands'][0]
  if req['inputPath'] not in baselines:baselines[req['inputPath']]=measure(clean,decode(input))
  signal=decode(out);assert abs(len(signal)/8000-len(clean)/8000)<.12,'Decoded tail missing'
  signals[case['key']]=signal;m=measure(clean,signal);m['noiseRatio']=m['gainNormalizedNoiseRms']/baselines[req['inputPath']]['gainNormalizedNoiseRms']
  assert m['voiceCorrelation']>.85,(case['key'],'Voice content lost',m)
  if params.get('mix',.8)!=0:assert m['noiseRatio']<.8,(case['key'],'Known noise floor not reduced',m)
  measured[case['key']]=m|{'sampleRate':int(audio['sample_rate']),'decodedSeconds':len(signal)/8000,'sha256':sha(out)}
 # RNNoise mixes must alter real samples, including the intermediate setting.
 for a,b in [('rnn-mix-0','rnn-mix-0.5'),('rnn-mix-0.5','rnn-mix-1')]:
  n=min(len(signals[a]),len(signals[b]));assert np.sqrt(np.mean((signals[a][:n]-signals[b][:n])**2))>.001,'Model mix is ineffective'
 assert measured['rnn-mix-1']['noiseRatio']<measured['rnn-mix-0']['noiseRatio']*.8,'RNNoise model failed to suppress known noise'
 # Same-source reference distinguishes neural and classical filter latency.
 assert abs(measured['wav-tier3']['delayMs']-measured['wav-tier2']['delayMs'])>10,'Tier 2 substituted for Tier 3'
 errors=json.loads((workspace/'denoise-errors.json').read_text());assert errors['invalidModel']['exitCode']==2 and not (workspace/'outputs/denoise/invalid.wav').exists()
 reuse=None
 if require_reuse:
  v=json.loads((workspace/'denoise-reuse.json').read_text())['results'][0]['envelope']['value'];input=workspace/'outputs/denoise/wav-tier3.wav';out=workspace/'outputs/denoise-reuse/normalized.wav'
  assert v['mode']=='normalize' and v['status']=='passed' and v['inputSha256']==[sha(input)]
  assert Path(v['inputInfo'][0]['file']).resolve()==input.resolve()
  a=v['artifacts'][0];assert a['sha256']=='sha256:'+sha(out) and a['bytes']==out.stat().st_size and a['mediaType']=='audio/wav'
  left,right=decode(input),decode(out);n=min(len(left),len(right));corr=float(np.dot(left[:n],right[:n])/math.sqrt(float(np.dot(left[:n],left[:n])*np.dot(right[:n],right[:n]))))
  assert corr>.99 and abs(len(left)-len(right))<800,'Actual denoised signal was not reused';reuse={'actualDenoisedInputHashVerified':True,'waveformCorrelation':corr}
 return {'status':'passed','cases':29,'outputs':measured,'baselines':baselines,'reuse':reuse,'sourceHashesUnchanged':True,'actualVideoPacketsUnchanged':True,'naturalSpeechQualityVerified':False,'waveformSnrImprovementClaimed':False}

if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--require-reuse',action='store_true');a=p.parse_args();a.output.write_text(json.dumps(verify(a.workspace,a.require_reuse),indent=2)+'\n')
