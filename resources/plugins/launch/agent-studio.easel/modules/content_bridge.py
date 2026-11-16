#!/usr/bin/env python3
"""One JSON CLI for the content workshop and native Agent/Workflow callers."""
import argparse
from contextlib import nullcontext
import hashlib
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True

from content_paths import ContentPaths
import content_assets
import content_conversation
import content_wechat
import content_output_metadata
import content_profiles
import content_templates
import content_skills
import content_migrations
import content_planning
import content_publication
import content_breakdown
import content_trends
import content_rss
import content_news
import content_text
import content_documents
import content_gzh
import content_mindmap
import content_infographic
import content_data_report
import content_charts
import content_attribution
import content_tracking
import content_publish_analysis
import content_publish_log
import content_workflows
import content_cards
import content_audio
import media_backends
import content_xhs_note
import content_production_results
import production_video_script
import content_environment
import content_studio_doctor


def execute(workspace: Path, request: dict) -> dict:
    if not isinstance(request, dict) or not isinstance(request.get("operation"), str):
        raise ValueError("A structured content operation is required")
    paths = ContentPaths(workspace, create=request.get('operation') not in {'environment.doctor', 'outputs.project', 'accounts.wechat.check', 'chat.sessions', 'chat.prepare', 'profiles.buildTask'})
    operation = request.get("operation", "")
    handlers = {"paperslides": media_backends.execute, "voice": media_backends.execute, "dubbing": media_backends.execute, "chapters": media_backends.execute, "subtitles": media_backends.execute, "asr": media_backends.execute, "highlights": media_backends.execute, "reframe": media_backends.execute, "introoutro": media_backends.execute, "chromakey": media_backends.execute, "slideshow": media_backends.execute, "beatsync": media_backends.execute, "music": media_backends.execute, "profiles": content_profiles.execute, "templates": content_templates.execute,
                "assets": content_assets.execute, "skills": content_skills.execute, "workflows": content_workflows.execute,
                "migrations": content_migrations.execute, "schedule": content_planning.execute,
                "ideas": content_planning.execute, "breakdown": content_breakdown.execute, "trends": content_trends.execute,
                "rss": content_rss.execute, "news": content_news.execute,
                "text": content_text.execute, "documents": content_documents.execute,
                "mindmap": content_mindmap.execute, "infographic": content_infographic.execute, "data-report": content_data_report.execute,
                "cards": content_cards.execute, "audio": content_audio.execute,
                "media": media_backends.configure, "video": media_backends.execute, "tts": media_backends.execute}
    handlers.update({"videogates": media_backends.execute, "motion": media_backends.execute, "clipify": media_backends.execute, "xhs": content_xhs_note.execute, "batch": media_backends.execute, "shortvideo": media_backends.execute, "aivideo": media_backends.execute, "image": media_backends.execute,
                     "attribution": content_attribution.execute, "tracking": content_tracking.execute, "publish-analysis": content_publish_analysis.execute,
                     "publish-log": content_publish_log.execute,
                     "script": production_video_script.execute,
                     "production": content_production_results.execute})
    handlers['charts'] = content_charts.execute
    handlers['accounts'] = content_wechat.execute
    handlers['chat'] = content_conversation.execute
    handlers['publication'] = content_publication.execute
    handlers['gzh'] = content_gzh.execute
    handlers['outputs'] = content_output_metadata.execute
    handlers['environment'] = content_studio_doctor.execute if operation == 'environment.doctor' else content_environment.execute
    handler = handlers.get(operation.split(".")[0])
    if not handler:
        raise ValueError("Unknown content operation")
    # Dependency probes only read an atomic binding snapshot; do not block content writers.
    with nullcontext() if operation in {'environment.check', 'environment.doctor', 'outputs.project', 'accounts.wechat.check', 'chat.sessions', 'chat.prepare', 'profiles.buildTask'} else paths.lock():
        value = handler(paths, request)
        if operation in content_production_results.OPERATIONS and not (operation == "batch.run" and request.get("mode") == "preview") and not (operation == "image.remove-bg" and request.get("mode") == "check") and not (operation == "xhs.run" and request.get("mode") == "check") and (operation not in {"tts.run", "music.run"} or bool(value.get("artifacts"))):
            value = content_production_results.record(paths, request, value)
    return {"workspace": {"path": str(paths.workspace), "name": paths.workspace.name},
            "module": "easel.content", "sourceHashes": {
                name: hashlib.sha256(Path(__file__).with_name("vendor").joinpath(name).read_bytes()).hexdigest()
                for name in (("persona.py", "templates.py", "calendar_ops.py")
                             if operation.split(".")[0] in {"schedule", "ideas"}
                             else ("persona.py", "templates.py", "trends.py") if operation.startswith("trends.")
                             else ("persona.py", "templates.py", "rss_digest.py") if operation.startswith("rss.")
                             else ("persona.py", "templates.py", "news/fetch_news.py", "news/daily_briefing.py", "news/rss_parser.py") if operation.startswith("news.")
                             else ("persona.py", "templates.py", "wordcount.py") if operation.startswith("text.")
                             else ("persona.py", "templates.py", "doc_convert.py") if operation.startswith("documents.")
                             else ("persona.py", "templates.py", "assets.py") if operation.startswith("assets.")
                             else ("persona.py", "templates.py", "skills/infographic/scripts/gif_chart.py", "shared/scripts/output_paths.py") if operation.startswith("infographic.")
                             else ("persona.py", "templates.py", "skills/data-report/scripts/report.py", "shared/scripts/render_card.py") if operation.startswith("data-report.")
                             else ("persona.py", "templates.py", "shared/scripts/render_card.py", "skills/card-design/scripts/card_audit.py") if operation.startswith("cards.")
                             else ("persona.py", "templates.py", *value['backend']['sourceHashes']) if operation.startswith(("audio.","video.","tts.","aivideo.","image."))
                             else ("persona.py", "templates.py", "mindmap.py") if operation.startswith("mindmap.")
                             else ("persona.py", "templates.py", "assets.py") if operation.startswith("assets.")
                             else ("persona.py", "templates.py", "easel/commands/doctor.py") if operation == 'environment.doctor'
                             else ("persona.py", "templates.py", "skills/skill-wechat-publisher/scripts/wechat_token.py", "skills/skill-wechat-publisher/scripts/config.py") if operation == 'accounts.wechat.check'
                             else ("persona.py", "templates.py", "profile_baseline.py") if operation == "profiles.buildTask" or (operation == "profiles.create" and "form" in request)
                             else ("persona.py", "templates.py"))}, "value": value}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--workspace", required=True)
    parser.add_argument("--request", help="JSON request, otherwise read structured stdin")
    args = parser.parse_args()
    try:
        request = json.loads(args.request) if args.request else json.load(sys.stdin)
        result = execute(Path(args.workspace), request)
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"Content operation failed: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
