"""Original parser/renderers with two observed correspondence corrections, no source-byte edits."""
import runpy,shutil,subprocess
from pathlib import Path
from types import SimpleNamespace
ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/subtitle_ops.py'
def load(selected,commands):
 original=runpy.run_path(str(ORIGINAL));ns=original['cmd_parse'].__globals__;state={};legacy=ns['_parse_ass']
 def ass(raw):
  section='';lines=[]
  for line in raw.splitlines():
   text=line.strip()
   if text.startswith('[') and text.endswith(']'):section=text.lower()
   if section=='[events]':lines.append(line)
  return legacy('\n'.join(lines) if any(line.strip().lower()=='[events]' for line in raw.splitlines()) else raw)
 ns['_parse_ass']=ass
 def merge(args):
  cues=ns['parse_file'](ns['_require_input'](args.input));raw=ns['_require_input'](args.trans).read_text(encoding='utf-8',errors='replace');normalized=raw.replace('\r\n','\n');lines=[line.rstrip() for line in normalized.split('\n')] if normalized else []
  if normalized.endswith('\n'):lines.pop()
  while len(lines)>len(cues) and not lines[-1].strip():lines.pop()
  if len(lines)!=len(cues):ns['_die']('译文行数与字幕条数不一致；保持逐行一一对应、不增删空行。',2)
  state.update(translationLineCount=len(lines),emptyTranslationIndices=[i+1 for i,line in enumerate(lines) if not line.strip()])
  for cue,line in zip(cues,lines):
   cue['trans']=line.strip()
   if args.trans_only:cue['text']=cue.get('trans') or cue['text']
  fmt=ns['_fmt_from_out'](args.output,args.format);out=ns['_prep_out'](args.output);ns['_write_subtitle'](cues,out,fmt,bilingual=not args.trans_only,order=args.order,font=args.font);ns['_done'](out,f'({len(cues)} 条字幕 {fmt})');return 0
 ns['cmd_merge']=merge;original['cmd_merge']=merge
 def run(args,**options):
  actual=[selected[args[0]]['path'] if args[0] in selected else args[0],*args[1:]];commands.append(actual.copy());return subprocess.run(actual,**options)
 ns['subprocess']=SimpleNamespace(run=run,DEVNULL=subprocess.DEVNULL,PIPE=subprocess.PIPE);ns['shutil']=SimpleNamespace(which=lambda n:selected[n]['path'] if n in selected else shutil.which(n))
 return original,state
