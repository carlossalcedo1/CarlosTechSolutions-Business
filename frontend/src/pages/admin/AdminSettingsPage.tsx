import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AdminPageHeader } from "../../components/AdminLayout";
import { useAdminSession } from "../../lib/useAdminSession";
import { DeployPanel } from "../../components/admin/DeployPanel";
import { ErrorNote, PillButton, inputClass } from "../../components/admin/ui";
import { ApiError, listPasskeys, removePasskey, type Passkey } from "../../lib/api";
import { addPasskey, passkeysSupported } from "../../lib/passkeys";

// Account settings: who you are, your passkeys, and the full deploy.
export function AdminSettingsPage() {
  const { user } = useAdminSession();

  return (
    <div>
      <AdminPageHeader
        title="Settings"
      />

      <section className="mt-8">
        <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">Account</h2>
        <dl className="mt-3 divide-y divide-hairline border-y border-hairline text-sm">
          <div className="flex justify-between gap-4 py-3">
            <dt className="text-muted">Username</dt>
            <dd className="font-medium text-ink">{user?.username}</dd>
          </div>
          <div className="flex justify-between gap-4 py-3">
            <dt className="text-muted">Sign-in method</dt>
            <dd className="text-ink">Passkey, or a confirmation code via Pushover</dd>
          </div>
          <div className="flex justify-between gap-4 py-3">
            <dt className="text-muted">Session length</dt>
            {/* Matches SESSION_DAYS in backend/app/sessions.py. Stated here
                because "why am I signed out again" is the question this
                page should be able to answer. */}
            <dd className="text-ink">3 days, then sign in again</dd>
          </div>
        </dl>
      </section>

      <section className="mt-8">
        <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">Deploy</h2>
        <p className="mt-2 text-sm text-muted">
          For code changes. Listing changes only need the Deploy button on the List tab.
        </p>
        <div className="mt-3">
          <DeployPanel mode="full" />
        </div>
      </section>

      <PasskeysSection />
    </div>
  );
}

function when(unixSeconds: number | null) {
  if (!unixSeconds) return "never";
  return new Date(unixSeconds * 1000).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

// Each device you sign in from with Face ID / Touch ID instead of a pushed
// code. A passkey lives on the device (or syncs through its keychain), so
// add one from each phone or computer you use. Remove one you've lost.
function PasskeysSection() {
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setPasskeys((await listPasskeys()).passkeys);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load your passkeys.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setAdded(null);
    try {
      const created = await addPasskey(label);
      setAdded(created.label);
      setLabel("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't add that passkey.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(p: Passkey) {
    if (busy) return;
    if (!window.confirm(`Remove "${p.label}"? That device will need a confirmation code to sign in.`))
      return;
    setBusy(true);
    setError(null);
    setAdded(null);
    try {
      await removePasskey(p.id);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't remove that passkey.");
    } finally {
      setBusy(false);
    }
  }

  const supported = passkeysSupported();

  return (
    <section className="mt-8">
      <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">Passkeys</h2>

      {passkeys && passkeys.length > 0 && (
        <ul className="mt-3 divide-y divide-hairline border-y border-hairline text-sm">
          {passkeys.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="font-medium text-ink">{p.label}</p>
                <p className="text-xs text-muted">
                  Added {when(p.createdAt)} · Last used {when(p.lastUsedAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void remove(p)}
                disabled={busy}
                className="shrink-0 text-sm text-red-700 hover:underline disabled:opacity-50"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {passkeys && passkeys.length === 0 && (
        <p className="mt-3 text-sm text-muted">
          None yet. Add one to sign in with Face ID or Touch ID instead of waiting for a code.
        </p>
      )}

      {supported ? (
        <form onSubmit={add} className="mt-4 flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 text-sm text-muted">
            Name this device
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={60}
              placeholder="iPhone"
              className={`${inputClass} mt-1`}
            />
          </label>
          <PillButton type="submit" disabled={busy}>
            {busy ? "Waiting for device…" : "Add a passkey"}
          </PillButton>
        </form>
      ) : (
        <p className="mt-4 text-sm text-muted">This browser can&apos;t make passkeys.</p>
      )}

      {added && (
        <p role="status" className="mt-3 text-sm text-green-700">
          Added &ldquo;{added}&rdquo;. Next time, tap Sign in with Passkey on the sign-in page.
        </p>
      )}
      <div className="mt-3">
        <ErrorNote error={error} />
      </div>
    </section>
  );
}
