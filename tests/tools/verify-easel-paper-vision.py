"""Verify actual retained-Hermes tool receipts, not an Agent's report of its calls."""
import argparse
import hashlib
import json
import sqlite3
from pathlib import Path

import yaml


def verify(workspace, session):
    home = workspace / "home/.hermes"
    configuration = yaml.safe_load((home / "config.yaml").read_text())
    assert configuration["model"]["default"] == "agent-gateway-auto"
    assert configuration["auxiliary"]["vision"]["provider"] == "agent-gateway"
    assert configuration["auxiliary"]["vision"]["model"] == "auto"
    source = json.loads((workspace / "input.json").read_text())
    expected = {str(workspace / name) for name in source["images"]}
    assert len(expected) == 4
    for name in source["images"]:
        assert hashlib.sha256((workspace / name).read_bytes()).hexdigest() == source["hashes"][name]
    connection = sqlite3.connect(f"file:{home / 'state.db'}?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row
    try:
        rows = connection.execute(
            "select id,role,content,tool_calls,tool_call_id,tool_name,timestamp "
            "from messages where session_id=? order by id", (session,)
        ).fetchall()
        calls = {}
        for row in rows:
            for call in json.loads(row["tool_calls"] or "[]"):
                function = call.get("function", {})
                if function.get("name") == "vision_analyze":
                    arguments = json.loads(function["arguments"])
                    assert arguments["image_url"] in expected
                    calls[call["id"]] = arguments["image_url"]
        verified = []
        failed = []
        for row in rows:
            if row["role"] == "tool" and row["tool_call_id"] in calls:
                result = json.loads(row["content"])
                if result.get("success") is False:
                    failed.append({"messageId": row["id"], "toolCallId": row["tool_call_id"],
                                   "imagePath": calls[row["tool_call_id"]],
                                   "timestamp": row["timestamp"], "success": False,
                                   "error": result.get("error", "Unknown tool failure")})
                    continue
                assert result.get("success") is True, "Require actual auxiliary vision success"
                assert len(result.get("analysis", "").strip()) > 30
                verified.append({"messageId": row["id"], "toolCallId": row["tool_call_id"],
                                 "imagePath": calls[row["tool_call_id"]],
                                 "timestamp": row["timestamp"], "success": True,
                                 "analysisLength": len(result["analysis"])})
        assert {item["imagePath"] for item in verified} == expected
        return {"status": "passed", "sessionId": session, "configuredAuxiliaryModel": "auto",
                "actualVisionReceipts": verified, "failedVisionReceipts": failed,
                "gatewayRouteAuditAccepted": False}
    finally:
        connection.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--workspace", type=Path, required=True)
    parser.add_argument("--session", required=True)
    arguments = parser.parse_args()
    print(json.dumps(verify(arguments.workspace, arguments.session), ensure_ascii=False))
