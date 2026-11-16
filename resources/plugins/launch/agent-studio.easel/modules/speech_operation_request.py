"""Map workspace speech requests to the original TTS argparse contract."""
from pathlib import Path
import re
from urllib.parse import urlsplit

from content_paths import component,inside

AUDIO={'.mp3':'audio/mpeg','.wav':'audio/wav','.m4a':'audio/mp4'}


def destination(paths,name,extensions):
    if not isinstance(name,str) or Path(name).is_absolute() or Path(name).parts[:1]!=('outputs',):
        raise ValueError('Export speech and subtitles under workspace outputs')
    file=inside(inside(paths.workspace,paths.workspace/'outputs'),paths.workspace/name)
    if file.suffix.lower() not in extensions:raise ValueError('Use original speech/subtitle output format')
    if file.exists() or file.is_symlink():raise ValueError('Speech output already exists')
    return file


def prepare(paths,request,original):
    mode=request.get('mode')
    if mode not in {'speak','voices','selftest'}:raise ValueError('Choose original speak, voices or selftest')
    parameters=request.get('parameters',{})
    if not isinstance(parameters,dict):raise ValueError('Provide original speech parameters')
    allowed={'engine','voice','rate','volume','pitch','format','proxy'} if mode=='speak' else {'all','proxy'} if mode=='voices' else set()
    if set(parameters)-allowed:raise ValueError('Use original parameters for the speech mode')
    args=[mode] if mode!='selftest' else ['--selftest']
    for name,value in parameters.items():
        if name=='all':
            if type(value) is not bool:raise ValueError('Voice list all flag must be boolean')
            if value:args.append('--all')
            continue
        if not isinstance(value,str) or not value or '\x00' in value:raise ValueError('Original speech option must be text')
        if name in {'rate','volume','pitch'} and not re.fullmatch(r'[+-]\d+'+('Hz' if name=='pitch' else '%'),value):
            raise ValueError('Use signed original speech percent/Hz values')
        if name=='proxy':
            url=urlsplit(value)
            if url.scheme not in {'http','https'} or not url.hostname:raise ValueError('Use an HTTP(S) speech proxy')
        args.extend(['--'+name+'='+value])
    if mode!='speak':return args,None,None,None
    text=request.get('text');name=request.get('textPath')
    if (text is None)==(name is None):raise ValueError('Provide exactly one speech text or workspace textPath')
    source=paths.workspace_file(name) if name is not None else None
    text=source.read_text(encoding='utf-8') if source else text
    if not isinstance(text,str) or not text.strip() or '\x00' in text:raise ValueError('Provide nonempty speech text')
    args.extend(['--file',str(source)] if source else ['--text='+text])
    topic=component(request.get('topic',source.stem if source else 'voiceover'))
    file=destination(paths,request.get('outputPath',f'outputs/{topic}/{topic}.mp3'),AUDIO)
    fmt=parameters.get('format','auto')
    if fmt!='auto' and fmt!=file.suffix[1:].lower():raise ValueError('Speech format must match actual output extension')
    subtitle=destination(paths,request['subtitlePath'],{'.srt'}) if request.get('subtitlePath') is not None else None
    original['build_parser']().parse_args([*args,'--output',str(file)])
    return args,file,subtitle,source
