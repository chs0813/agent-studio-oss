"""Select host-configured video tools without mutating a shared runtime or PATH."""
from media_tool_selection import executable as media_executable
import os
from pathlib import Path
import shutil
import sys

from content_paths import digest
from video_silence_filters import synchronized_graph
from video_text_font import bind_font, literal_font


def tools(namespace='VIDEO'):
    result={}
    for name in ['ffmpeg','ffprobe']:
        configured=os.environ.get('ORCA_EASEL_'+namespace+'_'+name.upper())
        executable=media_executable(name,configured)
        if not executable or not Path(executable).is_file():
            raise ValueError('Original '+namespace.lower()+' requires installed '+name+'; configure ORCA_EASEL_'+namespace+'_'+name.upper())
        path=Path(executable).resolve(strict=True)
        result[name]={'path':str(path),'sha256':digest(path)}
    return result


def bind(original,selected,commands,mode):
    run=original['_run'];quiet=original['_run_quiet']
    font_assets=[]
    if mode=='text':bind_font(original,font_assets)
    def command(args):
        actual=[selected[args[0]]['path'] if args[0] in selected else args[0],*args[1:]]
        # Observed palettegen diff omitted the green scene; full retains the actual source colors.
        if mode=='gif' and '-vf' in actual:
            index=actual.index('-vf')+1
            actual[index]=actual[index].replace('palettegen=stats_mode=diff','palettegen=stats_mode=full')
        if mode in {'silence-cut','mute-cut'} and '-filter_complex' in actual:
            index=actual.index('-filter_complex')
            help_result=quiet(command(['ffmpeg','-h','full']))
            if help_result.returncode:
                raise ValueError('Cannot inspect selected FFmpeg filter-file support')
            graph=synchronized_graph(actual[index+1])
            script=Path(actual[-1]).with_suffix('.silence-filter.txt')
            script.write_text(graph,encoding='utf-8')
            flag='-filter_complex_script' if '-filter_complex_script ' in help_result.stdout else '-/filter_complex'
            actual[index:index+2]=[flag,str(script)]
            cadence=['-fps_mode:v','passthrough'] if '-fps_mode' in help_result.stdout else ['-vsync','0']
            actual[-1:-1]=[*cadence,'-enc_time_base:v','1:1000000']
            print('Silence cuts use synchronized trim/atrim + concat; filter SHA256 '+digest(script),file=sys.stderr)
        if mode=='text':literal_font(actual,font_assets)
        commands.append(actual.copy());return actual
    def observed(args,**options):return run(command(args),**options)
    def observed_quiet(args):return quiet(command(args))
    original['cmd_cut'].__globals__['_run']=observed
    original['cmd_cut'].__globals__['_run_quiet']=observed_quiet
    return font_assets
