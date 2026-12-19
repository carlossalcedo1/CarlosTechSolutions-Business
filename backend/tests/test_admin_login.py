"""Admin sign-in: the code store and the two routes.

The store's job is to say yes exactly once, to one person, for ten minutes.
Most of what's below is the ways that could go wrong quietly — a counter
that doesn't persist, an expiry that isn't checked, a second code leaving
the first one alive — because none of those show up as a failing request,
they just make the codes weaker than they look.
"""

from __future__ import annotations

import time

import pytest

from backend.app.login_codes import (
    CODE_LENGTH,
    MAX_ATTEMPTS,
    LoginCodeStore,
    generate_code,
    normalize_username,
)


def wrong(code: str) -> str:
    """A well-formed guess guaranteed not to be `code`.

    A fixed string like "000000" won't do: it's a valid 6-digit code, the
    store issues it about one run in a million, and on that run every
    "wrong guess" test below would fail for no visible reason.
    """
    return "000000" if code != "000000" else "111111"


@pytest.fixture
def store(tmp_path) -> LoginCodeStore:
    return LoginCodeStore(tmp_path / "login_codes.json")


# --- code generation --------------------------------------------------------


def test_codes_are_six_digits():
    for _ in range(200):
        code = generate_code()
        assert len(code) == CODE_LENGTH == 6
        assert code.isdigit()


def test_leading_zeros_are_kept():
    # f-string zero padding, not str(int) — a code of 004123 has to stay
    # 6 characters or it won't match what the user was shown.
    assert all(len(f"{n:0{CODE_LENGTH}d}") == CODE_LENGTH for n in (0, 7, 4123))


def test_codes_are_not_repeated_trivially():
    # Not a randomness test — just a tripwire for someone replacing
    # secrets.randbelow with something seeded or constant.
    assert len({generate_code() for _ in range(200)}) > 150


# --- the happy path ---------------------------------------------------------


def test_issue_then_verify(store):
    code = store.issue("cmsal06")
    assert store.verify("cmsal06", code) is True


def test_username_is_normalized_on_both_sides(store):
    code = store.issue("  CMSal06 ")
    assert store.verify("cmsal06", code) is True


def test_normalize_username_matches_the_allowlist_shape():
    assert normalize_username("  CMSal06 ") == "cmsal06"


# --- single use -------------------------------------------------------------


def test_a_code_works_once(store):
    code = store.issue("cmsal06")
    assert store.verify("cmsal06", code) is True
    # The whole point of a one-time code. A replayable one is just a
    # password that was sent over Pushover.
    assert store.verify("cmsal06", code) is False


def test_issuing_again_kills_the_first_code(store):
    first = store.issue("cmsal06")
    second = store.issue("cmsal06")
    assert store.verify("cmsal06", first) is False
    assert store.verify("cmsal06", second) is True


# --- wrong answers ----------------------------------------------------------


def test_wrong_code_is_rejected(store):
    code = store.issue("cmsal06")
    assert store.verify("cmsal06", wrong(code)) is False


def test_unknown_username_is_rejected(store):
    code = store.issue("cmsal06")
    # The right code, under the wrong name — it must not cross over.
    assert store.verify("nobody", code) is False


def test_another_users_code_does_not_work(store):
    code = store.issue("cmsal06")
    store.issue("sam")
    assert store.verify("sam", code) is False


def test_verify_without_ever_issuing(store):
    assert store.verify("cmsal06", "123456") is False


# --- attempt cap ------------------------------------------------------------


def test_too_many_wrong_guesses_destroys_the_code(store):
    code = store.issue("cmsal06")
    for _ in range(MAX_ATTEMPTS):
        assert store.verify("cmsal06", wrong(code)) is False
    # The real code is now worthless too — the code is destroyed, not just
    # the attempt rejected, so a guesser can't request nothing and keep going.
    assert store.verify("cmsal06", code) is False


def test_attempts_persist_across_instances(tmp_path):
    # The counter lives in the file, not in memory. If it only persisted on
    # success, a restart (or a second worker) would reset the budget and
    # brute forcing would be free.
    path = tmp_path / "login_codes.json"
    code = LoginCodeStore(path).issue("cmsal06")
    for _ in range(MAX_ATTEMPTS):
        LoginCodeStore(path).verify("cmsal06", wrong(code))
    assert LoginCodeStore(path).verify("cmsal06", code) is False


def test_a_correct_guess_within_the_cap_still_works(store):
    code = store.issue("cmsal06")
    for _ in range(MAX_ATTEMPTS - 1):
        store.verify("cmsal06", wrong(code))
    assert store.verify("cmsal06", code) is True


# --- expiry -----------------------------------------------------------------


def test_expired_code_is_rejected(store, monkeypatch):
    code = store.issue("cmsal06")
    # The real clock has to be read before patching, or the replacement
    # calls itself.
    later = time.time() + 60 * 60
    monkeypatch.setattr(time, "time", lambda: later)
    assert store.verify("cmsal06", code) is False


def test_expired_codes_are_dropped_from_the_file(store, monkeypatch):
    store.issue("cmsal06")
    assert store.has_live_code("cmsal06") is True
    later = time.time() + 60 * 60
    monkeypatch.setattr(time, "time", lambda: later)
    assert store.has_live_code("cmsal06") is False


# --- persistence ------------------------------------------------------------


def test_code_survives_a_restart(tmp_path):
    # The file is on the data volume so a redeploy mid-login doesn't strand
    # someone holding a code they were just sent.
    path = tmp_path / "login_codes.json"
    code = LoginCodeStore(path).issue("cmsal06")
    assert LoginCodeStore(path).verify("cmsal06", code) is True


def test_plaintext_code_is_not_on_disk(tmp_path):
    path = tmp_path / "login_codes.json"
    code = LoginCodeStore(path).issue("cmsal06")
    assert code not in path.read_text()


# --- POST /api/admin/login --------------------------------------------------


def test_login_pushes_a_code_to_an_allowlisted_user(client, sent):
    res = client.post("/api/admin/login", json={"username": "cmsal06"})
    assert res.status_code == 200
    assert len(sent["pushes"]) == 1
    push = sent["pushes"][0]
    # The code has to actually be in the message — the user reads it there.
    code = "".join(c for c in push["message"] if c.isdigit())[:CODE_LENGTH]
    assert len(code) == CODE_LENGTH
    # Priority 1 so it lands through a quiet-hours schedule; you're waiting
    # at a keyboard for this one.
    assert push["priority"] == 1


def test_login_is_case_insensitive(client, sent):
    assert client.post("/api/admin/login", json={"username": "CMSal06"}).status_code == 200
    assert len(sent["pushes"]) == 1


def test_unknown_username_gets_the_exact_message(client, sent):
    res = client.post("/api/admin/login", json={"username": "stranger"})
    assert res.status_code == 400
    # Exactly this string — the sign-in page shows the server's detail
    # verbatim, so this assertion is what pins the user-visible copy.
    assert res.json()["detail"] == "Username has not been registered."
    # And nothing was sent, which is the part that would be easy to get
    # wrong by issuing the code before checking the allowlist.
    assert sent["pushes"] == []


def test_blank_username_is_rejected(client):
    assert client.post("/api/admin/login", json={"username": ""}).status_code == 422


def test_login_is_rate_limited(client):
    for _ in range(5):
        client.post("/api/admin/login", json={"username": "cmsal06"})
    res = client.post("/api/admin/login", json={"username": "cmsal06"})
    assert res.status_code == 429


def test_a_failed_push_does_not_claim_success(client, monkeypatch):
    from backend.app import main as main_module
    from backend.app.notifier import PushFailed

    def boom(settings, **kwargs):
        raise PushFailed("pushover said no")

    monkeypatch.setattr(main_module, "send_push_strict", boom)
    res = client.post("/api/admin/login", json={"username": "cmsal06"})
    # The whole reason send_push_strict exists. The quiet send_push would
    # have returned 200 here and sent the user to watch a silent phone.
    assert res.status_code == 503


# --- POST /api/admin/verify -------------------------------------------------


def _login_and_get_code(client, sent, username="cmsal06") -> str:
    client.post("/api/admin/login", json={"username": username})
    message = sent["pushes"][-1]["message"]
    return "".join(c for c in message if c.isdigit())[:CODE_LENGTH]


def test_verify_accepts_the_pushed_code(client, sent):
    code = _login_and_get_code(client, sent)
    assert client.post(
        "/api/admin/verify", json={"username": "cmsal06", "code": code}
    ).status_code == 200


def test_verify_rejects_a_wrong_code(client, sent):
    code = _login_and_get_code(client, sent)
    res = client.post("/api/admin/verify", json={"username": "cmsal06", "code": wrong(code)})
    assert res.status_code == 400
    assert res.json()["detail"] == "That code isn't valid. Request a new one."


def test_verify_burns_the_code(client, sent):
    code = _login_and_get_code(client, sent)
    client.post("/api/admin/verify", json={"username": "cmsal06", "code": code})
    res = client.post("/api/admin/verify", json={"username": "cmsal06", "code": code})
    assert res.status_code == 400


@pytest.mark.parametrize("code", ["12345", "1234567", "abcdef", "123 45", ""])
def test_wrong_shaped_codes_are_rejected_by_validation(client, code):
    # 422, not 400: these never reach the store, so a malformed guess
    # doesn't cost a PBKDF2 round or an attempt from the budget.
    res = client.post("/api/admin/verify", json={"username": "cmsal06", "code": code})
    assert res.status_code == 422


def test_verify_is_rate_limited(client, sent):
    code = _login_and_get_code(client, sent)
    for _ in range(4):
        client.post("/api/admin/verify", json={"username": "cmsal06", "code": wrong(code)})
    res = client.post("/api/admin/verify", json={"username": "cmsal06", "code": code})
    assert res.status_code == 429


def test_malformed_allowlist_refuses_logins(client, monkeypatch, settings):
    # A broken ADMIN_USERNAMES must lock everyone out rather than let
    # anyone in — the failure direction is the whole test.
    # Set on the instance: these are pydantic fields, not class attributes,
    # so there is nothing on the class to patch.
    settings.admin_usernames = "sam,sam"
    res = client.post("/api/admin/login", json={"username": "cmsal06"})
    assert res.status_code == 500


# --- passkeys ---------------------------------------------------------------
#
# The device's signature can't be produced in a test — that's Face ID on a
# phone — so the library's verify functions are stood in for where noted.
# Everything around them is real: challenges, single use, whose credential
# it is, the allowlist, the session at the end.


@pytest.fixture(autouse=True)
def _fresh_challenges():
    from backend.app import passkey_auth

    passkey_auth.challenges._items.clear()
    yield
    passkey_auth.challenges._items.clear()


def test_passkey_is_not_enrolled_for_an_admin_with_no_device(client):
    res = client.post("/api/admin/passkey/begin", json={"username": "cmsal06"})
    assert res.status_code == 400
    # Exactly this string — the sign-in page shows the server's detail
    # verbatim, so this is what pins the user-visible copy.
    assert res.json()["detail"] == "Not enrolled."


def test_passkey_says_the_same_thing_for_a_stranger(client):
    # On purpose: /api/admin/login has to tell an unknown name apart from a
    # known one to be usable, but this route doesn't, so it gives away less.
    res = client.post("/api/admin/passkey/begin", json={"username": "stranger"})
    assert res.status_code == 400
    assert res.json()["detail"] == "Not enrolled."


def test_passkey_begin_is_rate_limited(client):
    for _ in range(5):
        client.post("/api/admin/passkey/begin", json={"username": "cmsal06"})
    res = client.post("/api/admin/passkey/begin", json={"username": "cmsal06"})
    assert res.status_code == 429


CRED_ID = "Y3JlZC0x"  # base64url, as a real credential id is


def enrol(settings, username="cmsal06", cred_id=CRED_ID):
    from backend.app.passkeys import PasskeyStore

    PasskeyStore(settings.passkeys_path).add_credential(
        username, credential_id=cred_id, public_key="cHVibGljLWtleQ", label="Test device"
    )


@pytest.fixture
def device_says_yes(monkeypatch):
    """Stands in for a valid signature from the enrolled device."""
    from types import SimpleNamespace

    from backend.app import passkey_auth

    calls = []

    def verify(**kwargs):
        calls.append(kwargs)
        return SimpleNamespace(new_sign_count=7)

    monkeypatch.setattr(passkey_auth, "verify_authentication_response", verify)
    return calls


def test_an_enrolled_admin_gets_a_challenge_for_their_devices(client, settings):
    enrol(settings)
    res = client.post("/api/admin/passkey/begin", json={"username": "cmsal06"})
    assert res.status_code == 200
    options = res.json()
    assert options["challenge"]
    assert [c["id"] for c in options["allowCredentials"]] == [CRED_ID]
    assert options["userVerification"] == "required"


def test_passkey_sign_in_makes_a_session(client, settings, passkey_store, device_says_yes):
    enrol(settings)
    client.post("/api/admin/passkey/begin", json={"username": "cmsal06"})
    res = client.post(
        "/api/admin/passkey/finish", json={"username": "cmsal06", "credential": {"id": CRED_ID}}
    )
    assert res.status_code == 200
    assert client.get("/api/admin/me").json()["user"] == {"username": "cmsal06"}
    # Checked against this site and the stored key, and the counter moves on.
    # (SITE_URL is http://localhost:5173 in tests.)
    assert device_says_yes[0]["expected_rp_id"] == "localhost"
    assert device_says_yes[0]["expected_origin"] == ["http://localhost:5173"]
    cred = passkey_store.find("cmsal06", CRED_ID)
    assert cred["sign_count"] == 7 and cred["last_used_at"]


def test_a_challenge_is_good_for_one_try(client, settings, device_says_yes):
    enrol(settings)
    client.post("/api/admin/passkey/begin", json={"username": "cmsal06"})
    body = {"username": "cmsal06", "credential": {"id": CRED_ID}}
    assert client.post("/api/admin/passkey/finish", json=body).status_code == 200
    client.cookies.clear()
    assert client.post("/api/admin/passkey/finish", json=body).status_code == 400


def test_finish_without_begin_fails(client, settings, device_says_yes):
    enrol(settings)
    res = client.post(
        "/api/admin/passkey/finish", json={"username": "cmsal06", "credential": {"id": CRED_ID}}
    )
    assert res.status_code == 400
    assert device_says_yes == []


def test_another_admins_passkey_cant_open_this_account(client, settings, device_says_yes):
    settings.admin_usernames = "cmsal06,sam"
    enrol(settings, "cmsal06")
    enrol(settings, "sam", cred_id="c2Ft")
    client.post("/api/admin/passkey/begin", json={"username": "cmsal06"})
    res = client.post(
        "/api/admin/passkey/finish", json={"username": "cmsal06", "credential": {"id": "c2Ft"}}
    )
    assert res.status_code == 400
    assert client.get("/api/admin/me").json()["user"] is None


def test_a_bad_signature_is_refused(client, settings, monkeypatch):
    from backend.app import passkey_auth

    def verify(**kwargs):
        raise ValueError("bad signature")

    monkeypatch.setattr(passkey_auth, "verify_authentication_response", verify)
    enrol(settings)
    client.post("/api/admin/passkey/begin", json={"username": "cmsal06"})
    res = client.post(
        "/api/admin/passkey/finish", json={"username": "cmsal06", "credential": {"id": CRED_ID}}
    )
    assert res.status_code == 400
    assert "confirmation code" in res.json()["detail"]
    assert client.get("/api/admin/me").json()["user"] is None


def test_removed_from_the_allowlist_means_no_passkey_sign_in(client, settings, device_says_yes):
    enrol(settings)
    client.post("/api/admin/passkey/begin", json={"username": "cmsal06"})
    settings.admin_usernames = "someone-else"
    res = client.post(
        "/api/admin/passkey/finish", json={"username": "cmsal06", "credential": {"id": CRED_ID}}
    )
    assert res.status_code == 400


# --- passkeys: enrolling from Settings --------------------------------------


@pytest.fixture
def signed_in(client, session_store):
    from backend.app.sessions import COOKIE_NAME

    client.cookies.set(COOKIE_NAME, session_store.create("cmsal06"))
    return client


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", "/api/admin/passkeys"),
        ("post", "/api/admin/passkeys/register/begin"),
        ("post", "/api/admin/passkeys/register/finish"),
        ("delete", "/api/admin/passkeys/x"),
    ],
)
def test_managing_passkeys_needs_a_session(client, method, path):
    assert getattr(client, method)(path).status_code == 401


def test_enrol_list_and_remove_a_passkey(signed_in, passkey_store, monkeypatch):
    from types import SimpleNamespace

    from backend.app import passkey_auth

    monkeypatch.setattr(
        passkey_auth,
        "verify_registration_response",
        lambda **kw: SimpleNamespace(
            credential_id=b"new-device", credential_public_key=b"pk", sign_count=0
        ),
    )
    options = signed_in.post("/api/admin/passkeys/register/begin").json()
    assert options["rp"]["name"] == "NexFix Admin"
    assert options["authenticatorSelection"]["userVerification"] == "required"

    res = signed_in.post(
        "/api/admin/passkeys/register/finish",
        json={"credential": {"response": {"transports": ["internal"]}}, "label": "iPhone"},
    )
    assert res.status_code == 200
    created = res.json()
    assert created["label"] == "iPhone"
    assert "public_key" not in created  # never sent back out

    listed = signed_in.get("/api/admin/passkeys").json()["passkeys"]
    assert [p["label"] for p in listed] == ["iPhone"]
    assert passkey_store.list_credentials("cmsal06")[0]["transports"] == ["internal"]

    assert signed_in.delete(f"/api/admin/passkeys/{created['id']}").status_code == 200
    assert signed_in.get("/api/admin/passkeys").json()["passkeys"] == []
    assert signed_in.delete(f"/api/admin/passkeys/{created['id']}").status_code == 404


def test_enrol_finish_without_begin_fails(signed_in):
    res = signed_in.post("/api/admin/passkeys/register/finish", json={"credential": {}})
    assert res.status_code == 400


# --- the passkey store ------------------------------------------------------


def test_store_starts_empty(tmp_path):
    from backend.app.passkeys import PasskeyStore

    assert PasskeyStore(tmp_path / "pk.json").has_credential("cmsal06") is False


def test_enrol_then_find(tmp_path):
    from backend.app.passkeys import PasskeyStore

    store = PasskeyStore(tmp_path / "pk.json")
    store.add_credential("cmsal06", credential_id="c1", public_key="k1")
    assert store.has_credential("cmsal06") is True
    assert store.has_credential("sam") is False


def test_enrolment_is_username_normalized(tmp_path):
    from backend.app.passkeys import PasskeyStore

    store = PasskeyStore(tmp_path / "pk.json")
    store.add_credential("  CMSal06 ", credential_id="c1", public_key="k1")
    assert store.has_credential("cmsal06") is True


def test_re_enrolling_the_same_device_replaces_it(tmp_path):
    from backend.app.passkeys import PasskeyStore

    store = PasskeyStore(tmp_path / "pk.json")
    store.add_credential("cmsal06", credential_id="c1", public_key="k1")
    store.add_credential("cmsal06", credential_id="c1", public_key="k2")
    creds = store.list_credentials("cmsal06")
    assert len(creds) == 1
    assert creds[0]["public_key"] == "k2"


def test_two_devices_both_stick(tmp_path):
    from backend.app.passkeys import PasskeyStore

    store = PasskeyStore(tmp_path / "pk.json")
    store.add_credential("cmsal06", credential_id="c1", public_key="k1", label="Phone")
    store.add_credential("cmsal06", credential_id="c2", public_key="k2", label="Laptop")
    assert len(store.list_credentials("cmsal06")) == 2


def test_revoking_a_device_works(tmp_path):
    # A passkey you can enrol but not revoke is worse than none at all — a
    # stolen laptop would be permanent.
    from backend.app.passkeys import PasskeyStore

    store = PasskeyStore(tmp_path / "pk.json")
    store.add_credential("cmsal06", credential_id="c1", public_key="k1")
    assert store.remove_credential("cmsal06", "c1") is True
    assert store.has_credential("cmsal06") is False
    assert store.remove_credential("cmsal06", "c1") is False


def test_enrolment_survives_a_restart(tmp_path):
    from backend.app.passkeys import PasskeyStore

    path = tmp_path / "pk.json"
    PasskeyStore(path).add_credential("cmsal06", credential_id="c1", public_key="k1")
    assert PasskeyStore(path).has_credential("cmsal06") is True
