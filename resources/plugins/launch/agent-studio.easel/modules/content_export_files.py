"""Publish staged exports without replacing files owned by another writer."""
import os


def publish(staged, destinations):
    published = []
    try:
        for rendered, destination in zip(staged, destinations):
            with rendered.open('r+b') as stream:
                os.fsync(stream.fileno())
            os.link(rendered, destination)
            published.append((rendered, destination))
    except Exception:
        for rendered, destination in published:
            if destination.exists() and os.path.samestat(rendered.stat(), destination.stat()):
                destination.unlink()
        raise
