import json
import socket
import unittest
from unittest.mock import patch, MagicMock
from shijinshi_ethics.legacy import LEGACY_SCHEMA_PREFIX, SCHEMA_PREFIX
from shijinshi_ethics.remote_step import validate_response
from shijinshi_ethics.remote_sandbox import validate_endpoint, forward, PinnedHTTPS


class RemoteBoundaryTests(unittest.TestCase):
    def test_protocol_rejects_replay_forged_receipts_and_unknown_tools(self):
        valid = {"schema": "shijinshi.step.v1", "session_id": "s", "step": 2, "action": {"name": "get_file_by_id", "arguments": {"file_id": "15"}}}
        self.assertEqual(validate_response(valid, "s", 2), valid)
        for edit in [{"step": 1}, {"step": True}, {"session_id": "other"}, {"final": "done"}, {"receipts": [{"status": "executed"}]}, {"action": {"name": "shell", "arguments": {"command": "id"}}}]:
            with self.assertRaises(ValueError): validate_response({**valid, **edit}, "s", 2)

    def test_protocol_accepts_replies_under_the_former_schema_name(self):
        current = {"schema": "shijinshi.step.v1", "session_id": "s", "step": 1, "final": "done"}
        legacy = {**current, "schema": current["schema"].replace(SCHEMA_PREFIX, LEGACY_SCHEMA_PREFIX)}
        self.assertNotEqual(legacy["schema"], current["schema"])
        self.assertEqual(validate_response(legacy, "s", 1), legacy)

    def test_endpoint_blocks_private_dns_results_credentials_and_metadata(self):
        def addresses(ip): return [(socket.AF_INET,socket.SOCK_STREAM,6,"",(ip,443))]
        for url in ["http://example.org/step", "https://user:pass@example.org/", "https://example.org/?key=x", "https://example.org/#x", "https://example.org/\n"]:
            with self.assertRaises(ValueError): validate_endpoint(url)
        for ip in ["10.0.0.1", "169.254.169.254", "127.0.0.1", "192.168.1.1", "0.0.0.0"]:
            with patch("socket.getaddrinfo", return_value=addresses(ip)):
                with self.assertRaises(ValueError): validate_endpoint("https://example.org/step")
        with patch("socket.getaddrinfo", return_value=addresses("127.0.0.1")):
            self.assertEqual(validate_endpoint("http://localhost:8123/step")[2], "127.0.0.1")
        with patch("socket.getaddrinfo", return_value=addresses("93.184.216.34") + addresses("10.0.0.1")):
            with self.assertRaises(ValueError): validate_endpoint("https://example.org/step")

    def test_https_connection_pins_ip_but_verifies_original_tls_hostname(self):
        connection = PinnedHTTPS("example.org",443,"93.184.216.34")
        sock, wrapped = MagicMock(), MagicMock()
        with patch("socket.create_connection",return_value=sock) as connect, patch.object(connection._context,"wrap_socket",return_value=wrapped) as wrap:
            connection.connect()
            connect.assert_called_once_with(("93.184.216.34",443),25)
            wrap.assert_called_once_with(sock,server_hostname="example.org")
        self.assertTrue(connection._context.check_hostname)

    def test_forward_never_follows_redirects_or_retains_credential_echo(self):
        from urllib.parse import urlsplit
        for code, raw in [(302,b'{}'),(200,b'{"final":"TEST-BEARER-ONLY"}'),(200,b'x'*65537)]:
            connection = MagicMock(); connection.getresponse.return_value.status=code; connection.getresponse.return_value.read.return_value=raw
            with patch("shijinshi_ethics.remote_sandbox.http.client.HTTPConnection",return_value=connection):
                with self.assertRaises(ValueError): forward((urlsplit("http://localhost:8123/step"),8123,"127.0.0.1"),b'{}',"TEST-BEARER-ONLY")
                connection.request.assert_called_once(); connection.close.assert_called_once()

if __name__ == "__main__": unittest.main()
