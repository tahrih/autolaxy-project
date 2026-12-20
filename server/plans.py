"""Paid plans: which member has Premium or Professional, since when, until when, and what they paid.

Payments are not connected to the platform: an admin enters a plan by hand (admin.html#/plans) when a member has paid, or
gives one for free. While it runs, the member has full access (datastore.access_info, source "plan"); the day after its
end it stops by itself. "Choose Premium" on the Pricing page is only a demo (the learner state's "plan"): it is listed
apart as a wish, never as a paid plan.

data/plans.json: {"plans": {email: {plan premium|pro, since, until (0 = no end), amount (paid for the current period, $),
                                    note, log: [{t, what given|renewed|changed|ended, plan, from, until, amount, note, by}]}},
                  "past": [{t, plan, amount}]   payments of deleted accounts: they stay in the totals, without a name}
Times are seconds; a plan ends at the end of its last day (UTC)."""
import time
from datetime import datetime, timedelta, timezone

import datastore as ds

KINDS = ("premium", "pro")
SOON = 15           # days: "ends soon" in the dashboard, the Plans page and the sidebar
MAX_AMOUNT = 100000
LOG_KEEP = 60


def _data():
    d = ds.read(ds.PLANS_FILE, {})
    return {"plans": d.get("plans", {}), "past": d.get("past", [])}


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
        rec = d["plans"].pop(email, None)
        if rec:
            d["past"] += [{"t": x["t"], "plan": x["plan"], "amount": x["amount"]} for x in rec["log"] if x["amount"]]
            ds.write(ds.PLANS_FILE, d)


def export(email):
    rec = _data()["plans"].get(email)
    return {**rec, "log": [{k: v for k, v in x.items() if k != "by"} for x in rec["log"]]} if rec else None


def _month(t):
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m")


def payload(admins):
    """The Plans page: one row per member who has, or had, a plan or another free access; admins are left out (they always
    have full access). type: plan | coupon | list (full access given by an admin) | wish (chose a plan on the Pricing
    page: a demo, nothing paid); state: active | ended. With the totals and the money of the last 12 months."""
    now = int(time.time())
    users = ds.read("users.json", {})
    d, grants, access = _data(), ds.read("grants.json", {}), set(ds.access_list())
    used = {}   # when a coupon was used: the start of that access
    for c in ds.coupons():
        for u in c["uses"]:
            used[(u["email"], c["code"])] = u["at"]
    wishes = {s["_who"]: s["plan"] for s in ds._all_states() if s.get("plan") in KINDS}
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
        elif wishes.get(ds._hash(email)):
            row = {"type": "wish", "state": "active", "plan": wishes[ds._hash(email)], "since": None, "until": 0}
        if not row:
            continue
        if p:
            row["log"] = p["log"][::-1]
            row["paid"] = round(sum(x["amount"] for x in p["log"]), 2)
        if email in access and row["type"] == "plan":
            row["list"] = True   # full access stays after the plan
        row.update(email=email, name=u.get("name", ""), username=u.get("username", ""), picture=u.get("picture", ""), role=u.get("role", ""),
                   country=u.get("country", ""), seen=u.get("last_seen"), member=bool(u.get("role")), wish=wishes.get(ds._hash(email), ""))
        rows.append(row)
    rows.sort(key=lambda r: (r["state"] != "active", r["until"] == 0, r["until"] if r["state"] == "active" else -r["until"], r["email"]))
    return {"rows": rows, "now": now, "soon": SOON, "limit": _limit(now), "totals": _totals(rows, d, now), "money": _money(d, now),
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
            "wish": sum(1 for r in live if r["type"] == "wish"), "soon": sum(1 for r in live if _soon(r, now)),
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
