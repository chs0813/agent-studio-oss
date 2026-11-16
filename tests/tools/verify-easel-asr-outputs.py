"""Independent file/time/geometry/word receipts; neither expected cues nor mock ASR."""
import argparse,hashlib,json,os,subprocess,unicodedata
from pathlib import Path
import runpy as _host_tools;HOST=_host_tools.run_path(str(Path(__file__).with_name('easel-production-host-tools.py')))
def sha(file):return hashlib.sha256(file.read_bytes()).hexdigest()
def verify(workspace):
 root=Path(workspace);source=json.loads((root/'asr-source.json').read_text());results=json.loads((root/'asr-results.json').read_text())['results'];assert [r['key'] for r in results]==[r['key'] for r in source['cases']]
 values={r['key']:r['envelope']['value'] for r in results};ff=HOST['ffmpeg']();probe=HOST['ffprobe']();files=[];cues=[]
 for entry in source['files']:assert sha(root/entry['path'])==entry['sha256']
 for entry in source['priorProducers']:assert sha(Path(entry['sourcePath']))==entry['sha256']
 for case in source['cases']:
  value=values[case['key']];assert value['backend']['id']=='easel-faster-whisper'
  for artifact in value['artifacts']:
   file=root/artifact['path'];assert file.is_file() and file.stat().st_size==artifact['bytes'] and 'sha256:'+sha(file)==artifact['sha256'];files.append(artifact['path'])
  if case['request']['mode']=='burn':continue
  assert value['runtimeModel']['localFilesOnly'] is True
  for name,entry in value['runtimeModel']['files'].items():
   model=Path(value['runtimeModel']['path'])/name;assert sha(model)==entry['sha256'] and model.stat().st_size==entry['bytes']
  assert value['transcription']['source']==str((root/case['request']['inputPath']).resolve());assert value['transcription']['num_segments']==len(value['cues'])
  if case['key']=='silence':assert value['status']=='no_speech' and not value['artifacts'] and not (root/'outputs/asr/silence.srt').exists();continue
  assert value['status']=='passed' and value['cues'];previous=0
  for cue in value['cues']:
   assert 0<=cue['start']<cue['end']<=value['transcription']['duration_sec']+.3;assert cue['start']>=previous;previous=cue['start'];assert cue['text'].strip();cues.append(cue)
  text=(root/value['artifacts'][0]['path']).read_text()
  if case['request'].get('format')=='json':assert json.loads(text)['source']==value['transcription']['source']
 assert all(values['audio-'+fmt]['cues']==values['audio-srt']['cues'] for fmt in ['ass','txt','json'])
 for name,w,h in [('audio.ass',1080,1920),('video.ass',640,360),('explicit.ass',1920,1080)]:
  text=(root/'outputs/asr'/name).read_text();assert f'PlayResX: {w}' in text and f'PlayResY: {h}' in text;assert 'Style: Default,Noto Sans CJK SC,' in text and 'Dialogue: 0,' in text
 wrapped=(root/'outputs/asr/wrapped.srt').read_text();bodies=[block.splitlines()[2:] for block in wrapped.strip().split('\n\n')];assert any(len(lines)>1 for lines in bodies);assert all(len(line)<=9 for lines in bodies for line in lines)
 if source['hardBurnAvailable']:
  for fmt in ['ass','srt']:
   value=values['burn-'+fmt];assert value['sources'][1]['sha256']==sha(root/('outputs/asr/video.'+fmt))
   original=root/'inputs/asr/video.mp4';burnt=root/('outputs/asr/burn-'+fmt+'.mp4');moment=(values['video-'+fmt]['cues'][0]['start']+values['video-'+fmt]['cues'][0]['end'])/2
   def frame(file):return subprocess.check_output([ff,'-v','error','-ss',str(moment),'-i',str(file),'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'])
   a,b=frame(original),frame(burnt);assert len(a)==len(b);assert sum(abs(x-y)>30 for x,y in zip(a,b))>100
   def audio(file):return subprocess.check_output([ff,'-v','error','-i',str(file),'-map','0:a:0','-c:a','copy','-f','adts','-'])
   assert audio(original)==audio(burnt)
 actual=''.join(c['text'] for c in values['audio-srt']['cues']);assert '合成' in actual
 return {'cases':len(results),'actualCues':len(cues),'artifacts':len(files),'knownSpeechText':source['knownSpeechText'],'actualBaseTranscript':actual,'perfectAccuracyClaimed':False,'hardBurnVerified':source['hardBurnAvailable'],'naturalQualityVerified':False,'inputAndModelHashesCurrent':True}
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);p.add_argument('--output',type=Path);a=p.parse_args();report=verify(a.workspace);text=json.dumps(report,ensure_ascii=False,indent=2);print(text)
 if a.output:a.output.write_text(text)
