"""Collect CLI line coverage while preserving the real SystemExit status."""
import os
from pathlib import Path
import pickle
import runpy
import sys
import trace

counts = Path(os.environ['ORCA_EASEL_TRACE_COUNTS'])
if not counts.exists():
    counts.write_bytes(pickle.dumps(({}, {}, {})))
target = Path(sys.argv[1]).resolve()
sys.argv = sys.argv[1:]
sys.path.insert(0, str(target.parent))
tracer = trace.Trace(count=True, trace=False, infile=str(counts))
try:
    tracer.runfunc(runpy.run_path, str(target), run_name='__main__')
finally:
    result = tracer.results()
    counts.write_bytes(pickle.dumps((result.counts, result.calledfuncs, result.callers)))
