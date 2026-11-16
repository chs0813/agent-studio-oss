"""Pristine slideshow.py through the existing media registry and atomic export owner."""
import contextlib,io,runpy,tempfile
from pathlib import Path
from types import SimpleNamespace
from content_export_files import publish
from content_paths import digest,inside
from video_runtime import tools
from slideshow_request import prepare
from slideshow_runtime import bind,probe

ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/slideshow.py'
def execute(paths,request):
 fields=prepare(paths,request);original=runpy.run_path(str(ORIGINAL));selected=tools('VIDEO');commands=[];font=bind(original,selected,commands)
 stdout,stderr=io.StringIO(),io.StringIO();result={'kind':'slideshow','mode':request['mode'],'status':'passed','sourceAuthority':'shared/scripts/slideshow.py','runtimeTools':selected,'executedCommands':commands,'artifacts':[]}
 def invoke(function,args):
  try:
   with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):original[function](args)
  except SystemExit as error:raise ValueError('Original slideshow failed: '+stderr.getvalue().strip()) from error
 if fields is None:invoke('cmd_selftest',None)
 else:
  items,files,output,params=fields;sources=[*items,*[p for p in files.values() if p]];hashes=[digest(p) for p in sources]
  for p in items:
   info=probe(p,selected,commands)
   if not info['width'] or not info['height']:raise ValueError('Slideshow image has no decodable frames')
  if files['bgmPath']:
   info=probe(files['bgmPath'],selected,commands)
   if not info['hasAudio'] or info['durationSeconds']<=0:raise ValueError('Slideshow BGM has no nonempty audio stream')
  output.parent.mkdir(parents=True,exist_ok=True);inside(paths.workspace,output.parent,existing=True)
  with tempfile.TemporaryDirectory(prefix='.slideshow-',dir=output.parent) as directory:
   staged=Path(directory)/output.name
   args=SimpleNamespace(input=[str(p) for p in items],images_dir=None,output=str(staged),size=params['size'],per=params.get('per',3),transition=params.get('transition','fade'),trans_duration=params.get('transDuration',.7),bgm=str(files['bgmPath']) if files['bgmPath'] else None,bgm_volume=params.get('bgmVolume',.8),captions=params.get('captions'),captions_file=str(files['captionsFile']) if files['captionsFile'] else None,no_kenburns=params.get('noKenburns',False),fit=params.get('fit','pad'),font=str(files['fontPath']) if files['fontPath'] else None)
   invoke('cmd_build',args);info=probe(staged,selected,commands)
   if not info['hasAudio'] or not info['width'] or info['durationSeconds']<=0:raise ValueError('Slideshow did not produce real audio/video')
   if any(digest(p)!=h for p,h in zip(sources,hashes)):raise ValueError('Slideshow source changed during render')
   publish([staged],[output])
  per=max(.8,params.get('per',3));td=max(.2,params.get('transDuration',.7));td=per/2 if td>=per else td
  transition=params.get('transition','fade') if len(items)>1 else 'none'
  result.update(inputInfo={'sources':[{'path':str(p),'sha256':h} for p,h in zip(sources,hashes)]},outputInfo=info,imageCount=len(items),size=params['size'],per=per,transition=transition,transDuration=td if transition!='none' else 0,hasBgm=bool(files['bgmPath']),kenburns=not params.get('noKenburns',False),artifacts=[{'path':output.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(output),'bytes':output.stat().st_size,'mediaType':'video/mp4'}])
 result.update(fontInfo=font,originalReport=stdout.getvalue(),diagnostics=stderr.getvalue())
 return result
