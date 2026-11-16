"""Pin the pristine card renderer to selected host tools and report actual probes."""
import json,shutil,subprocess,tempfile
from pathlib import Path
from types import SimpleNamespace
from content_paths import digest
from media_fonts import resolve_font

def probe(path,selected,commands):
 args=[selected['ffprobe']['path'],'-v','error','-show_streams','-show_format','-of','json',str(path)];commands.append(args.copy())
 try:r=json.loads(subprocess.check_output(args,stderr=subprocess.DEVNULL))
 except (ValueError,subprocess.CalledProcessError) as error:raise ValueError('Intro/outro source could not be decoded') from error
 streams=r.get('streams',[]);video=next((s for s in streams if s.get('codec_type')=='video'),None)
 return {'durationSeconds':float(r.get('format',{}).get('duration',0)),'width':video['width'] if video else 0,'height':video['height'] if video else 0,'hasAudio':any(s.get('codec_type')=='audio' for s in streams),'bytes':Path(path).stat().st_size}

def bind(original,selected,commands):
 ns=original['cmd_card'].__globals__;font={};transition_info={};card=original['cmd_card'];xfade=ns['_concat_xfade'];active=[]
 def token(value):
  escaped=str(value).replace('\\','\\\\').replace("'","\\'").replace(':','\\:')
  for c in ('\\',"'",',',';','[',']'):escaped=escaped.replace(c,'\\'+c)
  return escaped
 def literal_card(args):
  with tempfile.TemporaryDirectory(prefix='.intro-text-',dir=Path(args.output).parent) as directory:
   texts={}
   for key in ['title','subtitle','cta']:
    value=getattr(args,key)
    if value:texts[key]=Path(directory)/(key+'.txt');texts[key].write_text(value,encoding='utf-8')
   active.append((args,texts))
   try:return card(args)
   finally:active.pop()
 def find_font(explicit=None):
  value=resolve_font(ns['_FONT_CANDIDATES'],explicit)
  font.update(path=value,sha256=digest(Path(value)));return value
 def timed_xfade(clips,out,duration,transition):
  durations=[ns['_probe_dur'](p) for p in clips];shortest=min(durations)
  if shortest<=0:raise ValueError('Normalized intro/outro segment has no duration')
  effective=shortest/2 if duration>=shortest else duration
  transition_info.update(effectiveTransDuration=effective,normalizedSegmentDurations=durations)
  return xfade(clips,out,effective,transition)
 def run(args,**options):
  actual=list(args)
  if actual[0] in selected:actual[0]=selected[actual[0]]['path']
  for index,item in list(enumerate(actual)):
   if item=='-loop' and actual[index+1]=='1':
    input_index=actual.index('-i',index)
    if Path(actual[input_index+1]).suffix.lower()=='.gif':actual[index:index+2]=['-stream_loop','-1']
  if active and '-filter_complex' in actual:
   a,texts=active[-1];i=actual.index('-filter_complex')+1
   for key,p in texts.items():
    old="drawtext=fontfile='"+font['path']+"':text='"+ns['_esc'](getattr(a,key))+"':"
    if old not in actual[i]:raise ValueError('Original intro/outro text filter contract changed')
    actual[i]=actual[i].replace(old,'drawtext=fontfile='+token(font['path'])+':textfile='+token(p)+':expansion=none:',1)
  commands.append(actual.copy());return subprocess.run(actual,**options)
 original['cmd_card']=literal_card;ns['cmd_card']=literal_card;ns['_concat_xfade']=timed_xfade;ns['_find_font']=find_font;ns['subprocess']=SimpleNamespace(run=run,DEVNULL=subprocess.DEVNULL,PIPE=subprocess.PIPE)
 ns['shutil']=SimpleNamespace(which=lambda n:selected[n]['path'] if n in selected else shutil.which(n))
 return font,transition_info
