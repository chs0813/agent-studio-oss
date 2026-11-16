"""Test-only current-source line counts, not a production media implementation."""
import hashlib,json,os,runpy,sys,trace,uuid
from pathlib import Path
sys.dont_write_bytecode=True
bridge=Path(sys.argv[1]).resolve();sys.path.insert(0,str(bridge.parent));sys.argv=sys.argv[1:]
directory=os.environ.get('ORCA_EASEL_HIGHLIGHTS_COVERAGE_DIR')
if not directory:runpy.run_path(str(bridge),run_name='__main__')
else:
 tracer=trace.Trace(count=1,trace=0,ignoredirs=[sys.base_prefix,sys.prefix])
 try:tracer.runfunc(runpy.run_path,str(bridge),run_name='__main__')
 finally:
  names={'content_highlights.py','highlights_request.py','highlights_runtime.py','highlights_task.py'}
  rows=[{'path':p,'line':line,'count':count} for (p,line),count in tracer.results().counts.items() if Path(p).name in names and Path(p).parent==bridge.parent]
  hashes={str(bridge.parent/n):hashlib.sha256((bridge.parent/n).read_bytes()).hexdigest() for n in names if (bridge.parent/n).is_file()}
  d=Path(directory);d.mkdir(parents=True,exist_ok=True);(d/(uuid.uuid4().hex+'.json')).write_text(json.dumps({'sourceHashes':hashes,'rows':rows}))
