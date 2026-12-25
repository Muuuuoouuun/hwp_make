"""Fix the account server and signing public key into a Premium build.

    python scripts/write_premium_config.py -- https://account.example.com PUBLIC_KEY [PUBLIC_KEY ...]

The public key comes from ``python scripts/manage_premium.py public-key`` on the server.
Neither value is secret. The private signing key must never be on the build machine.
"""
from __future__ import annotations

import argparse
import base64
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.online_account import _account_server


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("server")
    parser.add_argument("public_key", nargs="+")
    parser.add_argument("--allow-local", action="store_true", help="accept http://127.0.0.1 for a test build")
    parser.add_argument("--output", type=Path, default=ROOT / "tmp" / "premium-build" / "premium_config.json")
    args = parser.parse_args()
    try:
        server = _account_server(args.server)
    except RuntimeError:
        parser.error("계정 서버는 https 주소여야 합니다.")
    if not server.startswith("https://") and not args.allow_local:
        parser.error("이 PC 주소로는 배포판을 만들 수 없습니다. 시험용이면 --allow-local을 붙여 주세요.")
    for key in args.public_key:
        try:
            valid = len(base64.b64decode(key + "=" * (-len(key) % 4), altchars=b"-_", validate=True)) == 32
        except ValueError:
            valid = False
        if not valid:
            parser.error("공개키 형식이 아닙니다. 서버에서 manage_premium.py public-key로 다시 확인해 주세요.")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps({"server": server, "public_keys": args.public_key}, indent=2), encoding="utf-8")
    print(f"{server} · 공개키 {len(args.public_key)}개 → {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
