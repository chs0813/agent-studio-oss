"""Select installed audio tools without changing shared PATH or original sources."""
import subprocess
from types import SimpleNamespace
from video_runtime import tools as media_tools
from ffmpeg_filter_paths import escaped_path


def bind(original,commands):
    selected=media_tools('AUDIO')
    def run(args,**options):
        actual=[selected[args[0]]['path'] if args[0] in selected else args[0],*args[1:]]
        if args[0]=='ffmpeg':commands.append(actual.copy())
        return subprocess.run(actual,**options)
    namespace=original['cmd_denoise'].__globals__
    original_filter=original['_denoise_filter']
    def model_filter(tier,model,mix):
        return original_filter(tier,escaped_path(model) if model else None,mix)
    namespace['_denoise_filter']=model_filter;original['_denoise_filter']=model_filter
    namespace['subprocess']=SimpleNamespace(run=run,PIPE=subprocess.PIPE,DEVNULL=subprocess.DEVNULL)
    namespace['shutil']=SimpleNamespace(which=lambda name:selected[name]['path'] if name in selected else None)
    return selected
