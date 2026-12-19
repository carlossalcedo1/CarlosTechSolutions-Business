import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AdminPageHeader } from "../../../components/AdminLayout";
import {
  AdminTable,
  RowButton,
  StatusPill,
  rowLinkClass,
  type Column,
} from "../../../components/admin/AdminTable";
import { ErrorNote, inputClass } from "../../../components/admin/ui";
import { TrackingUsage } from "../../../components/admin/TrackingUsage";
import { formatPrice } from "../../../lib/format";
import {
  getOrders,
  markOrderShipped,
  retryPackage,
  ApiError,
  type OrderStage,
  type OrdersResponse,
} from "../../../lib/api";
import { orderDate, orderTime } from "./format";
import type { OrderNotice } from "./AdminOrderTrackingPage";

// Every order, sorted into where it is: needs a tracking number, label made
// but not dropped off, with the carrier, delivered. A dropdown picks the
// group, each with its count, so nothing gets lost off the end of a list.
//
// The buttons change with the order. Unshipped: Mark as shipped and Add
// tracking. Shipped without a number: Add tracking. With one: View
// tracking, which is the USPS page itself rather than anything of ours.
// Adding tracking is what emails the buyer, as before.

type Row = OrdersResponse["orders"][number];

const STAGES: { value: OrderStage; label: string; empty: string }[] = [
  {
    value: "tracking-needed",
    label: "Tracking needed",
    empty: "Every order has a tracking number.",
  },
  {
    value: "pending-dropoff",
    label: "Pending dropoff",
    empty: "No labels waiting to be dropped off.",
  },
  { value: "in-transit", label: "In transit", empty: "Nothing with the carrier right now." },
  { value: "delivered", label: "Delivered", empty: "Nothing delivered yet." },
];

function isStage(v: string | null): v is OrderStage {
  return STAGES.some((s) => s.value === v);
}

function statusCell(o: Row) {
  if (o.stage === "tracking-needed") {
    return o.status === "shipped" ? (
      <StatusPill tone="orange">Shipped, no tracking</StatusPill>
    ) : (
      <StatusPill tone="orange">To ship</StatusPill>
    );
  }
  const t = o.tracking;
  if (!t || (!t.registeredAt && t.registerError)) {
    return (
      <span>
        <StatusPill tone="grey">Not tracked</StatusPill>
        {t?.registerError && <span className="mt-1 block text-xs text-red-700">{t.registerError}</span>}
      </span>
    );
  }
  const pill =
    o.stage === "delivered" ? (
      <StatusPill tone="green">Delivered</StatusPill>
    ) : o.stage === "in-transit" ? (
      <StatusPill tone="orange">
        {t.status === "RETURNED"
          ? "Returned"
          : t.status === "FAILURE"
            ? "Problem"
            : t.substatus === "out_for_delivery"
              ? "Out for delivery"
              : "In transit"}
      </StatusPill>
    ) : (
      <StatusPill tone="grey">Label created</StatusPill>
    );
  return (
    <span>
      {pill}
      {(t.statusDetails || t.location) && (
        <span className="mt-1 block text-xs text-muted">
          {[t.statusDetails, t.location].filter(Boolean).join(" · ")}
        </span>
      )}
    </span>
  );
}

const columns: Column<Row>[] = [
  {
    header: "Date",
    cell: (o) => (
      <span className="whitespace-nowrap">
        {orderDate(o.createdAt)}
        <span className="block text-xs text-muted sm:inline sm:pl-1.5">{orderTime(o.createdAt)}</span>
      </span>
    ),
  },
  {
    header: "Item",
    cell: (o) => (
      <span>
        {o.itemName ?? "—"}
        {o.code && <span className="block text-xs text-muted">Code {o.code}</span>}
      </span>
    ),
  },
  { header: "Customer", cell: (o) => o.customerName ?? "—" },
  {
    header: "Amount",
    className: "whitespace-nowrap",
    cell: (o) => (o.amountCents != null ? formatPrice(o.amountCents) : "—"),
  },
  { header: "Status", cell: statusCell },
];

export function AdminOrdersPage() {
  const [data, setData] = useState<OrdersResponse | null>(null);
  // The chosen group lives in the URL, so coming back from Add tracking
  // (or a reload) lands on the same one.
  const [params, setParams] = useSearchParams();
  const asked = params.get("show");
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // A note from the tracking page about the shipping email. Taken once and
  // then cleared from history, so a reload or coming back later doesn't
  // repeat "was emailed" about something that happened earlier.
  const location = useLocation();
  const navigate = useNavigate();
  const [notice] = useState<OrderNotice | null>(
    () => (location.state as { notice?: OrderNotice } | null)?.notice ?? null,
  );
  useEffect(() => {
    if (location.state) navigate(location.pathname + location.search, { replace: true, state: null });
  }, [location.state, location.pathname, location.search, navigate]);

  const load = useCallback(async () => {
    try {
      setData(await getOrders());
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load orders.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(order: Row, action: "ship" | "retry") {
    if (busyId) return;
    setBusyId(order.id);
    setError(null);
    try {
      if (action === "ship") await markOrderShipped(order.id);
      else if (order.tracking) await retryPackage(order.tracking.id);
      // Reload rather than patch the row: either can move it to another
      // group, and the counts have to follow.
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work — try again.");
    } finally {
      setBusyId(null);
    }
  }

  function actions(o: Row) {
    return (
      <>
        {o.status === "paid" && (
          <RowButton onClick={() => void act(o, "ship")} disabled={busyId === o.id}>
            {busyId === o.id ? "Saving…" : "Mark as shipped"}
          </RowButton>
        )}
        {o.tracking && !o.tracking.registeredAt && (
          <RowButton onClick={() => void act(o, "retry")} disabled={busyId === o.id}>
            Retry tracking
          </RowButton>
        )}
        {o.trackingUrl ? (
          <a href={o.trackingUrl} target="_blank" rel="noopener noreferrer" className={rowLinkClass}>
            View tracking
          </a>
        ) : (
          <Link to={`/admin/orders/${encodeURIComponent(o.id)}/tracking`} className={rowLinkClass}>
            Add tracking
          </Link>
        )}
      </>
    );
  }

  // Asked for in the URL, else the first group with anything in it, so
  // opening the tab shows what needs doing.
  const stage: OrderStage = isStage(asked)
    ? asked
    : (STAGES.find((s) => data && data.counts[s.value] > 0)?.value ?? "tracking-needed");

  return (
    <div>
      <AdminPageHeader
        title="Orders"
        description="Every paid order, grouped by where it is. Orders show up here from the moment Stripe confirms payment."
      />

      {notice && (
        <p
          role="status"
          className={`mt-4 rounded border px-3 py-2 text-sm ${
            notice.tone === "ok"
              ? "border-green-200 bg-green-50 text-green-800"
              : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          {notice.text}
        </p>
      )}

      <div className="mt-4">
        <ErrorNote error={error} />
      </div>

      {data === null && !error && <div className="mt-6 h-40 animate-pulse rounded-2xl bg-black/5" />}

      {data && (
        <div className="mt-6">
          <label htmlFor="stage" className="text-sm font-medium text-ink">
            Show
          </label>
          <select
            id="stage"
            value={stage}
            onChange={(e) => setParams({ show: e.target.value }, { replace: true })}
            className={`${inputClass} mt-1.5 sm:max-w-xs`}
          >
            {STAGES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label} ({data.counts[s.value]})
              </option>
            ))}
          </select>

          <div className="mt-4">
            <AdminTable
              rows={data.orders.filter((o) => o.stage === stage)}
              columns={columns}
              rowKey={(o) => o.id}
              actions={actions}
              empty={
                data.total === 0 ? (
                  <>
                    No orders yet. They&apos;ll appear here as soon as one is paid — anything from
                    before this was switched on is in your Stripe dashboard.
                  </>
                ) : (
                  STAGES.find((s) => s.value === stage)?.empty
                )
              }
            />
          </div>

          <TrackingUsage used={data.usedThisMonth} limit={data.monthlyLimit} />
          <p className="mt-2 text-xs text-muted">
            Shared with the Packages tab: every order you add tracking to uses one.
          </p>
        </div>
      )}
    </div>
  );
}
