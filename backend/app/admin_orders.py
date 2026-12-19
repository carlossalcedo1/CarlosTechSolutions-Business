"""The admin panel's Orders tab: recent orders, shipping, tracking.

Everything here reads and writes the order store on the API's data volume,
so — unlike inventory editing — it works on the live server as-is. Every
route requires a signed-in admin, applied where main.py includes the router.
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from .config import Settings, get_settings
from .emails import order_shipped
from .mailer import send_email
from .orders import OrderStore, public_view, validate_tracking
from .admin_packages import track_package

logger = logging.getLogger("app.admin_orders")

router = APIRouter(prefix="/api/admin/orders")

# The Orders tab's groups, in the order the dropdown lists them: the life
# of a shipment, from sold to on the doorstep.
STAGES = ("tracking-needed", "pending-dropoff", "in-transit", "delivered")

# Shippo statuses that mean the carrier has it. RETURNED and FAILURE are
# still moving (or stuck) somewhere in the carrier's hands, so they stay
# with in-transit, where the status line says what's wrong.
_MOVING = {"TRANSIT", "RETURNED", "FAILURE"}


def stage(order: dict, package: dict | None) -> str:
    """Where an order is. No tracking number yet means it needs one —
    marked shipped or not, there's nothing for the buyer to follow. After
    that, Shippo's latest status decides; a number Shippo hasn't scanned
    (or isn't watching) is a label waiting to be dropped off."""
    if not order.get("trackingNumber"):
        return "tracking-needed"
    status = (package or {}).get("status")
    if status == "DELIVERED":
        return "delivered"
    if status in _MOVING:
        return "in-transit"
    return "pending-dropoff"


def _tracking_view(package: dict | None) -> dict | None:
    if package is None:
        return None
    keys = ("id", "status", "substatus", "statusDetails", "statusDate", "location",
            "registeredAt", "registerError", "deliveredAt")
    return {k: package.get(k) for k in keys}


@router.get("")
def list_orders(request: Request, settings: Settings = Depends(get_settings)):
    """Every order, each with its stage and tracking status, plus how many
    are in each stage and this month's Shippo usage — order tracking spends
    the same free allowance as the Packages tab."""
    orders = request.app.state.order_store.all_newest_first()
    package_store = request.app.state.package_store
    # By tracking number, not order id: a corrected number leaves the old
    # package behind, and only the one on the order now counts.
    by_number = {p["trackingNumber"]: p for p in package_store.all_newest_first()}

    rows = []
    counts = {s: 0 for s in STAGES}
    for order in orders:
        package = by_number.get(order.get("trackingNumber") or "")
        view = public_view(order)
        view["stage"] = stage(order, package)
        view["tracking"] = _tracking_view(package)
        counts[view["stage"]] += 1
        rows.append(view)

    return {
        "orders": rows,
        "counts": counts,
        "total": len(rows),
        "usedThisMonth": package_store.registrations_this_month(),
        "monthlyLimit": settings.shippo_monthly_limit,
    }


@router.get("/{order_id}")
def one_order(order_id: str, request: Request):
    order = request.app.state.order_store.get(order_id)
    if order is None:
        raise HTTPException(404, "That order doesn't exist.")
    return public_view(order)


@router.post("/{order_id}/shipped")
def mark_shipped(order_id: str, request: Request):
    order = request.app.state.order_store.mark_shipped(order_id)
    if order is None:
        raise HTTPException(404, "That order doesn't exist.")
    return public_view(order)


class TrackingRequest(BaseModel):
    trackingNumber: str


@router.put("/{order_id}/tracking")
def set_tracking(
    order_id: str,
    body: TrackingRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
):
    """Save the tracking number, then email the buyer that it shipped.

    The number is saved first and stays saved whatever happens to the
    email. A tracking number you've just typed off a label is the thing
    that mustn't be lost; an email that didn't go is something the panel
    can tell you about and you can follow up by text.
    """
    try:
        number = validate_tracking(body.trackingNumber)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None
    store: OrderStore = request.app.state.order_store
    order = store.set_tracking(order_id, number)
    if order is None:
        raise HTTPException(404, "That order doesn't exist.")

    view = public_view(store.get(order_id) or order)
    view["shippedEmail"] = _send_shipped_email(store, order_id, settings)
    # And watch it on the Packages tab, so you hear when it's delivered.
    # track_package never raises for a Shippo problem; anything else going
    # wrong here still mustn't lose the number just saved.
    try:
        track_package(
            request.app.state.package_store,
            settings,
            number,
            order.get("itemName") or f"Order {order_id}",
            "order",
            order_id,
        )
    except Exception:
        logger.exception("Couldn't add order %s to Packages", order_id)
    return view


def _send_shipped_email(store: OrderStore, order_id: str, settings: Settings) -> str:
    """Email the buyer once. Returns what happened, for the panel to say.

    "sent", "already-sent", "no-email", "not-configured" or "failed".
    """
    order = store.get(order_id) or {}
    if order.get("shippedEmailSentAt"):
        # Saving a corrected number doesn't email again — a second "your
        # order has shipped" reads like a second package. The panel says so,
        # so a fixed typo can be sent by text instead.
        return "already-sent"
    if not order.get("customerEmail"):
        return "no-email"
    if not settings.resend_api_key:
        # Checked here rather than left to mailer.py, which logs and returns
        # as if it had sent. Not marking it sent means that once a key is
        # configured, the next save sends it.
        return "not-configured"

    view = public_view(order)
    subject, html, text = order_shipped(
        item_name=order.get("itemName") or "order",
        tracking_number=order["trackingNumber"],
        tracking_url=view["trackingUrl"],
    )
    try:
        # No reply_to: the email points people to text instead, and sends
        # from noreply@ so a reply doesn't land somewhere unread.
        send_email(settings, to=order["customerEmail"], subject=subject, html=html, text=text)
    except Exception:
        logger.exception("Shipped email failed for order %s", order_id)
        return "failed"
    store.mark_shipped_email_sent(order_id)
    return "sent"
