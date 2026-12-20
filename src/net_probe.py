"""Standard-library Python adapter for the adjacent net-probe Node CLI."""

import json
from pathlib import Path
import subprocess


def gather(*, fields=None, services=None, ip=None, mmdb=(), trace=False,
           target=None, offline=False, timeout=None, verbose=False):
    """Return a versioned report. Provider failures remain in observations."""
    cli = Path(__file__).resolve().parents[1] / "bin" / "net-probe.js"
    args = ["node", str(cli), "--json"]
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
