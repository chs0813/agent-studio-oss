"""Test-only stdlib trace: preserve actual CLI stdout and record owned adapter lines."""
import builtins,hashlib,json,os,runpy,sys,trace,uuid
from pathlib import Path

sys.argv=sys.argv[1:]
sys.path.insert(0,str(Path(sys.argv[0]).parent))
if os.environ.get('ORCA_EASEL_TEST_LIBROSA_FAIL'):
 original=builtins.__import__
 def imported(name,*args,**kwargs):
  if name=='librosa':raise ImportError('explicit dependency-failure fixture')
  return original(name,*args,**kwargs)
 builtins.__import__=imported
directory=os.environ.get('ORCA_EASEL_BEATSYNC_COVERAGE_DIR')
if not directory:runpy.run_path(sys.argv[0],run_name='__main__')
else:
 tracer=trace.Trace(count=True,trace=False,ignoredirs=[sys.prefix,sys.base_prefix])
 try:tracer.runfunc(runpy.run_path,sys.argv[0],run_name='__main__')
 finally:
  names={'content_beatsync.py','beatsync_request.py','beatsync_runtime.py','beatsync_task.py'}
  rows=[{'path':p,'line':line,'count':count} for (p,line),count in tracer.results().counts.items() if Path(p).name in names]
  hashes={r['path']:hashlib.sha256(Path(r['path']).read_bytes()).hexdigest() for r in rows}
  p=Path(directory);p.mkdir(parents=True,exist_ok=True);(p/(str(uuid.uuid4())+'.json')).write_text(json.dumps({'sourceHashes':hashes,'rows':rows}))
