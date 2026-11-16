"""Pin the original FFmpeg calls; report actual optional face detection and streams."""
import importlib,json,shutil,subprocess
from pathlib import Path
from types import SimpleNamespace
from content_paths import digest
def probe(path,selected,commands,timeout=None):
 args=[selected['ffprobe']['path'],'-v','error','-show_streams','-show_format','-of','json',str(path)];commands.append(args.copy())
 options={'stderr':subprocess.DEVNULL}
 if timeout is not None:options['timeout']=timeout
 try:r=json.loads(subprocess.check_output(args,**options))
 except (subprocess.CalledProcessError,ValueError) as error:raise ValueError('Reframe media could not be decoded') from error
 streams=r.get('streams',[]);video=next((s for s in streams if s['codec_type']=='video'),None)
 return {'durationSeconds':float(r.get('format',{}).get('duration',0)),'width':video['width'] if video else 0,'height':video['height'] if video else 0,'hasAudio':any(s['codec_type']=='audio' for s in streams),'bytes':Path(path).stat().st_size}
def bind(original,selected,commands):
 def run(args,**options):
  actual=[selected[args[0]]['path'] if args[0] in selected else args[0],*args[1:]];commands.append(actual.copy());return subprocess.run(actual,**options)
 ns=original['cmd_reframe'].__globals__;ns['subprocess']=SimpleNamespace(run=run,DEVNULL=subprocess.DEVNULL,PIPE=subprocess.PIPE)
 ns['shutil']=SimpleNamespace(which=lambda n:selected[n]['path'] if n in selected else shutil.which(n))
 face=ns['_face_focus_x'];info={}
 def focus(path,samples=24):
  value=face(path,samples);info.update(samples=samples,focusX=value)
  try:cv=importlib.import_module('cv2')
  except Exception:info['status']='unavailable';return value
  model=Path(cv.data.haarcascades)/'haarcascade_frontalface_default.xml';info.update(opencvVersion=cv.__version__,modelPath=str(model),modelSha256=digest(model))
  if value is not None:info['status']='detected'
  else:
   cap=cv.VideoCapture(str(path));readable=cap.isOpened() and cap.read()[0];cap.release();info['status']='no_face' if readable else 'unreadable'
  return value
 ns['_face_focus_x']=focus
 return info
