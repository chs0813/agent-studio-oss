"""Pin original subprocesses and verify actual foreground/background/output streams."""
import json,shutil,subprocess
from pathlib import Path
from types import SimpleNamespace

def probe(path,selected,commands):
 args=[selected['ffprobe']['path'],'-v','error','-show_streams','-show_format','-of','json',str(path)];commands.append(args.copy())
 try:r=json.loads(subprocess.check_output(args,stderr=subprocess.DEVNULL))
 except (subprocess.CalledProcessError,ValueError) as error:raise ValueError('Chromakey media could not be decoded') from error
 streams=r.get('streams',[]);video=next((s for s in streams if s['codec_type']=='video'),None)
 return {'durationSeconds':float(r.get('format',{}).get('duration',0)),'width':video['width'] if video else 0,'height':video['height'] if video else 0,'hasAudio':any(s['codec_type']=='audio' for s in streams),'bytes':Path(path).stat().st_size}

def bind(original,selected,commands,key_color,foreground=None,background=None):
 clock=None
 if background and background.suffix.lower()=='.avi':
  args=[selected['ffprobe']['path'],'-v','error','-select_streams','v:0','-show_entries','stream=r_frame_rate','-of','default=nk=1:nw=1',str(foreground)];commands.append(args.copy())
  clock=subprocess.check_output(args,stderr=subprocess.DEVNULL,text=True).strip();parts=clock.split('/')
  if len(parts)!=2 or not all(p.isdecimal() and int(p)>0 for p in parts):raise ValueError('AVI background requires a verifiable foreground frame clock')
 if key_color.startswith(('0x','#')):
  code=key_color[2:] if key_color.startswith('0x') else key_color[1:];rgb=[int(code[i:i+2],16) for i in (0,2,4)]
 else:
  args=[selected['ffmpeg']['path'],'-v','error','-f','lavfi','-i','color=c='+key_color+':s=2x2:d=0.04','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'];commands.append(args.copy())
  try:rgb=list(subprocess.check_output(args,stderr=subprocess.DEVNULL)[:3])
  except subprocess.CalledProcessError as error:raise ValueError('Chromakey key color could not be resolved') from error
 spill='green' if rgb[1]>max(rgb[0],rgb[2]) else 'blue' if rgb[2]>max(rgb[0],rgb[1]) else 'none'
 def run(args,**options):
  actual=[selected[args[0]]['path'] if args[0] in selected else args[0],*args[1:]]
  if args[0]=='ffmpeg':
   for i in reversed([j for j,v in enumerate(actual) if v=='-i']):
    if Path(actual[i+1]).suffix.lower()=='.avi':actual[i:i]=['-fflags','+genpts']
  if args[0]=='ffmpeg' and '-filter_complex' in actual:
   i=actual.index('-filter_complex')+1
   if clock:actual[i]=actual[i].replace('[1:v]scale=','[1:v]setpts=PTS-STARTPTS,fps='+clock+',scale=',1)
   if spill=='blue':actual[i]=actual[i].replace('despill=type=green','despill=type=blue:green=0:blue=-1')
   elif spill=='none':actual[i]=actual[i].replace('despill=type=green,','')
  commands.append(actual.copy());return subprocess.run(actual,**options)
 ns=original['cmd_key'].__globals__;ns['subprocess']=SimpleNamespace(run=run,DEVNULL=subprocess.DEVNULL,PIPE=subprocess.PIPE)
 ns['shutil']=SimpleNamespace(which=lambda n:selected[n]['path'] if n in selected else shutil.which(n))
 return spill,clock
