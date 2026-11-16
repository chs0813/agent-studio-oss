"""Bind pristine highlight and reframe calls to the configured host video runtime."""
import argparse,runpy,shutil,subprocess
from pathlib import Path
from types import SimpleNamespace
from reframe_runtime import bind as bind_reframe
def bind(original,selected,commands):
 ns=original['cmd_cut'].__globals__;reframes=[]
 def run(args,**options):
  actual=[selected[args[0]]['path'] if args[0] in selected else args[0],*args[1:]];commands.append(actual.copy());return subprocess.run(actual,**options)
 ns['subprocess']=SimpleNamespace(run=run,DEVNULL=subprocess.DEVNULL,PIPE=subprocess.PIPE)
 ns['shutil']=SimpleNamespace(which=lambda n:selected[n]['path'] if n in selected else shutil.which(n),copy=shutil.copy)
 def reframe(clip,ratio,mode,out):
  module=runpy.run_path(str(Path(__file__).with_name('vendor')/'shared/scripts/reframe.py'));face=bind_reframe(module,selected,commands)
  module['cmd_reframe'](argparse.Namespace(input=str(clip),output=str(out),ratio=ratio,mode=mode,size=None,focus_x=.5,focus_y=.5,blur_sigma=25))
  reframes.append({'ratio':ratio,'strategy':mode,**({'faceDetection':face} if face else {})})
 ns['_reframe']=reframe
 return reframes
