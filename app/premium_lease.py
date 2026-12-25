"""Signed Premium leases shared by the account server and the local app.

The server signs a short lease with its private key; the app only holds the
public key, so publishing this source does not let anyone issue leases. The app
itself is open source and can be rebuilt without the check: the lease protects
what our server provides, it is not copy protection.

``cryptography`` is imported lazily: the offline Basic build does not ship it.
"""

from __future__ import annotations

import base64
import binascii
import json
from typing import Any


VERSION = 1
AUDIENCE = "hwp-make-desktop"
RENEW_SECONDS = 24 * 60 * 60  # the app asks for a new lease once a day
LEASE_SECONDS = 7 * 24 * 60 * 60  # after this the app asks the user to go online
OFFLINE_SECONDS = 14 * 24 * 60 * 60  # Premium editing stops this long after the last check
FEATURES = ("exam.compose", "exam.edit", "exam.generate")


class LeaseError(ValueError):
    """The lease is malformed, forged, or meant for another device."""


def _encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _decode(text: str) -> bytes:
    try:
        return base64.b64decode(text + "=" * (-len(text) % 4), altchars=b"-_", validate=True)
    except (binascii.Error, ValueError) as exc:
        raise LeaseError("lease encoding") from exc


def new_private_key() -> str:
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    return _encode(Ed25519PrivateKey.generate().private_bytes_raw())


def public_key(private_key: str) -> str:
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    return _encode(Ed25519PrivateKey.from_private_bytes(_decode(private_key)).public_key().public_bytes_raw())


def issue(
    private_key: str, *, account: str, name: str, installation: str, premium_until: float | None, now: float,
) -> str:
    """Sign a lease. Without a current entitlement it carries no features."""
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    active = premium_until is not None and premium_until > now
    # Paid time is never extended by going offline.
    limit = premium_until if active else now + OFFLINE_SECONDS
    payload = {
        "v": VERSION,
        "aud": AUDIENCE,
        "sub": account,
        "name": name,
        "dev": installation,
        "features": list(FEATURES) if active else [],
        "premium_until": premium_until,
        "iat": now,
        "exp": min(now + LEASE_SECONDS, limit),
        "offline_until": min(now + OFFLINE_SECONDS, limit),
    }
    body = _encode(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    signature = Ed25519PrivateKey.from_private_bytes(_decode(private_key)).sign(body.encode("ascii"))
    return f"{body}.{_encode(signature)}"


def verify(token: str, public_keys: list[str], installation: str) -> dict[str, Any]:
    """Return the payload if one of our keys signed it for this installation.

    Several public keys are accepted so the server key can be replaced. Expiry is
    the caller's decision, because an expired lease still identifies the account.
    """
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

    if not isinstance(token, str) or token.count(".") != 1 or not token.isascii():
        raise LeaseError("lease format")
    body, signature = token.split(".")
    raw_signature = _decode(signature)
    for key in public_keys:
        try:
            Ed25519PublicKey.from_public_bytes(_decode(key)).verify(raw_signature, body.encode("ascii"))
            break
        except InvalidSignature:
            continue
    else:
        raise LeaseError("lease signature")
    try:
        payload = json.loads(_decode(body))
        times = [float(payload[key]) for key in ("iat", "exp", "offline_until")]
        ok = (
            payload["v"] == VERSION
            and payload["aud"] == AUDIENCE
            and payload["dev"] == installation
            and isinstance(payload["sub"], str)
            and isinstance(payload["name"], str)
            and isinstance(payload["features"], list)
            and times[0] <= times[1] <= times[2]
        )
    except (KeyError, TypeError, ValueError) as exc:
        raise LeaseError("lease payload") from exc
    if not ok:
        raise LeaseError("lease payload")
    return payload
