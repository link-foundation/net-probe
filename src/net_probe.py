"""Standard-library Python adapter for the adjacent net-probe Node CLI."""

import json
from pathlib import Path
import subprocess


CLI = Path(__file__).resolve().parents[1] / "bin" / "net-probe.js"


def gather(*, fields=None, services=None, ip=None, mmdb=(), trace=False,
           target=None, offline=False, timeout=None, verbose=False):
    """Return a versioned report. Provider failures remain in observations."""
    args = ["node", str(CLI), "--json"]
    for name, value in (("fields", fields), ("services", services)):
        if value is not None:
            args.extend(["--" + name, value if isinstance(value, str) else ",".join(value)])
    for name, value in (("ip", ip), ("target", target), ("timeout", timeout)):
        if value is not None:
            args.extend(["--" + name, str(value)])
    for database in mmdb:
        args.extend(["--mmdb", str(database)])
    for name, enabled in (("offline", offline), ("trace", trace), ("verbose", verbose)):
        if enabled:
            args.append("--" + name)
    return json.loads(subprocess.check_output(args, encoding="utf-8"))


probe = gather


def monitor(*, direct, vpn, log_file="net-probe.lino", interval=30000,
            count=None, target="1.1.1.1", timeout=3000, verbose=False):
    """Yield paired measurements until count, interruption or generator close."""
    args = ["node", str(CLI), "--monitor", "--json", "--direct", direct,
            "--vpn", vpn, "--log-file", str(log_file), "--interval", str(interval),
            "--target", target, "--timeout", str(timeout)]
    if count is not None:
        args.extend(["--count", str(count)])
    if verbose:
        args.append("--verbose")
    with subprocess.Popen(args, stdout=subprocess.PIPE, encoding="utf-8") as child:
        try:
            for line in child.stdout:
                yield json.loads(line)
            if child.wait():
                raise subprocess.CalledProcessError(child.returncode, args)
        finally:
            if child.poll() is None:
                child.terminate()
