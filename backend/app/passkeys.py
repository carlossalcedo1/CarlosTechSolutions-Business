"""Registered passkeys, per admin.

Same JSON-on-the-volume shape as login_codes.py and sold_store.py. A handful
of admins with a couple of devices each is nowhere near wanting a database.
Enrolment is the Settings tab's "Add a passkey"; the ceremonies themselves
live in passkey_auth.py.

What's stored is what WebAuthn verification needs: the credential id the
authenticator hands back, its public key (both base64url), and the
signature counter. None of it is secret — a public key is public, and the
id is an opaque handle — so unlike login_codes.py there's nothing here to
hash. Losing this file means re-enrolling devices, not a breach.

A passkey is bound to the domain it was made on (nexfixtech.com): one
enrolled anywhere else won't work here, and vice versa.
"""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path

from .login_codes import normalize_username


class PasskeyStore:
    def __init__(self, path: Path):
        self._path = path
        self._lock = threading.Lock()
        self._path.parent.mkdir(parents=True, exist_ok=True)
        if not self._path.exists():
            self._write({"credentials": {}})

    def _read(self) -> dict:
        return json.loads(self._path.read_text())

    def _write(self, data: dict) -> None:
        # Write-then-rename, as everywhere else in here: a half-written file
        # would lock an admin out of their own panel.
        tmp = self._path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2) + "\n")
        tmp.replace(self._path)

    def has_credential(self, username: str) -> bool:
        """Whether this admin has at least one passkey on file.

        Decides between starting a WebAuthn ceremony and saying
        "Not enrolled."
        """
        return bool(self.list_credentials(username))

    def list_credentials(self, username: str) -> list[dict]:
        username = normalize_username(username)
        with self._lock:
            return list(self._read().get("credentials", {}).get(username, []))

    def add_credential(
        self,
        username: str,
        *,
        credential_id: str,
        public_key: str,
        label: str = "",
        sign_count: int = 0,
        transports: list[str] | None = None,
    ) -> dict:
        """Enrol a device. Returns the record as stored."""
        username = normalize_username(username)
        with self._lock:
            data = self._read()
            creds = data.setdefault("credentials", {}).setdefault(username, [])
            if any(c["credential_id"] == credential_id for c in creds):
                # Re-enrolling the same authenticator replaces rather than
                # duplicates, or the list grows every time someone retries.
                creds[:] = [c for c in creds if c["credential_id"] != credential_id]
            record = {
                "credential_id": credential_id,
                "public_key": public_key,
                "label": label,
                "sign_count": sign_count,
                "transports": transports or [],
                "created_at": time.time(),
                "last_used_at": None,
            }
            creds.append(record)
            self._write(data)
            return record

    def find(self, username: str, credential_id: str) -> dict | None:
        """This admin's credential with that id — never another admin's,
        so a valid signature from one account can't open another."""
        for cred in self.list_credentials(username):
            if cred["credential_id"] == credential_id:
                return cred
        return None

    def record_use(self, username: str, credential_id: str, sign_count: int) -> None:
        """After a good sign-in: the new counter (a clone of the key would
        reuse an old one) and when, for the Settings list."""
        username = normalize_username(username)
        with self._lock:
            data = self._read()
            for cred in data.get("credentials", {}).get(username, []):
                if cred["credential_id"] == credential_id:
                    cred["sign_count"] = sign_count
                    cred["last_used_at"] = time.time()
                    self._write(data)
                    return

    def remove_credential(self, username: str, credential_id: str) -> bool:
        """Drop one device. Returns whether anything was removed.

        A passkey you can enrol but not revoke is worse than no passkey,
        because a stolen laptop would be permanent.
        """
        username = normalize_username(username)
        with self._lock:
            data = self._read()
            creds = data.get("credentials", {}).get(username, [])
            remaining = [c for c in creds if c["credential_id"] != credential_id]
            if len(remaining) == len(creds):
                return False
            data["credentials"][username] = remaining
            self._write(data)
            return True
