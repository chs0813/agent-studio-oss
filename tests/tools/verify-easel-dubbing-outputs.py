"""Independent real voice command, measured SRT, grouped timing/action bed and media reuse checks."""
import argparse,array,hashlib,json,math,os,re,subprocess
from pathlib import Path
import runpy as _host_tools;HOST=_host_tools.run_path(str(Path(__file__).with_name('easel-production-host-tools.py')))
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def srt(file):
 text=file.read_text();rows=[]
 def seconds(raw):
  h,m,s=raw.replace(',','.').split(':');return int(h)*3600+int(m)*60+float(s)
 for start,end,body in re.findall(r'(\d+:\d+:\d+,\d+) --> (\d+:\d+:\d+,\d+)\n(.*?)(?=\n\s*\n|\Z)',text,re.S):rows.append((seconds(start),seconds(end),body.strip()))
 return rows
def verify(root):
 source=json.loads((root/'dubbing-source.json').read_text());results=json.loads((root/'dubbing-results.json').read_text())['results'];queries=json.loads((root/'dubbing-queries.json').read_text());reuse=json.loads((root/'dubbing-reuse.json').read_text())['results'];lines=json.loads((root/'outputs/dubbing/lines.json').read_text())['lines'];assert len(lines)==4
 assert [r['speaker'] for r in lines]==['旁白','林策','苏晚','旁白']
 for fixture in source['fixtures']:assert sha(root/fixture['path'])==fixture['sha256']
 assert queries['cast-check']['value']['data']['valid'] and queries['validate']['value']['data']['valid'];assert queries['shot-durations']['value']['durationAuthority']=='estimated';assert queries['layout']['value']['durationAuthority']=='provided';assert queries['selftest']['value']['originalReport'].count('[PASS]')>20
 ff=HOST['speech_ffmpeg']();probe=HOST['speech_ffprobe']()
 def decoded(file,ss=None,t=None,selector='0:a:0',fmt='f32le'):
  args=[ff,'-v','error','-i',str(file)]
  if ss is not None:args+=['-ss',str(ss),'-t',str(t)]
  args+=['-map',selector]
  args+=['-ac','1','-ar','8000'] if fmt=='f32le' else []
  return subprocess.check_output([*args,'-f',fmt,'-'])
 checked=[]
 for row in [*results,*reuse]:
  v=row['envelope']['value'];assert v.get('status')=='passed'
  for a in v['artifacts']:
   p=root/a['path'];assert sha(p)==a['sha256'].removeprefix('sha256:') and p.stat().st_size==a['bytes']
  if row['key'] in {'dub','grouped'}:
   assert v['durationAuthority']=='measured' and len(v['resolvedVoices'])==3 and len(v['lineReports'])==4
   for i,r in enumerate(v['lineReports']):
    assert r['speaker']==lines[i]['speaker'] and r['text']==lines[i]['text'];assert r['resolvedEngine']=='edge' and r['durationSec']>0;assert r['speechBackend']['id']=='easel-tts'
    assert any('edge-tts' in Path(command[0]).name and r['voice'] in command for command in v['executedCommands'])
   actual=srt(root/next(a['path'] for a in v['artifacts'] if a['path'].endswith('.srt')));assert len(actual)==4
   timing=json.loads((root/'outputs/dubbing/grouped.timing.json').read_text()) if row['key']=='grouped' else None;cursor=0
   for i,(start,end,text) in enumerate(actual):
    report=v['lineReports'][i];label=lines[i]['text'] if lines[i]['speaker']=='旁白' else lines[i]['speaker']+'：'+lines[i]['text'];assert text==label
    expected=timing['lines'][i]['start'] if timing else cursor;assert abs(start-expected)<.003;assert abs((end-start)-report['durationSec'])<.003;cursor=end+source['gap']
   if timing:
    assert timing['total']==28 and timing['shot_durations']==source['clipDurations'];assert all(c['speaker']==lines[i]['speaker'] for i,c in enumerate(timing['lines']))
    quiet=decoded(root/'outputs/dubbing/grouped.mp3',25.2,2);assert quiet and quiet==b'\0'*len(quiet)
   checked.append(row['key'])
  if row['key']=='silent':
   assert v['resolvedVoices']==[] and v['lineReports']==[] and v['emptySubtitle']['bytes']==0 and len(v['artifacts'])==2;assert (root/v['emptySubtitle']['path']).read_bytes()==b'';quiet=decoded(root/'outputs/dubbing/silent.mp3');assert quiet and quiet==b'\0'*len(quiet);checked.append('silent')
 assert set(checked)=={'dub','grouped','silent'}
 mixed=root/'outputs/dubbing-reuse/mixed.wav';video=root/'outputs/dubbing-reuse/voice-video.mp4';info=json.loads(subprocess.check_output([probe,'-v','error','-show_streams','-show_format','-of','json',str(video)]));assert any(s['codec_type']=='audio' for s in info['streams']);assert abs(float(info['format']['duration'])-28)<.3
 assert decoded(video,selector='0:v:0',fmt='md5')==decoded(root/'inputs/dubbing/silent.mp4',selector='0:v:0',fmt='md5')
 a=array.array('f');a.frombytes(decoded(mixed));b=array.array('f');b.frombytes(decoded(video));size=min(len(a),len(b));cross=sum(a[i]*b[i] for i in range(size));power_a=sum(a[i]*a[i] for i in range(size));power_b=sum(b[i]*b[i] for i in range(size));correlation=cross/math.sqrt(power_a*power_b);assert correlation>.97,correlation
 return {'status':'passed','actualResolvedVoices':3,'spokenLines':4,'measuredSpeakerSrtVerified':True,'groupedActionBedsVerified':True,'emptySubtitleHonestlyReported':True,'selectedTtsOwnerObserved':True,'audioMixAndVideoReuseVerified':True,'decodedVideoUnchanged':True,'audioCorrelation':correlation,'naturalQualityVerified':False,'lipSyncVerified':False,'closedProviderPositiveVerified':False}
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();r=verify(a.workspace);a.output.write_text(json.dumps(r,ensure_ascii=False,indent=2));print(json.dumps(r))
