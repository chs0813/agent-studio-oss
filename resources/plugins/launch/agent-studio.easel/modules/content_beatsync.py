"""Pristine beatsync.py behind the existing replaceable media and export owner."""
import contextlib,io,runpy,tempfile
from pathlib import Path
from types import SimpleNamespace
from content_export_files import publish
from content_paths import digest,inside
from video_runtime import tools
from beatsync_request import prepare
from beatsync_runtime import bind,probe

ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/beatsync.py'
def execute(paths,request):
 fields=prepare(paths,request);original=runpy.run_path(str(ORIGINAL));selected=tools('VIDEO');commands=[]
 mode=request['mode'];music,items,output,params=fields if fields else (None,[],None,{})
 events,segments=bind(original,selected,commands,items,params.get('every',2),mode=='build')
 stdout,stderr=io.StringIO(),io.StringIO();result={'kind':'beat_sync','mode':mode,'status':'passed','sourceAuthority':'shared/scripts/beatsync.py','runtimeTools':selected,'executedCommands':commands,'artifacts':[]}
 def invoke(function,args):
  try:
   with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):original[function](args)
  except SystemExit as error:raise ValueError('Original beat-sync failed: '+stderr.getvalue().strip()) from error
 if mode=='selftest':invoke('cmd_selftest',None)
 else:
  sources=[music,*items];hashes=[digest(p) for p in sources];info=probe(music,selected,commands)
  if not info['hasAudio'] or info['durationSeconds']<=0:raise ValueError('Beat-sync music has no nonempty audio stream')
  for material in items:
   media=probe(material,selected,commands)
   if not media['width'] or not media['height'] or (material.suffix.lower() in original['_VID_EXT'] and media['durationSeconds']<=0):raise ValueError('Beat-sync material has no decodable video/image frames')
  result.update(inputInfo={'musicPath':str(music),'durationSeconds':info['durationSeconds'],'sources':[{'path':str(p),'sha256':h} for p,h in zip(sources,hashes)]})
  if mode=='beats':invoke('cmd_beats',SimpleNamespace(music=str(music),fallback_interval=params.get('fallbackInterval',.5)))
  else:
   output.parent.mkdir(parents=True,exist_ok=True);inside(paths.workspace,output.parent,existing=True)
   with tempfile.TemporaryDirectory(prefix='.beatsync-',dir=output.parent) as directory:
    staged=Path(directory)/output.name
    args=SimpleNamespace(input=[str(p) for p in items],images_dir=None,music=str(music),output=str(staged),size=params['size'],every=1,effect=params.get('effect','zoom'),fallback_interval=params.get('fallbackInterval',.5),max_duration=params.get('maxDuration'))
    invoke('cmd_build',args);exported=probe(staged,selected,commands)
    if not exported['hasAudio'] or not exported['width'] or exported['durationSeconds']<=0:raise ValueError('Beat-sync did not produce real audio/video')
    if any(digest(p)!=h for p,h in zip(sources,hashes)):raise ValueError('Beat-sync source changed during render')
    publish([staged],[output])
   result.update(outputInfo=exported,segments=segments,every=params.get('every',2),effect=params.get('effect','zoom'),size=params['size'],artifacts=[{'path':output.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(output),'bytes':output.stat().st_size,'mediaType':'video/mp4'}])
  result.update(events)
 result.update(originalReport=stdout.getvalue(),diagnostics=stderr.getvalue())
 return result
