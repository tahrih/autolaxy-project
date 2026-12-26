"""Paid access: which member has Premium (full access), since when, until when, and what they paid.

Two offers, paid with PayPal: one month, or for good (OFFERS). A member never opens Premium themselves: they start an order
(#/pricing), pay on PayPal's site, and send the transaction ID; an admin compares it with their PayPal account and confirms
or refuses (admin.html#/plans). Only the confirmation starts the plan. An admin can also enter a plan by hand, or give one.
While it runs, the member has full access (datastore.access_info, source "plan"); it stops by itself after its last day.
Everything else that costs something is unlocked with Diamonds (server/diamonds.py). "pro" is a plan of an earlier version.

data/plans.json: {"plans": {email: {plan premium|pro, since, until (0 = no end), amount (paid for the current period, $),
                                    note, log: [{t, what given|renewed|changed|ended, plan, from, until, amount, note, by}]}},
                  "past": [{t, plan, amount}]   payments of deleted accounts: they stay in the totals, without a name,
                  "offers": {month, life (prices, $), paypal (an e-mail address, or the name of a PayPal.me link; "" = not set up)},
                  "orders": [{id, email, offer month|life, amount (the price when it was started), state open (started) | sent (the
                              member says it is paid) | ok | no, t, tx (PayPal's transaction ID), sent, done, by, note (why it was refused)}]}
Times are seconds; a plan ends at the end of its last day (UTC)."""
import calendar
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import quote, urlencode

import datastore as ds

KINDS = ("premium", "pro")
SOON = 15           # days: "ends soon" in the dashboard, the Plans page and the sidebar
MAX_AMOUNT = 100000
LOG_KEEP = 60
OFFERS = {"month": 9.99, "life": 299}   # the first prices, $
ORDER_KEEP = 2000   # answered orders kept
SELLING = False     # the Pricing page and its PayPal payments are hidden until Stripe is set up: True shows them again everywhere
OPEN_DAYS = 30      # a started order without a payment is forgotten after this


def _data():
    d = ds.read(ds.PLANS_FILE, {})
    return {"plans": d.get("plans", {}), "past": d.get("past", []), "offers": {"paypal": "", **OFFERS, **d.get("offers", {})}, "orders": d.get("orders", [])}


def _day_end(text):
    """The last second (UTC) of a YYYY-MM-DD day."""
    try:
        day = datetime.strptime(text, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        raise ValueError("Choose the last day of the plan.")
    return int((day + timedelta(days=1)).timestamp()) - 1


def save(body, by):
    """An admin gives, renews or changes a plan: {email, plan, until "YYYY-MM-DD" | "" = no end, amount, note}."""
    email = ds.clean_str(body.get("email"), 120).lower()
    if not ds.EMAIL_RE.match(email):
        raise ValueError("Enter a valid e-mail address.")
    plan = body.get("plan")
    if plan not in KINDS:
        raise ValueError("Choose Premium or Professional.")
    now = int(time.time())
    until = _day_end(body.get("until")) if body.get("until") else 0
    if until and until < now:
        raise ValueError("The last day must be today or later.")
    if until > now + 3660 * 86400:
        raise ValueError("A plan can last at most 10 years.")
    try:
        amount = round(float(body.get("amount") or 0), 2)
    except (TypeError, ValueError):
        raise ValueError("The amount must be a number.")
    if not 0 <= amount <= MAX_AMOUNT:   # also refuses NaN
        raise ValueError(f"The amount must be between 0 and {MAX_AMOUNT}.")
    note = ds.clean_str(body.get("note"), 200)
    with ds.lock:
        d = _data()
        cur = d["plans"].get(email)
        active = ds.plan_active(cur, now)
        what = "given" if not active else "renewed" if cur["plan"] == plan and (not until or (cur["until"] and until > cur["until"])) else "changed"
        start = now if not active else cur["until"] if what == "renewed" and cur["until"] else now
        rec = cur or {"log": []}
        if not amount and what == "changed":   # a correction of the date or the plan: what was paid stays paid
            rec.setdefault("amount", 0)
        else:
            rec["amount"] = amount
        rec.update(plan=plan, until=until, note=note, since=rec["since"] if active else now)
        rec["log"] = (rec["log"] + [{"t": now, "what": what, "plan": plan, "from": start, "until": until, "amount": amount, "note": note, "by": by}])[-LOG_KEEP:]
        d["plans"][email] = rec
        ds.write(ds.PLANS_FILE, d)


# ---------------------------------------------------------------- the two offers, and the members' orders
PAYPAL_ME = re.compile(r"(?:https?://)?(?:www\.)?(?:paypal\.me|paypal\.com/paypalme)/([A-Za-z0-9]{1,20})/?", re.I)


def offers():
    """For the Pricing page: the prices, and whether PayPal is set up (never the account itself). None while nothing is sold."""
    if not SELLING:
        return None
    o = _data()["offers"]
    return {"month": o["month"], "life": o["life"], "paypal": bool(o["paypal"])}


def save_offers(body):
    out = {}
    for k, name in (("month", "The price of one month"), ("life", "The price of full access for good")):
        try:
            out[k] = round(float(body.get(k)), 2)
        except (TypeError, ValueError):
            raise ValueError(f"{name}: enter a number.")
        if not 0.5 <= out[k] <= 10000:   # also refuses NaN
            raise ValueError(f"{name}: enter a number from 0.50 to 10000.")
    pp = ds.clean_str(body.get("paypal"), 120)
    me = PAYPAL_ME.fullmatch(pp)
    if pp and not me and not ds.EMAIL_RE.match(pp):
        raise ValueError("PayPal: enter your PayPal.me link (paypal.me/yourname) or the e-mail address of your PayPal account.")
    out["paypal"] = me[1] if me else pp.lower()
    with ds.lock:
        ds.write(ds.PLANS_FILE, {**_data(), "offers": out})


def _pay_url(o, paypal):
    """PayPal's own payment page, with the amount filled in."""
    if "@" not in paypal:
        return f"https://www.paypal.com/paypalme/{quote(paypal)}/{o['amount']:.2f}USD"
    name = "AUTOLAXY Premium, " + ("1 month" if o["offer"] == "month" else "for good")
    return "https://www.paypal.com/cgi-bin/webscr?" + urlencode({"cmd": "_xclick", "business": paypal, "item_name": f"{name} ({o['id']})", "custom": o["id"],
                                                                "amount": f"{o['amount']:.2f}", "currency_code": "USD", "no_shipping": "1"})


def _mine(d, email, now):
    """The member's order that is not answered yet."""
    return next((o for o in d["orders"] if o["email"] == email and (o["state"] == "sent" or (o["state"] == "open" and o["t"] > now - OPEN_DAYS * 86400))), None)


def my_order(email):
    """For the Pricing page: the order that waits, or the last one while it was refused (30 days): {id, offer, amount, state, tx, url, note}."""
    d, now = _data(), int(time.time())
    o = _mine(d, email, now) or next((o for o in d["orders"] if o["email"] == email and o["state"] in ("ok", "no")), None)
    if not o or o["state"] == "ok" or (o["state"] == "no" and o["done"] < now - 30 * 86400):
        return None
    out = {k: o.get(k, "") for k in ("id", "offer", "amount", "state", "tx", "note")}
    out["url"] = _pay_url(o, d["offers"]["paypal"]) if o["state"] == "open" and d["offers"]["paypal"] else ""
    return out


def order(email, offer, admins):
    """The member wants to pay: nothing is opened yet. A started order they did not pay is replaced."""
    if not SELLING:
        raise ValueError("Payments are not open at the moment.")
    if offer not in OFFERS:
        raise ValueError("Choose one month or full access for good.")
    with ds.lock:
        d, now = _data(), int(time.time())
        if not d["offers"]["paypal"]:
            raise ValueError("Payment with PayPal is not set up yet. Please contact us.")
        a = ds.access_info(email, admins)
        if a["fullAccess"] and not a["until"]:
            raise ValueError("You already have full access without an end date.")
        cur = _mine(d, email, now)
        if cur and cur["state"] == "sent":
            raise ValueError("We are still checking your last payment.")
        d["orders"] = [o for o in d["orders"] if o is not cur and not (o["state"] == "open" and o["t"] <= now - OPEN_DAYS * 86400)]
        d["orders"].insert(0, {"id": "AX-" + "".join(secrets.choice("23456789ABCDEFGHJKLMNPQRSTUVWXYZ") for _ in range(6)), "email": email, "offer": offer,
                               "amount": d["offers"][offer], "state": "open", "t": now})
        kept = [o for o in d["orders"] if o["state"] in ("ok", "no")][:ORDER_KEEP]
        d["orders"] = [o for o in d["orders"] if o["state"] in ("open", "sent") or o in kept]
        ds.write(ds.PLANS_FILE, d)
    return my_order(email)


def paid(email, oid, tx):
    """The member says the order is paid: PayPal's transaction ID, checked by an admin before anything opens."""
    tx = re.sub(r"[\s#-]", "", ds.clean_str(tx, 60)).upper()
    if not re.fullmatch(r"[A-Z0-9]{10,30}", tx):
        raise ValueError("Enter the transaction ID from PayPal's receipt: 17 letters and digits.")
    with ds.lock:
        d, now = _data(), int(time.time())
        o = _mine(d, email, now)
        if not o or o["id"] != oid or o["state"] != "open":
            raise LookupError("This order does not exist (any more). Start again.")
        if any(x.get("tx") == tx and x["state"] in ("sent", "ok") for x in d["orders"]):
            raise ValueError("This transaction ID was already used.")
        o.update(state="sent", tx=tx, sent=now)
        ds.write(ds.PLANS_FILE, d)
    return my_order(email)


def cancel(email, oid):
    """The member gives up an order they did not pay."""
    with ds.lock:
        d = _data()
        d["orders"] = [o for o in d["orders"] if not (o["email"] == email and o["id"] == oid and o["state"] == "open")]
        ds.write(ds.PLANS_FILE, d)


def _month_later(t):
    """The same day of the next month (31 January: the last day of February), as YYYY-MM-DD."""
    d = datetime.fromtimestamp(t, timezone.utc)
    y, m = d.year + d.month // 12, d.month % 12 + 1
    return f"{y}-{m:02d}-{min(d.day, calendar.monthrange(y, m)[1]):02d}"


def decide(oid, ok, note, by):
    """An admin found the payment in PayPal (the plan starts, or goes on after its end), or did not. Answers the order."""
    note = ds.clean_str(note, 200)
    with ds.lock:
        d, now = _data(), int(time.time())
        o = next((x for x in d["orders"] if x["id"] == oid and x["state"] == "sent"), None)
        if not o:
            raise ValueError("This payment was already answered.")
        if not ok and len(note) < 3:
            raise ValueError("Write why: the member sees it.")
        if ok:
            cur = d["plans"].get(o["email"])
            live = ds.plan_active(cur, now)
            if live and not cur["until"]:
                raise ValueError("This member already has full access without an end date: refuse the order and give the money back.")
            save({"email": o["email"], "plan": cur["plan"] if live else "premium", "amount": o["amount"], "note": f"PayPal {o['tx']} ({o['id']})",
                  "until": _month_later(cur["until"] if live else now) if o["offer"] == "month" else ""}, by)
            d = _data()
            o = next(x for x in d["orders"] if x["id"] == oid)
        o.update(state="ok" if ok else "no", done=now, by=by, note="" if ok else note)
        ds.write(ds.PLANS_FILE, d)
        notes = ds._notes()
        ds._notify(notes, o["email"], "payok" if ok else "payno", ("AUTOLAXY team", "team"), o["id"], "", o["offer"], "" if ok else note)
        ds.write("notifications.json", notes)
        return o


def tell_admins(emails, email, o):
    """The bell of the admins: a payment to check."""
    with ds.lock:
        notes = ds._notes()
        for e in emails:
            ds._notify(notes, e, "paynew", (ds._display_name(email), ds._hash(email, 16)), o["id"], f"${o['amount']:.2f} · {o['id']}", o["offer"], "")
        ds.write("notifications.json", notes)


def waiting():
    return sum(1 for o in _data()["orders"] if o["state"] == "sent")


def end(email, by):
    """An admin stops a plan now (it stays in the list of ended plans)."""
    with ds.lock:
        d = _data()
        cur = d["plans"].get(email)
        now = int(time.time())
        if not ds.plan_active(cur, now):
            raise LookupError("This member has no plan that is running.")
        cur["until"] = now - 1
        cur["log"] = (cur["log"] + [{"t": now, "what": "ended", "plan": cur["plan"], "from": now, "until": now, "amount": 0, "note": "", "by": by}])[-LOG_KEEP:]
        ds.write(ds.PLANS_FILE, d)


def forget(email):
    """Account deletion: the plan goes; its payments stay in the totals without a name."""
    with ds.lock:
        d = _data()
        rec, own = d["plans"].pop(email, None), [o for o in d["orders"] if o["email"] == email]
        if rec:
            d["past"] += [{"t": x["t"], "plan": x["plan"], "amount": x["amount"]} for x in rec["log"] if x["amount"]]
        if own:
            d["orders"] = [o for o in d["orders"] if o["email"] != email]
        if rec or own:
            ds.write(ds.PLANS_FILE, d)


def export(email):
    d = _data()
    rec, own = d["plans"].get(email), [{k: v for k, v in o.items() if k not in ("by", "email")} for o in d["orders"] if o["email"] == email]
    if not rec and not own:
        return None
    return {**({**rec, "log": [{k: v for k, v in x.items() if k != "by"} for x in rec["log"]]} if rec else {}), "orders": own}


def _month(t):
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m")


def payload(admins):
    """The Plans page: one row per member who has, or had, a plan or another free access; admins are left out (they always
    have full access). type: plan | coupon | list (full access given by an admin); state: active | ended. With the orders,
    the offers, the totals and the money of the last 12 months."""
    now = int(time.time())
    users = ds.read("users.json", {})
    d, grants, access = _data(), ds.read("grants.json", {}), set(ds.access_list())
    used = {}   # when a coupon was used: the start of that access
    for c in ds.coupons():
        for u in c["uses"]:
            used[(u["email"], c["code"])] = u["at"]
    rows = []
    for email in set(users) | set(d["plans"]) | set(grants) | access:
        if email in admins:
            continue
        u, p, g = users.get(email) or {}, d["plans"].get(email), grants.get(email)
        row = None
        live = ds.plan_active(p, now)
        g_live = bool(g) and (g["until"] == 0 or g["until"] > now)
        if email in access and not live:
            row = {"type": "list", "state": "active", "since": None, "until": 0}
        elif live or (p and not g_live):
            row = {"type": "plan", "state": "active" if live else "ended", "plan": p["plan"], "since": p["since"], "until": p["until"],
                   "amount": p["amount"], "note": p["note"]}
            if live and g_live:   # the access goes on with the coupon when the plan ends
                row["then"] = g["until"]
        elif g:
            row = {"type": "coupon", "state": "active" if g_live else "ended", "code": g.get("code", ""), "since": used.get((email, g.get("code"))), "until": g["until"]}
        if not row:
            continue
        if p:
            row["log"] = p["log"][::-1]
            row["paid"] = round(sum(x["amount"] for x in p["log"]), 2)
        if email in access and row["type"] == "plan":
            row["list"] = True   # full access stays after the plan
        row.update(email=email, name=u.get("name", ""), username=u.get("username", ""), picture=u.get("picture", ""), role=u.get("role", ""),
                   country=u.get("country", ""), seen=u.get("last_seen"), member=bool(u.get("role")))
        rows.append(row)
    rows.sort(key=lambda r: (r["state"] != "active", r["until"] == 0, r["until"] if r["state"] == "active" else -r["until"], r["email"]))
    who = lambda o: {**o, "name": (users.get(o["email"]) or {}).get("name", ""), "username": (users.get(o["email"]) or {}).get("username", "")}
    pp = d["offers"]["paypal"]
    return {"rows": rows, "selling": SELLING, "offers": {**d["offers"], "paypal": pp if not pp or "@" in pp else "paypal.me/" + pp}, "orders": [who(o) for o in d["orders"] if o["state"] == "sent"][::-1],
            "answered": [who(o) for o in d["orders"] if o["state"] in ("ok", "no")][:30], "now": now, "soon": SOON, "limit": _limit(now), "totals": _totals(rows, d, now), "money": _money(d, now),
            "members": sorted(({"email": e, "name": u.get("name", "")} for e, u in users.items() if u.get("role") and e not in admins), key=lambda x: x["email"])}


def _limit(now):
    """The end of the last day that counts as "within SOON days"."""
    return (now // 86400 + SOON + 1) * 86400 - 1


def _soon(r, now):
    """Access that ends within SOON days and does not go on by itself (a coupon after the plan, full access for good)."""
    limit = _limit(now)
    return r["state"] == "active" and 0 < r["until"] <= limit and not r.get("list") and not ("then" in r and (r["then"] == 0 or r["then"] > limit))


def _totals(rows, d, now):
    live = [r for r in rows if r["state"] == "active"]
    plan = [r for r in live if r["type"] == "plan"]
    log = [x for p in d["plans"].values() for x in p["log"]] + d["past"]
    month = _month(now)
    return {"paying": sum(1 for r in plan if r["amount"]), "gifts": sum(1 for r in plan if not r["amount"]),
            "premium": sum(1 for r in plan if r["amount"] and r["plan"] == "premium"), "pro": sum(1 for r in plan if r["amount"] and r["plan"] == "pro"),
            "coupon": sum(1 for r in live if r["type"] == "coupon"), "list": sum(1 for r in live if r["type"] == "list"),
            "orders": sum(1 for o in d["orders"] if o["state"] == "sent"), "soon": sum(1 for r in live if _soon(r, now)),
            "ended": sum(1 for r in rows if r["state"] == "ended"),
            "month": round(sum(x["amount"] for x in log if _month(x["t"]) == month), 2), "money": round(sum(x["amount"] for x in log), 2)}


def _money(d, now):
    """What was paid in each of the last 12 months, the oldest first."""
    t = datetime.fromtimestamp(now, timezone.utc)
    months = []
    y, m = t.year, t.month
    for _ in range(12):
        months.append(f"{y}-{m:02d}")
        y, m = (y, m - 1) if m > 1 else (y - 1, 12)
    got = dict.fromkeys(reversed(months), 0)
    for x in [x for p in d["plans"].values() for x in p["log"]] + d["past"]:
        if _month(x["t"]) in got:
            got[_month(x["t"])] += x["amount"]
    return [{"month": k, "amount": round(v, 2)} for k, v in got.items()]


def ending(admins):
    """The members whose access ends within SOON days, the first to end first."""
    p = payload(admins)
    return [{k: r.get(k) for k in ("email", "name", "type", "plan", "until", "amount")} for r in p["rows"] if _soon(r, p["now"])], p["totals"]
