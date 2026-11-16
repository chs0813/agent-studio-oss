"""Normal credential-check cases with the original SDK HTTP boundary mocked; no account calls."""
import json
import os
import sys
import unittest
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / "resources/plugins/launch/agent-studio.easel/modules"
sys.path.insert(0, str(MODULES))
import content_wechat

ENV = {"WECHAT_APP_ID": "wxFixture", "WECHAT_APP_SECRET": "fixtureCredentialSecret"}


class CredentialCheck(unittest.TestCase):
    def execute(self):
        return content_wechat.execute(None, {"operation": "accounts.wechat.check"})

    def test_missing_credentials_do_not_load_sdk_or_make_requests(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(content_wechat, "token_sdk") as load:
            value = self.execute()
        self.assertEqual(value["status"], "not_configured")
        self.assertFalse(value["configured"])
        load.assert_not_called()

    def sdk_check(self, response=None, error=None, bridge=False):
        if bridge:
            import content_bridge
        sdk = content_wechat.token_sdk()
        kwargs = {"side_effect": error} if error else {"return_value": SimpleNamespace(status_code=200, json=lambda: response)}
        with patch.dict(os.environ, ENV, clear=True), patch.object(sdk.requests, "get", **kwargs) as get, \
             patch.object(sdk, "_save_token_cache", side_effect=AssertionError("No credential cache writes")), \
             patch.object(sdk, "get_config", side_effect=AssertionError("No plaintext YAML credentials")):
            if bridge:
                with tempfile.TemporaryDirectory(prefix="easel-wechat-") as directory:
                    value = content_bridge.execute(Path(directory), {"operation": "accounts.wechat.check"})["value"]
                    self.assertEqual(list(Path(directory).iterdir()), [])
            else:
                value = self.execute()
        get.assert_called_once()
        self.assertEqual(get.call_args.kwargs["params"]["appid"], ENV["WECHAT_APP_ID"])
        self.assertEqual(get.call_args.kwargs["params"]["secret"], ENV["WECHAT_APP_SECRET"])
        self.assertEqual(get.call_args.args[0], sdk.TOKEN_API_URL)
        self.assertNotIn(ENV["WECHAT_APP_SECRET"], json.dumps(value))
        self.assertNotIn("fixtureAccessToken", json.dumps(value))
        return value

    def test_checks_original_sdk_credentials_without_caching_or_returning_token(self):
        value = self.sdk_check({"access_token": "fixtureAccessToken", "expires_in": 7200}, bridge=True)
        self.assertEqual(value["status"], "verified")
        self.assertTrue(value["configured"])

    def test_invalid_credentials_return_safe_failure_not_provider_message(self):
        value = self.sdk_check({"errcode": 40164, "errmsg": ENV["WECHAT_APP_SECRET"]})
        self.assertEqual(value["status"], "failed")

    def test_network_errors_do_not_return_credential_query_strings(self):
        sdk = content_wechat.token_sdk()
        value = self.sdk_check(error=sdk.requests.exceptions.ConnectionError("secret=" + ENV["WECHAT_APP_SECRET"]))
        self.assertEqual(value["status"], "failed")

    def test_empty_access_token_cannot_prove_connection(self):
        self.assertEqual(self.sdk_check({"access_token": ""})["status"], "failed")

    def test_missing_sdk_is_unverifiable_not_a_bad_account(self):
        with patch.dict(os.environ, ENV, clear=True), patch.object(content_wechat, "token_sdk", side_effect=ImportError()):
            self.assertEqual(self.execute()["status"], "unverifiable")

    def test_content_bridge_read_check_does_not_create_data_or_lock(self):
        import content_bridge
        with tempfile.TemporaryDirectory(prefix="easel-wechat-") as directory, patch.dict(os.environ, {}, clear=True):
            root = Path(directory)
            value = content_bridge.execute(root, {"operation": "accounts.wechat.check"})
            self.assertEqual(value["value"]["status"], "not_configured")
            self.assertEqual(value["module"], "easel.content")
            self.assertEqual(len(value["sourceHashes"]), 4)
            self.assertEqual(list(root.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
