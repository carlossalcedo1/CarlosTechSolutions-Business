"""Passkeys: the WebAuthn ceremonies, on top of the store in passkeys.py.

Two of them. Registration (enrolling a device) is the Settings tab's "Add a
passkey" and needs you signed in already. Authentication is the sign-in
page's "Sign in with Passkey", which ends in the same session cookie as a
confirmation code.

Each ceremony is a challenge the server makes and the device signs. The
challenge is kept here, in memory, for five minutes and is good for one
try: the API runs as a single process (--workers 1), and a restart in the
middle of a sign-in costs nothing but tapping the button again.

The relying party is the site itself, from SITE_URL: rp_id nexfixtech.com,
origin https://nexfixtech.com (and www., which the same rp_id covers).
Locally SITE_URL is http://localhost:5173, which WebAuthn also accepts.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
from urllib.parse import urlparse

from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    AuthenticatorTransport,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from .config import Settings
from .login_codes import normalize_username
from .passkeys import PasskeyStore

RP_NAME = "NexFix Admin"
CHALLENGE_SECONDS = 300


class PasskeyError(Exception):
    """A ceremony that didn't verify. The message is safe to show."""


class _Challenges:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._items: dict[tuple[str, str], tuple[bytes, float]] = {}

    def put(self, kind: str, username: str, challenge: bytes) -> None:
        with self._lock:
            now = time.time()
            # Drop the expired ones while we're here; there are only ever a few.
            self._items = {k: v for k, v in self._items.items() if v[1] > now}
            self._items[(kind, username)] = (challenge, now + CHALLENGE_SECONDS)

    def take(self, kind: str, username: str) -> bytes | None:
        """The live challenge, removed as it's handed over: one try each."""
        with self._lock:
            item = self._items.pop((kind, username), None)
        if item is None or item[1] < time.time():
            return None
        return item[0]


challenges = _Challenges()


def relying_party(settings: Settings) -> tuple[str, list[str]]:
    """(rp_id, accepted origins) from SITE_URL."""
    url = urlparse(settings.site_url)
    host = url.hostname or "localhost"
    origin = f"{url.scheme}://{url.netloc}"
    origins = [origin]
    if not host.startswith("www.") and host != "localhost":
        origins.append(f"{url.scheme}://www.{url.netloc}")
    return host, origins


def _user_id(username: str) -> bytes:
    # Stable per admin, and not the username itself: the spec asks that the
    # user handle carry nothing personal.
    return hashlib.sha256(f"nexfix-admin:{username}".encode()).digest()[:16]


def _descriptor(cred: dict) -> PublicKeyCredentialDescriptor:
    transports = []
    for t in cred.get("transports") or []:
        try:
            transports.append(AuthenticatorTransport(t))
        except ValueError:
            pass  # a transport this library doesn't know; it's only a hint
    return PublicKeyCredentialDescriptor(
        id=base64url_to_bytes(cred["credential_id"]), transports=transports or None
    )


# --- registration (signed in, from Settings) ---------------------------------


def registration_options(store: PasskeyStore, settings: Settings, username: str) -> dict:
    username = normalize_username(username)
    rp_id, _ = relying_party(settings)
    options = generate_registration_options(
        rp_id=rp_id,
        rp_name=RP_NAME,
        user_name=username,
        user_id=_user_id(username),
        # Discoverable where the device can, and always Face ID / Touch ID /
        # a PIN: a passkey replaces the pushed code, so it has to prove the
        # person, not just the phone.
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.PREFERRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        # The device refuses to enrol twice rather than making a duplicate.
        exclude_credentials=[_descriptor(c) for c in store.list_credentials(username)],
    )
    challenges.put("register", username, options.challenge)
    return json.loads(options_to_json(options))


def finish_registration(
    store: PasskeyStore, settings: Settings, username: str, credential: dict, label: str
) -> dict:
    username = normalize_username(username)
    challenge = challenges.take("register", username)
    if challenge is None:
        raise PasskeyError("That took too long. Try adding the passkey again.")
    rp_id, origins = relying_party(settings)
    try:
        verified = verify_registration_response(
            credential=credential,
            expected_challenge=challenge,
            expected_rp_id=rp_id,
            expected_origin=origins,
            require_user_verification=True,
        )
    except Exception as exc:  # the library raises several types; all mean no
        raise PasskeyError("This device's passkey couldn't be verified. Try again.") from exc

    transports = (credential.get("response") or {}).get("transports") or []
    record = store.add_credential(
        username,
        credential_id=bytes_to_base64url(verified.credential_id),
        public_key=bytes_to_base64url(verified.credential_public_key),
        label=label.strip() or "Passkey",
        sign_count=verified.sign_count,
        transports=[t for t in transports if isinstance(t, str)],
    )
    return record


# --- authentication (the sign-in page) ---------------------------------------


def authentication_options(store: PasskeyStore, settings: Settings, username: str) -> dict:
    username = normalize_username(username)
    rp_id, _ = relying_party(settings)
    options = generate_authentication_options(
        rp_id=rp_id,
        allow_credentials=[_descriptor(c) for c in store.list_credentials(username)],
        user_verification=UserVerificationRequirement.REQUIRED,
    )
    challenges.put("auth", username, options.challenge)
    return json.loads(options_to_json(options))


def finish_authentication(
    store: PasskeyStore, settings: Settings, username: str, credential: dict
) -> None:
    """Raises PasskeyError unless this admin's own passkey signed the live
    challenge. Returns nothing: the caller makes the session."""
    username = normalize_username(username)
    challenge = challenges.take("auth", username)
    failed = PasskeyError("Passkey sign-in didn't work. Try again, or use a confirmation code.")
    if challenge is None:
        raise failed
    cred = store.find(username, str(credential.get("id") or ""))
    if cred is None:
        raise failed
    rp_id, origins = relying_party(settings)
    try:
        verified = verify_authentication_response(
            credential=credential,
            expected_challenge=challenge,
            expected_rp_id=rp_id,
            expected_origin=origins,
            credential_public_key=base64url_to_bytes(cred["public_key"]),
            credential_current_sign_count=cred.get("sign_count") or 0,
            require_user_verification=True,
        )
    except Exception as exc:
        raise failed from exc
    store.record_use(username, cred["credential_id"], verified.new_sign_count)
