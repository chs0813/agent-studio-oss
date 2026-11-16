"""Host-selected speech tools and bounded credential-safe execution evidence."""
from media_tool_selection import executable as media_executable
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from types import SimpleNamespace
from urllib.parse import urlsplit

from content_paths import digest,inside


def redact(value):
    text=str(value)
    for name,secret in os.environ.items():
        if secret and name.upper().endswith(('API_KEY','TOKEN','PASSWORD','SECRET')):
            text=text.replace(secret,'[redacted]')
    return re.sub(r'(https?://)[^\s/@]+(?::[^\s/@]*)?@',r'\1[redacted]@',text)


def tools():
    selected={}
    for name,variable in [('edge-tts','EDGE'),('ffmpeg','FFMPEG'),('ffprobe','FFPROBE')]:
        configured=os.environ.get('ORCA_EASEL_TTS_'+variable)
        found=media_executable(name,configured)
        if configured and not Path(configured).is_file():raise ValueError('Configured speech tool is missing: '+variable)
        if found and Path(found).is_file():
            path=Path(found).resolve(strict=True)
            try:version=subprocess.check_output([str(path),'--version' if name=='edge-tts' else '-version'],text=True).splitlines()[0]
            except (OSError,subprocess.CalledProcessError,IndexError) as error:raise ValueError('Speech tool version probe failed: '+name) from error
            selected[name]={'path':str(path),'sha256':digest(path),'version':version}
    return selected


def bind(original,selected,commands,paths=None,voices=None,explicit_voice=None):
    def which(name):return selected[name]['path'] if name in selected else shutil.which(name)
    def run(args,**options):
        if paths and len(args)>1 and Path(str(args[1])).name=='voice_clone.py':
            from voice_child_owner import execute
            return execute(paths,args,commands,voices if voices is not None else [])
        actual=[selected[args[0]]['path'] if args[0] in selected else args[0],*args[1:]]
        commands.append([redact(arg) for arg in actual])
        options['env']={**options.get('env',os.environ),'PYTHONDONTWRITEBYTECODE':'1'}
        result=subprocess.run(actual,**options)
        # The closed provider may read keys from its own env file; don't surface raw upstream errors.
        if any(Path(str(arg)).name=='voice_clone.py' for arg in actual) and result.returncode:
            return subprocess.CompletedProcess(actual,result.returncode,'',
                'Closed speech provider failed; check host VOICE_PROVIDER/VOICE_API_KEY references and voice ID')
        return result
    namespace=original['cmd_speak'].__globals__
    namespace['subprocess']=SimpleNamespace(run=run,TimeoutExpired=subprocess.TimeoutExpired)
    namespace['shutil']=SimpleNamespace(**{**vars(shutil),'which':which})
    gateway_auto = (os.environ.get('VOICE_PROVIDER') == 'openai-compatible'
                    and os.environ.get('VOICE_MODEL') == 'auto'
                    and urlsplit(os.environ.get('VOICE_BASE_URL', '')).hostname in {'localhost', '127.0.0.1', '::1'})
    if gateway_auto:
        namespace['_closed_voice_id']=lambda voice:explicit_voice
    elif explicit_voice and not re.search(r'-.*Neural$',explicit_voice):
        namespace['_closed_voice_id']=lambda voice:explicit_voice
    if paths:
        import tempfile
        def temporary(*args,**options):
            folder=paths.workspace/'outputs';folder.mkdir(parents=True,exist_ok=True);inside(paths.workspace,folder,existing=True)
            options.setdefault('dir',str(folder));return tempfile.TemporaryDirectory(*args,**options)
        namespace['tempfile']=SimpleNamespace(TemporaryDirectory=temporary,NamedTemporaryFile=tempfile.NamedTemporaryFile)


def probe(file,selected,commands):
    if 'ffprobe' not in selected:raise ValueError('Speech export verification requires installed ffprobe')
    args=[selected['ffprobe']['path'],'-v','error','-show_format','-show_streams','-of','json',str(file)]
    commands.append(args);data=json.loads(subprocess.check_output(args,text=True))
    audio=next((s for s in data['streams'] if s['codec_type']=='audio'),None)
    if audio is None:raise ValueError('Speech output has no actual audio stream')
    return {'path':str(file),'size_bytes':file.stat().st_size,'duration_sec':float(data['format']['duration']),
            'codec':audio['codec_name'],'sample_rate':int(audio['sample_rate']),'channels':audio['channels']}
