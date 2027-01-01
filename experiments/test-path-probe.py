"""Deterministic OS socket tests. No real interfaces, DNS or remote traffic."""

from pathlib import Path
import socket
import ssl
import struct
import sys
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from src.path_probe import bind_interface, measure, pair


def check_binding(platform, family, level, option, value):
    sock = MagicMock(family=family)
    with patch("sys.platform", platform):
        bind_interface(sock, "lan", 3)
    sock.setsockopt.assert_called_once_with(level, option, value)


check_binding("darwin", socket.AF_INET, socket.IPPROTO_IP, 25, 3)
check_binding("darwin", socket.AF_INET6, socket.IPPROTO_IPV6, 125, 3)
check_binding("win32", socket.AF_INET, socket.IPPROTO_IP, 31, struct.pack("!I", 3))
check_binding("win32", socket.AF_INET6, socket.IPPROTO_IPV6, 31, struct.pack("=I", 3))

with patch("socket.if_nametoindex", return_value=3), patch("socket.socket") as factory:
    assert "same interface" in pair("lan", "alias", "127.0.0.1", "100")["error"]
    factory.assert_not_called()
    sock = factory.return_value.__enter__.return_value
    sock.family = socket.AF_INET
    context = MagicMock()
    with patch("sys.platform", "linux"), patch.object(socket, "SO_BINDTODEVICE", 25, create=True):
        ok = measure("lan", 3, "127.0.0.1", 1, context)
        assert ok["stage"] == "ok" and ok["error"] is None
        sock.setsockopt.assert_called_once_with(socket.SOL_SOCKET, 25, b"lan\0")
        sock.connect.assert_called_once_with(("127.0.0.1", 443))
        context.wrap_socket.assert_called_once_with(sock, server_hostname="127.0.0.1")
        context.wrap_socket.side_effect = ssl.SSLCertVerificationError()
        assert measure("lan", 3, "::1", 1, context)["error"] == "certificate"
        sock.connect.side_effect = socket.timeout()
        assert measure("lan", 3, "::1", 1, context)["error"] == "timeout"
        sock.reset_mock()
        sock.setsockopt.side_effect = PermissionError(1, "denied")
        assert measure("lan", 3, "::1", 1, context)["stage"] == "interface"
        sock.connect.assert_not_called()
