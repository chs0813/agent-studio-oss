"""Compare actual ASR segments, role topic choices and original chapter delivery semantics."""
import argparse,hashlib,json,re
from pathlib import Path
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def verify(root):
 source=json.loads((root/'chapters-source.json').read_text());assert sha(root/source['videoPath'])==source['videoSha256'];assert source['syntheticInstructionalFixture']
 asr=json.loads((root/'chapters-asr.json').read_text());assert asr['info']['value']['modelAvailability']['base']['ready'];assert asr['transcribe']['value']['status']=='passed'
 transcript=json.loads((root/'outputs/chapters-asr/transcript.json').read_text());assert Path(transcript['source']).resolve()==(root/source['videoPath']).resolve();segments=transcript['segments'];assert segments
 plan=json.loads((root/'chapters-plan.json').read_text());assert len(plan)==3 and plan[0]['start']==0
 # The three input sections have distinct topic shifts; chosen boundaries must come from actual ASR.
 for index,c in enumerate(plan):
  assert 6<=len(c['title'])<=16 and not re.match('第[一二三123]+[部分章节]',c['title'])
  if index:assert any(abs(c['start']-s['start'])<.02 for s in segments);assert abs(c['start']-source['ttsProducers'][index]['placedStart'])<8,(c,segments)
  topic_terms=[('录','錄','降噪','人声'),('混音','配乐','配樂'),('字幕','识别','識別')][index];assert any(t in c['title'] for t in topic_terms),c
 results=json.loads((root/'chapters-results.json').read_text())['results'];assert len(results)==3
 for row in results:
  v=row['envelope']['value'];assert v['chapters']==plan and v['platform']==row['key'];assert abs(v['durationSec']-191)<.1;assert v['backend']['id']=='easel-chapters'
  for a in v['artifacts']:
   p=root/a['path'];assert sha(p)==a['sha256'].removeprefix('sha256:') and p.stat().st_size==a['bytes']
  folder=root/'outputs'/('chapters-'+row['key']);assert json.loads((folder/'chapters.json').read_text())==plan
  lines=(folder/'chapters.txt').read_text().splitlines();assert len(lines)==3
  for c,line in zip(plan,lines):
   seconds=int(c['start']);assert line==f'{seconds//60:02d}:{seconds%60:02d} '+c['title']
  assert (folder/'transcript.txt').read_text()=='\n'.join(s['text'] for s in segments)+'\n'
 return {'status':'passed','platformFormats':3,'actualTimedAsrVerified':True,'roleSemanticTopicBoundariesVerified':True,'platformActivationVerified':False,'naturalQualityVerified':False}
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();r=verify(a.workspace);a.output.write_text(json.dumps(r,ensure_ascii=False,indent=2));print(json.dumps(r))
