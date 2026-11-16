"""Observe original detection/render commands and repair demonstrated timeline boundaries."""
import json,shutil,subprocess
from pathlib import Path
from types import SimpleNamespace

def probe(path,selected,commands):
 args=[selected['ffprobe']['path'],'-v','error','-show_streams','-show_format','-of','json',str(path)];commands.append(args.copy())
 try:r=json.loads(subprocess.check_output(args,stderr=subprocess.DEVNULL))
 except (subprocess.CalledProcessError,ValueError) as error:raise ValueError('Beat-sync media could not be decoded') from error
 streams=r.get('streams',[]);video=next((s for s in streams if s['codec_type']=='video'),None)
 return {'durationSeconds':float(r.get('format',{}).get('duration',0)),'width':video['width'] if video else 0,'height':video['height'] if video else 0,'hasAudio':any(s['codec_type']=='audio' for s in streams),'bytes':Path(path).stat().st_size}

def bind(original,selected,commands,items,every,building):
 namespace=original['cmd_build'].__globals__;detect=namespace['_detect_beats'];segment=namespace['_seg_clip'];events={};segments=[]
 videos={str(p) for p in items if p.suffix.lower() in original['_VID_EXT']}
 def run(args,**options):
  actual=[selected[args[0]]['path'] if args[0] in selected else args[0],*args[1:]]
  if args[0]=='ffmpeg' and '-i' in actual:
   i=actual.index('-i')
   source=actual[i+1]
   if source in videos:
    flags=['-stream_loop','-1']
    if Path(source).suffix.lower()=='.avi':flags+=['-fflags','+genpts']
    actual[i:i]=flags
   elif Path(source).suffix.lower()=='.gif' and '-loop' in actual:
    loop=actual.index('-loop');actual[loop:loop+2]=['-stream_loop','-1']
  commands.append(actual.copy());return subprocess.run(actual,**options)
 def detected(music,fallback):
  beats,tempo,used=detect(music,fallback)
  events.update(beats=beats,tempo=tempo,usedFallback=used)
  if not building:return beats,tempo,used
  # Original omitted [0, first detected cut], shifting all video relative to music.
  cuts=beats[::every]
  if cuts and cuts[0]>0:cuts=[0.0,*cuts]
  return cuts,tempo,used
 def rendered(source,duration,width,height,effect,out):
  start=sum(s['end']-s['start'] for s in segments)
  segments.append({'source':str(source),'start':start,'end':start+duration})
  return segment(source,duration,width,height,effect,out)
 namespace['subprocess']=SimpleNamespace(run=run,DEVNULL=subprocess.DEVNULL,PIPE=subprocess.PIPE)
 namespace['shutil']=SimpleNamespace(which=lambda name:selected[name]['path'] if name in selected else shutil.which(name))
 namespace['_detect_beats']=detected;namespace['_seg_clip']=rendered
 return events,segments
