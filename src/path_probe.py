"""Socket options missing from Node's net API. Never retry on the default route."""

from concurrent.futures import ThreadPoolExecutor
import errno
import json
import signal
import socket
import ssl
import struct
import sys
import time


def bind_interface(sock, name, index):
    ipv6 = sock.family == socket.AF_INET6
    level = socket.IPPROTO_IPV6 if ipv6 else socket.IPPROTO_IP
    if sys.platform.startswith("linux"):
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, name.encode() + b"\0")
    elif sys.platform == "darwin":
        # Darwin <netinet/in.h> IP_BOUND_IF and <netinet6/in6.h> IPV6_BOUND_IF
        sock.setsockopt(level, 125 if ipv6 else 25, index)
    elif sys.platform == "win32":
        # Winsock IP_UNICAST_IF takes network byte order, IPV6_UNICAST_IF host order.
        sock.setsockopt(level, 31, struct.pack("=I" if ipv6 else "!I", index))
    else:
        raise OSError(errno.ENOTSUP, "interface binding unavailable")


def measure(name, index, target, timeout, context):
    result = dict(index=index, stage="interface", connectMs=None, tlsMs=None, error=None)
    if index is None:
        return dict(result, error="missing-interface")
    family = socket.AF_INET6 if ":" in target else socket.AF_INET
    try:
        with socket.socket(family, socket.SOCK_STREAM) as sock:
            bind_interface(sock, name, index)
            if socket.if_nametoindex(name) != index:
                return dict(result, error="changed-interface")
            sock.settimeout(timeout)
            result["stage"] = "connect"
            start = time.monotonic()
            sock.connect((target, 443))
            connected = time.monotonic()
            result["connectMs"] = round((connected - start) * 1000, 3)
            result["stage"] = "tls"
            remaining = timeout - (connected - start)
            if remaining <= 0:
                raise socket.timeout()
            sock.settimeout(remaining)
            with context.wrap_socket(sock, server_hostname=target):
                result["tlsMs"] = round((time.monotonic() - connected) * 1000, 3)
                result["stage"] = "ok"
    except (socket.timeout, TimeoutError):
        result["error"] = "timeout"
    except ssl.SSLCertVerificationError:
        result["error"] = "certificate"
    except ssl.SSLError:
        result["error"] = "tls"
    except OSError as exc:
        result["error"] = errno.errorcode.get(exc.errno, "socket-error")
    return result


def pair(direct, vpn, target, timeout):
    indices = []
    for name in (direct, vpn):
        try:
            indices.append(socket.if_nametoindex(name))
        except OSError:
            indices.append(None)
    if indices[0] and indices[0] == indices[1]:
        return {"error": "direct and VPN names resolve to the same interface"}
    context = ssl.create_default_context()
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = {
            role: pool.submit(measure, name, index, target, int(timeout) / 1000, context)
            for role, name, index in zip(("direct", "vpn"), (direct, vpn), indices)
        }
        return {role: future.result() for role, future in futures.items()}


if __name__ == "__main__":
    # The parent finishes and logs the in-flight pair on Ctrl-C.
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    print(json.dumps(pair(*sys.argv[1:])))
