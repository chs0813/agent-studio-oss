"""Specialized replaceable denoise facade; the original audio owner still executes."""
from content_audio import execute_original_audio


def execute(paths,request):
    if set(request)-{'operation','inputPath','outputPath','topic','parameters','mode'} or request.get('mode','denoise')!='denoise':
        raise ValueError('Use original dedicated denoise inputs; original files are always preserved')
    return execute_original_audio(paths,{**request,'operation':'audio.run','mode':'denoise'})
