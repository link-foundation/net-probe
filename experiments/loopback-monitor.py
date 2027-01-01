"""Exercise Linux device binding and verified TLS with a temporary local CA."""

import concurrent.futures
from pathlib import Path
import socket
import ssl
import subprocess
import sys
import tempfile
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from src.path_probe import measure


with tempfile.TemporaryDirectory() as tmp:
    key = str(Path(tmp) / "key.pem")
    cert = str(Path(tmp) / "cert.pem")
    subprocess.run([
        "openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt",
        "ec_paramgen_curve:P-256", "-nodes", "-days", "1", "-subj",
        "/CN=loopback", "-addext", "subjectAltName=IP:127.0.0.1",
        "-keyout", key, "-out", cert,
    ], check=True)
    server = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    server.load_cert_chain(cert, key)
    client = ssl.create_default_context(cafile=cert)

    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        listener.settimeout(5)

        def accept():
            with listener.accept()[0] as conn:
                conn.settimeout(5)
                with server.wrap_socket(conn, server_side=True):
                    pass

        # Redirect only the port to avoid a privileged test listener.
        connect = socket.socket.connect

        def local_connect(sock, address):
            assert address == ("127.0.0.1", 443)
            return connect(sock, listener.getsockname())

        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as worker:
            future = worker.submit(accept)
            with patch.object(socket.socket, "connect", local_connect):
                result = measure("lo", socket.if_nametoindex("lo"), "127.0.0.1", 3, client)
            assert result["stage"] == "ok", result
            future.result()
            print(result)
