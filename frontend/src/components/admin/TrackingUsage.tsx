// "2026-11" -> "November 2026". Parsed by hand at noon UTC so no timezone
// can push the 1st back into the previous month.
function monthName(key: string): string {
  const [year, month] = key.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1, 12)).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

// This month's Shippo registrations against the free allowance, then the
// months before it. Shared by Packages and Orders: both spend the same
// allowance, customer orders included. Counts registrations, not packages: a deleted package
// still used its registration, and one Shippo refused never used one.
export function TrackingUsage({
  used,
  limit,
  byMonth = [],
}: {
  used: number;
  limit: number;
  /** Earlier months, newest first; omitted where only this month matters. */
  byMonth?: { month: string; used: number }[];
}) {
  const full = used >= limit;
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 100;
  // Months are UTC on the server (packages.month_key), so match that here.
  const thisMonth = new Date().toISOString().slice(0, 7);
  const earlier = byMonth.filter((m) => m.month !== thisMonth);

  return (
    <div className="mt-4 rounded-2xl border border-hairline p-5">
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-sm font-medium">Tracking used this month</p>
        <p className={`text-2xl font-semibold tabular-nums ${full ? "text-red-700" : ""}`}>
          {used}
          <span className="text-base font-normal text-muted"> / {limit}</span>
        </p>
      </div>
      <div
        className="mt-3 h-2 overflow-hidden rounded-full bg-black/5"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={used}
        aria-label="Free tracking registrations used this month"
      >
        <div
          className={`h-full rounded-full ${full ? "bg-red-600" : "bg-brand"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className={`mt-2 text-xs ${full ? "font-medium text-red-700" : "text-muted"}`}>
        {full
          ? "Free allowance used up — new packages won't be tracked until next month."
          : `${limit - used} free left this month.`}
      </p>
      {earlier.length > 0 && (
        <ul className="mt-4 space-y-1 border-t border-hairline pt-3 text-sm">
          {earlier.map((m) => (
            <li key={m.month} className="flex justify-between text-muted">
              <span>{monthName(m.month)}</span>
              <span className="tabular-nums">{m.used}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
