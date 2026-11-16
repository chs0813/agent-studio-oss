"""Reuse configured video tools in the original visualizer function namespace."""
import json,os,shutil,subprocess
from pathlib import Path
from types import SimpleNamespace
from content_paths import digest
from media_fonts import resolve_font
from video_runtime import tools


from ffmpeg_filter_paths import escaped_path


def bind(original,selected,commands,title_directory):
    title_file=title_directory/'literal-title.txt';font_paths=[]
    def title(text):
        title_file.write_text(text,encoding='utf-8');return 'EASEL_LITERAL_TITLE_FILE'
    def font(explicit=None):
        selected_font=resolve_font(original['cmd_render'].__globals__['_FONT_CANDIDATES'],explicit);font_paths.append(selected_font);return selected_font

    def run(args,**options):
        actual=[selected[args[0]]['path'] if args[0] in selected else args[0],*args[1:]]
        if '-filter_complex' in actual and title_file.exists():
            index=actual.index('-filter_complex')+1
            graph=actual[index].replace("text='EASEL_LITERAL_TITLE_FILE'",'textfile='+escaped_path(title_file)+':expansion=none')
            for selected_font in font_paths:
                graph=graph.replace("fontfile='"+selected_font+"'",'fontfile='+escaped_path(selected_font))
            actual[index]=graph
        commands.append(actual.copy());return subprocess.run(actual,**options)
    namespace=original['cmd_render'].__globals__
    namespace['_esc']=title;namespace['_find_font']=font
    namespace['subprocess']=SimpleNamespace(run=run,DEVNULL=subprocess.DEVNULL,PIPE=subprocess.PIPE)
    namespace['shutil']=SimpleNamespace(which=lambda name:selected[name]['path'] if name in selected else shutil.which(name))
    return Path(resolve_font(namespace['_FONT_CANDIDATES'],
                             os.environ.get('ORCA_EASEL_VISUALIZER_FONT')))


def summary(file,selected,commands):
    args=[selected['ffprobe']['path'],'-v','error','-show_format','-show_streams','-of','json',str(file)];commands.append(args)
    value=json.loads(subprocess.check_output(args,text=True));video=next((s for s in value['streams'] if s['codec_type']=='video'),None)
    audio=next((s for s in value['streams'] if s['codec_type']=='audio'),None)
    return {'file':str(file),'size_bytes':file.stat().st_size,'duration_sec':float(value['format'].get('duration',0)),
            'video':None if video is None else {'codec':video['codec_name'],'width':video['width'],'height':video['height']},
            'audio':None if audio is None else {'codec':audio['codec_name'],'sample_rate':int(audio['sample_rate']),'channels':audio['channels']}}
