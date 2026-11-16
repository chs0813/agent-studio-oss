"""Pin original slideshow subprocesses and observe real input/output streams."""
import json,shutil,subprocess
from pathlib import Path
from types import SimpleNamespace
from content_paths import digest
from media_fonts import resolve_font

def probe(path,selected,commands):
 args=[selected['ffprobe']['path'],'-v','error','-show_streams','-show_format','-of','json',str(path)];commands.append(args.copy())
 try:r=json.loads(subprocess.check_output(args,stderr=subprocess.DEVNULL))
 except (subprocess.CalledProcessError,ValueError) as error:raise ValueError('Slideshow media could not be decoded') from error
 streams=r.get('streams',[]);video=next((s for s in streams if s['codec_type']=='video'),None)
 return {'durationSeconds':float(r.get('format',{}).get('duration',0)),'width':video['width'] if video else 0,'height':video['height'] if video else 0,'hasAudio':any(s['codec_type']=='audio' for s in streams),'bytes':Path(path).stat().st_size}

def bind(original,selected,commands):
 font={};pending=[]
 ns=original['cmd_build'].__globals__;make_clip=ns['_make_clip']
 def token(value):
  escaped=str(value).replace('\\','\\\\').replace("'","\\'").replace(':','\\:')
  for c in ('\\',"'",',',';','[',']'):escaped=escaped.replace(c,'\\'+c)
  return escaped
 def clip(img,dur,w,h,idx,kenburns,caption,font_path,fit,out):
  if caption:
   textfile=Path(out).with_suffix('.caption.txt');textfile.write_text(caption,encoding='utf-8')
   old="drawtext=fontfile='"+font_path+"':text='"+ns['_esc'](caption)+"':"
   new='drawtext=fontfile='+token(font_path)+':textfile='+token(textfile)+':expansion=none:'
   pending.append((old,new))
  try:return make_clip(img,dur,w,h,idx,kenburns,caption,font_path,fit,out)
  finally:pending.clear()
 def run(args,**options):
  actual=[selected[args[0]]['path'] if args[0] in selected else args[0],*args[1:]]
  if pending and '-vf' in actual:
   i=actual.index('-vf')+1;old,new=pending[-1]
   if old not in actual[i]:raise ValueError('Original slideshow caption filter contract changed')
   actual[i]=actual[i].replace(old,new,1)
  if args[0]=='ffmpeg' and '-i' in actual and Path(actual[actual.index('-i')+1]).suffix.lower()=='.gif' and '-loop' in actual:
   i=actual.index('-loop');actual[i:i+2]=['-stream_loop','-1']
  commands.append(actual.copy());return subprocess.run(actual,**options)
 ns['_make_clip']=clip
 def observed_font(explicit=None):
  path=resolve_font(ns['_FONT_CANDIDATES'],explicit);font.update(path=path,sha256=digest(Path(path)));return path
 ns['_find_font']=observed_font
 ns['subprocess']=SimpleNamespace(run=run,DEVNULL=subprocess.DEVNULL,PIPE=subprocess.PIPE)
 ns['shutil']=SimpleNamespace(which=lambda n:selected[n]['path'] if n in selected else shutil.which(n))
 return font
