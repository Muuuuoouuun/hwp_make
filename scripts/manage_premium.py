"""Local operator tool until billing exists.

python scripts/manage_premium.py public-key
python scripts/manage_premium.py grant teacher@example.com --days 30 --note "베타"
python scripts/manage_premium.py end teacher@example.com
"""

from __future__ import annotations

import argparse
from datetime import datetime
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app import premium_lease
from app.web_devices import Devices
from app.web_store import Store


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("public-key", help="앱에 넣을 공개키 출력")
    grant = sub.add_parser("grant", help="이용권 부여(남은 기간에 더함)")
    grant.add_argument("email")
    grant.add_argument("--days", type=int, required=True)
    grant.add_argument("--note", default="")
    end = sub.add_parser("end", help="이용권 즉시 종료")
    end.add_argument("email")
    end.add_argument("--note", default="")
    args = parser.parse_args()
    devices = Devices(Store())
    if args.command == "public-key":
        print(premium_lease.public_key(devices.private_key()))
        return
    try:
        if args.command == "grant":
            until = devices.grant(args.email, args.days, args.note)
            print("이용권을 부여했습니다. 만료: " + datetime.fromtimestamp(until).strftime("%Y-%m-%d %H:%M"))
        else:
            devices.end(args.email, args.note)
            print("이용권을 종료했습니다. 온라인 기기에는 하루 안에, 오프라인 기기에는 유예가 끝날 때 반영됩니다.")
    except ValueError as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
