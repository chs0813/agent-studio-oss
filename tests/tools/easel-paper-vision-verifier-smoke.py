"""Recovered tool failures remain evidence; every distinct image still needs success."""
import hashlib
import importlib.util
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

SOURCE = Path(__file__).with_name("verify-easel-paper-vision.py")
SPEC = importlib.util.spec_from_file_location("paper_vision", SOURCE)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class VisionReceipts(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        home = self.root / "home/.hermes"
        home.mkdir(parents=True)
        (home / "config.yaml").write_text(
            "model:\n  default: agent-gateway-auto\nauxiliary:\n  vision:\n"
            "    provider: agent-gateway\n    model: auto\n"
        )
        images = [f"image-{i}.png" for i in range(4)]
        hashes = {}
        for name in images:
            (self.root / name).write_bytes(b"unit-test-input:" + name.encode())
            hashes[name] = hashlib.sha256((self.root / name).read_bytes()).hexdigest()
        (self.root / "input.json").write_text(json.dumps({"images": images, "hashes": hashes}))
        self.connection = sqlite3.connect(home / "state.db")
        self.connection.execute("create table messages(id integer primary key, session_id text, "
                                "role text, content text, tool_calls text, tool_call_id text, "
                                "tool_name text, timestamp real)")
        calls = [{"id": name, "function": {"name": "vision_analyze", "arguments": json.dumps({
            "image_url": str(self.root / name)})}} for name in images]
        calls.insert(0, {"id": "bad-region", "function": {"name": "vision_analyze",
                      "arguments": json.dumps({"image_url": str(self.root / images[0])})}})
        self.connection.execute("insert into messages values(1,'session','assistant','',?,null,null,1)",
                                (json.dumps(calls),))
        self.connection.execute("insert into messages values(2,'session','tool',?,null,"
                                "'bad-region','vision_analyze',2)",
                                (json.dumps({"success": False, "error": "Invalid zero-area region"}),))
        for index, name in enumerate(images):
            self.connection.execute("insert into messages values(?,'session','tool',?,null,?,"
                                    "'vision_analyze',?)", (index + 3, json.dumps({"success": True,
                                    "analysis": "An actual native tool analysis of the distinct image."}),
                                    name, index + 3))
        self.connection.commit()

    def tearDown(self):
        self.connection.close()
        self.temporary.cleanup()

    def test_recovered_failure_is_retained_with_four_successes(self):
        result = MODULE.verify(self.root, "session")
        self.assertEqual(len(result["actualVisionReceipts"]), 4)
        self.assertEqual(len(result["failedVisionReceipts"]), 1)
        self.assertFalse(result["gatewayRouteAuditAccepted"])

    def test_duplicate_success_cannot_replace_missing_image(self):
        self.connection.execute("delete from messages where tool_call_id='image-3.png'")
        self.connection.commit()
        with self.assertRaises(AssertionError):
            MODULE.verify(self.root, "session")

    def test_changed_image_is_rejected(self):
        (self.root / "image-1.png").write_bytes(b"changed")
        with self.assertRaises(AssertionError):
            MODULE.verify(self.root, "session")


if __name__ == "__main__":
    unittest.main()
