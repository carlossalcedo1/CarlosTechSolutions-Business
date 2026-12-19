import { useCallback, useEffect, useRef, useState } from "react";
import { getDeployStatus, startDeploy, ApiError, type DeployMode, type DeployStatus } from "../../lib/api";
import { PillButton, ErrorNote } from "./ui";

// The Deploy button: runs deploy/deploy.sh. Nothing the panel changes
// reaches the shop until this runs — the catalog is built into the site
// and loaded by the API at boot — so the panel says so plainly and keeps
// this button close to every change.
//
// Two kinds. By every change, "listings": rebuild the site and reload the
// catalog (deploy.sh --listings), seconds. On the Settings tab, "full":
// tests, site and API image, for when the code itself changed.

const POLL_MS = 2000;

const COPY: Record<DeployMode, { button: string; blurb: string; confirm: string }> = {
  listings: {
    button: "Deploy",
    blurb: "Publishes your listings and photos — rebuilds the shop and reloads its catalog. Takes a few seconds.",
    confirm: "Publish your listing changes now? The shop rebuilds and its catalog reloads — a few seconds.",
  },
  full: {
    button: "Full deploy",
    blurb: "Everything, code included: runs the tests, rebuilds the shop and the API, and restarts them. About a minute.",
    confirm: "Run a full deploy? This runs the tests, rebuilds the site and the API, and restarts them. If the tests fail, nothing changes on the live site.",
  },
};

export function DeployPanel({
  compact = false,
  mode = "listings",
}: {
  compact?: boolean;
  mode?: DeployMode;
}) {
  const copy = COPY[mode];
  const [status, setStatus] = useState<DeployStatus | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logRef = useRef<HTMLPreElement>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await getDeployStatus());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't check deploy status.");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Poll only while something is running. A deploy takes minutes, and the
  // request that started it returned immediately — this is how the panel
  // finds out it finished.
  const running = status?.status === "running";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, refresh]);

  // Keep the newest log line in view as it streams.
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [status?.log]);

  async function go() {
    setConfirming(false);
    setError(null);
    try {
      await startDeploy(mode);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't start the deploy.");
    }
  }

  if (!status) {
    return <div className="h-14" aria-hidden />;
  }

  const finished = status.status === "succeeded" || status.status === "failed" || status.status === "unknown";

  return (
    <section
      className={`rounded-2xl border px-5 py-4 ${
        status.pendingDeploy ? "border-brand-bright bg-brand/5" : "border-hairline bg-white"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-ink">
            {running
              ? "Deploying…"
              : status.pendingDeploy
                ? "You have changes that aren't live yet."
                : "Everything you've changed here is live."}
          </p>
          {!compact && !running && <p className="mt-0.5 text-sm text-muted">{copy.blurb}</p>}
        </div>

        {status.available ? (
          <PillButton
            tone="orange"
            disabled={running}
            onClick={() => setConfirming(true)}
            className="shrink-0"
          >
            {running ? "Deploying…" : copy.button}
          </PillButton>
        ) : (
          <p className="text-sm text-muted">
            Deploy isn&apos;t available here — this server is the deployed container.
          </p>
        )}
      </div>

      {confirming && (
        <div className="mt-4 rounded-xl border border-hairline bg-surface p-4">
          <p className="text-sm text-ink">{copy.confirm}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <PillButton tone="orange" onClick={() => void go()}>
              Yes, deploy
            </PillButton>
            <PillButton tone="outline" onClick={() => setConfirming(false)}>
              Cancel
            </PillButton>
          </div>
        </div>
      )}

      <div className="mt-3">
        <ErrorNote error={error} />
      </div>

      {finished && (
        <p
          className={`mt-3 text-sm font-medium ${
            status.status === "succeeded"
              ? "text-green-700"
              : status.status === "failed"
                ? "text-red-700"
                : "text-muted"
          }`}
        >
          {status.status === "succeeded" &&
            (status.mode === "full" ? "Last deploy (full) succeeded." : "Last deploy succeeded.")}
          {status.status === "failed" &&
            `Last deploy failed (exit ${status.exitCode}). Nothing changed on the live site.`}
          {status.status === "unknown" &&
            "The last deploy finished while the server was restarting, so its result wasn't captured — check the log."}
        </p>
      )}

      {(running || (finished && status.log.length > 0)) && (
        <pre
          ref={logRef}
          className="mt-3 max-h-64 overflow-auto rounded-lg bg-night p-3 text-xs leading-relaxed text-white/80"
        >
          {status.log.join("\n") || "Starting…"}
        </pre>
      )}
    </section>
  );
}
