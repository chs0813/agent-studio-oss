"""Independent checks of actual cues, Agent-authored English, bytes and decoded soft tracks."""
import argparse,hashlib,json,os,re,subprocess
from pathlib import Path
import runpy as _host_tools;HOST=_host_tools.run_path(str(Path(__file__).with_name('easel-production-host-tools.py')))
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def cues(file):
 text=file.read_text();ext=file.suffix
 def seconds(raw):
  h,m,s=raw.replace(',','.').split(':');return int(h)*3600+int(m)*60+float(s)
 if ext=='.ass':
  rows=[]
  for line in text.splitlines():
   if line.startswith('Dialogue:'):
    parts=line.split(',',9);rows.append((seconds(parts[1]),seconds(parts[2]),parts[3],parts[9].replace('\\N','\n')))
  return rows
 rows=[]
 for start,end,body in re.findall(r'(\d+:\d+:\d+[,.]\d+) --> (\d+:\d+:\d+[,.]\d+)[^\n]*\n(.*?)(?=\n\s*\n|\Z)',text,re.S):rows.append((seconds(start),seconds(end),'',body.strip()))
 return rows

def verify(root):
 source=json.loads((root/'subtitles-source.json').read_text());gold=source['goldCues'];results=json.loads((root/'subtitles-results.json').read_text())['results'];english=(root/'outputs/subtitles/english.txt').read_text().splitlines();assert len(english)==len(gold)
 assert 'crab' in english[0].lower(),english
 assert 'module' in english[1].lower() and ('free' in english[1].lower() or 'easil' in english[1].lower()),english
 for prior in source['priorProducers']:assert sha(root/prior['inputPath'])==prior['sha256']
 ff=HOST['ffmpeg']();probe=HOST['ffprobe']();soft=[]
 for row in results:
  key=row['key'];value=row['envelope']['value'];assert value['status']=='passed' and value['backend']['id']=='easel-subtitle-ops'
  for a in value['artifacts']:
   file=root/a['path'];assert sha(file)==a['sha256'].removeprefix('sha256:') and file.stat().st_size==a['bytes']
  if key.startswith(('merge-','build-','convert-')):
   file=root/value['artifacts'][0]['path'];actual=cues(file);bilingual=key.startswith('merge-');ass=file.suffix=='.ass';assert len(actual)==len(gold)*(2 if bilingual and ass else 1),(key,actual)
   for i,cue in enumerate(gold):
    relevant=actual[i*2:i*2+2] if bilingual and ass else [actual[i]]
    for start,end,style,body in relevant:assert abs(start-cue['start'])<=.011 and abs(end-cue['end'])<=.011
    joined='\n'.join(x[3] for x in relevant)
    if not key.startswith('build-'):assert cue['text'] in joined,(key,joined)
    if bilingual or key.startswith('build-'):assert english[i] in joined,(key,joined)
    if bilingual and not ass:
     lines=joined.splitlines();expected=[cue['text'],english[i]] if key.endswith('orig-top') else [english[i],cue['text']];assert lines==expected,(key,lines)
   if bilingual and ass:
    assert 'PlayResX: 1920' in file.read_text() and 'PlayResY: 1080' in file.read_text();assert ',Orig,' in file.read_text() and ',Trans,' in file.read_text()
  if key.startswith('soft-'):
   file=root/value['artifacts'][0]['path'];streams=json.loads(subprocess.check_output([probe,'-v','error','-show_streams','-of','json',str(file)]))['streams'];track=next(s for s in streams if s['codec_type']=='subtitle');assert track['codec_name']==('mov_text' if key=='soft-mp4' else 'subrip');assert track['tags']['language']=='eng'
   demux=subprocess.check_output([ff,'-v','error','-i',str(file),'-map','0:s:0','-f','srt','-']).decode()
   for i,cue in enumerate(gold):assert cue['text'] in demux and english[i] in demux
   for selector in ['0:v:0','0:a:0']:
    def decoded(path):return subprocess.check_output([ff,'-v','error','-i',str(path),'-map',selector,'-f','md5','-'])
    assert decoded(file)==decoded(root/'inputs/subtitles/video.mp4')
   soft.append({'path':str(file),'codec':track['codec_name'],'language':track['tags']['language'],'decodedVideoAndAudioUnchanged':True})
 assert len(results)==len(source['cases']);assert (root/'outputs/subtitles/original-lines.txt').read_text().splitlines()==[c['text'] for c in gold]
 queries=json.loads((root/'subtitles-queries.json').read_text());assert queries['parse']['value']['cues']==queries['ssa']['value']['cues'];assert queries['extract']['value']['lines']==[c['text'] for c in gold];assert '全部通过' in queries['selftest']['value']['originalReport']
 return {'status':'passed','cases':len(results),'softTracks':soft,'agentAuthoredEnglishVerified':True,'hardBurnVerified':False,'naturalQualityVerified':False}
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();result=verify(a.workspace);a.output.write_text(json.dumps(result,ensure_ascii=False,indent=2));print(json.dumps(result))
