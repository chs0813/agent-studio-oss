"""Shared host-tool resolution for the C-scope audio/video verification entries.

The product selects its media executables through `video_runtime.tools` and `tts_runtime.tools`,
which honour ORCA_EASEL_VIDEO_FFMPEG / ORCA_EASEL_VIDEO_FFPROBE / ORCA_EASEL_TTS_* and otherwise
fall back to PATH. Several existing entries indexed those variables directly, so an unconfigured
host failed with a bare `KeyError` instead of the product's own explanation and could not tell
which binary the run actually used. These entries now ask the product owner, so the selected
executable and its reported hash are the same ones the module under test would use.
"""
import sys
from pathlib import Path

MODULES = (Path(__file__).resolve().parents[2]
           / 'resources/plugins/launch/agent-studio.easel/modules')
if str(MODULES) not in sys.path:
    sys.path.insert(0, str(MODULES))


def video_tools():
    from video_runtime import tools
    return tools('VIDEO')


def speech_tools():
    from tts_runtime import tools
    return tools()


def ffmpeg():
    return video_tools()['ffmpeg']['path']


def ffprobe():
    return video_tools()['ffprobe']['path']


def speech_ffmpeg():
    selected = speech_tools()
    if 'ffmpeg' not in selected:
        raise ValueError('Speech verification requires an installed ffmpeg')
    return selected['ffmpeg']['path']


def speech_ffprobe():
    selected = speech_tools()
    if 'ffprobe' not in selected:
        raise ValueError('Speech verification requires an installed ffprobe')
    return selected['ffprobe']['path']
