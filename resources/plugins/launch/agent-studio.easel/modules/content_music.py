"""Retired entry retained for existing callers and saved tasks."""
from music_availability import UNAVAILABLE_REASON


def execute(paths, request):
    raise ValueError(UNAVAILABLE_REASON)
