"""Members' roles, given by the admins (admin site, Users & access), and the approvals of editors' work.

data/roles.json  {email: {role, rights, by, at}}   (a member without an entry is an ordinary member)
  reader   read only: learns (courses, simulators, quizzes, exams, certificates, private notes) but does nothing
           that others see: no review, no news comment or like, nothing in the community (server.py checks it)
  editor   works in the admin site on the parts listed in `rights` (RIGHTS) and nothing else. An editor never
           publishes and never changes what is published: they save drafts and ask an admin to publish them.
The admins themselves (server/config.json, server/admins.py) have every right and cannot be given a role.

data/approvals.json  {"<kind>:<id>": {kind, id, title, icon, by, at, state, note, nby, nat, reply, log}}
  kind   course | sim | challenge | news
  state  pending (the editor asks to publish it) | changes (an admin sent it back, with a note)
         | approved (an admin published it) | deleted (an admin deleted it)
  title, icon   the item's name when it was last asked or answered (the history still names a deleted item)
  note   the admin's last note (sent back); reply: the editor's answer to it, required to ask again after a send-back
         ("all done", or why something was not changed), so the admin can decide; a new send-back clears it
  log    [{t, what asked|back|approved|deleted, by, note}], the last LOG steps (an "asked" step's note = the reply)
pending and changes wait (`ACTIVE`); the answered ones stay as history (the newest HISTORY), shown to the admins
(Approvals) and to the editor who asked (My requests). An editor who deletes their own draft removes its entry.
Notifications (datastore._notify, js/notify.js): "aask" to every admin when an editor asks ("areply" when they ask
again after a send-back, with their answer), "aback" (the note),
"aok" and "adel" to the editor when an admin answers; aid = "<kind>:<id>", cid = kind.
"""
import time

import datastore as ds

ROLES = ("member", "reader", "editor")
RIGHTS = ("courses", "sims", "challenges", "news")          # the admin site's sections an editor can be given
KINDS = {"course": "courses", "sim": "sims", "challenge": "challenges", "news": "news"}   # approval kind -> the right it needs
ACTIVE = ("pending", "changes")
HISTORY = 150   # answered requests kept
LOG = 20
READ_ONLY = "Your account can only read: you can learn, but not post, comment, like or review."


def _roles():
    d = ds.read("roles.json", {})
    return d if isinstance(d, dict) else {}


def role_of(email):
    """{role, rights} of a member (role "member", no rights, when nothing was given)."""
    r = _roles().get(str(email or "").lower()) if email else None
    if not r or r.get("role") not in ROLES:
        return {"role": "member", "rights": []}
    return {"role": r["role"], "rights": [x for x in r.get("rights", []) if x in RIGHTS] if r["role"] == "editor" else []}


def is_reader(email):
    return role_of(email)["role"] == "reader"


def editor_rights(email):
    r = role_of(email)
    return r["rights"] if r["role"] == "editor" else []


def all_roles():
    return {e: role_of(e) for e in _roles()}


def set_role(email, role, rights, by):
    email = str(email or "").strip().lower()
    if role not in ROLES:
        raise ValueError("Unknown role.")
    rights = [x for x in RIGHTS if x in (rights or [])]
    if role == "editor" and not rights:
        raise ValueError("Tick at least one part of the admin site the editor can work on.")
    with ds.lock:
        d = _roles()
        if role == "member":
            d.pop(email, None)
        else:
            d[email] = {"role": role, "rights": rights if role == "editor" else [], "by": by, "at": int(time.time())}
        ds.write("roles.json", d)
    return role_of(email)


def forget(email):
    """Account deletion: the role goes, and the member's name leaves the approvals."""
    email = str(email or "").lower()
    with ds.lock:
        d = _roles()
        if d.pop(email, None) is not None:
            ds.write("roles.json", d)
        a = _approvals()
        changed = False
        for x in a.values():
            for k in ("by", "nby"):
                if x.get(k) == email:
                    x[k], changed = "", True
        if changed:
            ds.write("approvals.json", a)


def export(email):
    r = _roles().get(str(email or "").lower())
    return {"role": {"role": r["role"], "rights": r.get("rights", []), "since": r.get("at")}} if r else {}


# ---------------------------------------------------------------- approvals
def _approvals():
    d = ds.read("approvals.json", {})
    return d if isinstance(d, dict) else {}


def _key(kind, iid):
    if kind not in KINDS:
        raise ValueError("Unknown kind.")
    return f"{kind}:{iid}"


def approval(kind, iid):
    return _approvals().get(_key(kind, iid))


def approvals():
    return list(_approvals().values())


def pending_count():
    return sum(1 for x in _approvals().values() if x.get("state") == "pending")


def _step(x, what, by, note=""):
    x.setdefault("log", []).append({"t": int(time.time()), "what": what, "by": by, **({"note": note} if note else {})})
    del x["log"][:-LOG]


def _prune(a):
    old = sorted((k for k, x in a.items() if x.get("state") not in ACTIVE), key=lambda k: -(a[k].get("nat") or 0))
    for k in old[HISTORY:]:
        del a[k]


def submit(kind, iid, by, title="", icon="", reply=""):
    """An editor asks the admins to publish an item (a note the admins left before is kept until they decide).
    After a send-back they answer the note (reply): what they changed, or why they did not."""
    reply, now = ds.clean_str(str(reply or "").replace("\r\n", "\n"), 1000).strip(), int(time.time())
    with ds.lock:
        a = _approvals()
        old = a.get(_key(kind, iid)) or {}
        if old.get("state") not in ACTIVE:   # a new request: the answer to an earlier one is history
            old = {"log": old.get("log", [])}
        if old.get("state") == "changes" and not reply:
            raise ValueError("Answer the admin's note: what you changed, or why you did not.")
        if old.get("state") == "changes":
            old.update(reply=reply, rat=now)
        x = a[_key(kind, iid)] = {**old, "kind": kind, "id": iid, "by": by, "at": now, "state": "pending",
                                  "title": ds.clean_str(title, 140) or old.get("title", ""), "icon": ds.clean_str(icon, 8)}
        _step(x, "asked", by, reply if old.get("rat") == now else "")
        ds.write("approvals.json", a)
        return dict(x)


def send_back(kind, iid, note, by):
    """An admin does not publish it yet: back to the editor, with what to change."""
    note = ds.clean_str(str(note or "").replace("\r\n", "\n"), 1000)
    if not note.strip():
        raise ValueError("Tell the editor what to change.")
    with ds.lock:
        a = _approvals()
        x = a.get(_key(kind, iid))
        if not x or x.get("state") not in ACTIVE:
            raise LookupError("Nobody asked to publish this.")
        x.update({"state": "changes", "note": note, "nby": by, "nat": int(time.time()), "reply": "", "rat": 0})
        _step(x, "back", by, note)
        ds.write("approvals.json", a)
        return dict(x)


def approve(kind, iid, by, title=""):
    """An admin published the item: the request (if one waits) is answered. The entry, or None."""
    with ds.lock:
        a = _approvals()
        x = a.get(_key(kind, iid))
        if not x or x.get("state") not in ACTIVE:
            return None
        x.update({"state": "approved", "nby": by, "nat": int(time.time()), "title": ds.clean_str(title, 140) or x.get("title", "")})
        _step(x, "approved", by)
        _prune(a)
        ds.write("approvals.json", a)
        return dict(x)


def clear(kind, iid, by=None):
    """The item was deleted. By an admin (by): a waiting request becomes history ("deleted") and is returned, to tell the
    editor; by its editor: the entry goes. Answered requests stay as history."""
    with ds.lock:
        a = _approvals()
        x = a.get(_key(kind, iid))
        if not x or x.get("state") not in ACTIVE:
            return None
        if by:
            x.update({"state": "deleted", "nby": by, "nat": int(time.time())})
            _step(x, "deleted", by)
            _prune(a)
        else:   # withdrawn by its editor: the admins' notifications of it have nothing left to answer
            del a[_key(kind, iid)]
            notes = ds._notes()
            _settle(notes, _key(kind, iid))
            ds.write("notifications.json", notes)
        ds.write("approvals.json", a)
        return dict(x) if by else None


def _settle(notes, key):
    """Marks as read the admins' "aask"/"areply" notifications of a request (answered, asked again, or withdrawn)."""
    for mine in notes.values():
        for n in mine:
            if n.get("kind") in ("aask", "areply") and n.get("aid") == key:
                n["read"] = True


def tell(emails, what, actor, x, note=""):
    """Notifications about a request (what: aask areply aback aok adel), from actor (an e-mail address) to emails.
    The admins' earlier "aask"/"areply" notifications of the item are marked read: one admin dealt with it, or a newer
    request replaces them."""
    if not x:
        return
    key, users = f"{x['kind']}:{x['id']}", ds.read("users.json", {})
    name = (users.get(actor) or {}).get("name") or "AUTOLAXY"
    with ds.lock:
        notes = ds._notes()
        _settle(notes, key)
        for e in dict.fromkeys(emails):
            if e and e != actor:
                ds._notify(notes, e, what, (name, ds._hash(actor, 16)), key, x.get("title") or x["id"], x["kind"], note)
        ds.write("notifications.json", notes)


def rename(kind, old, new):
    """The item got a new id: its approval follows it."""
    if old == new or not old:
        return
    with ds.lock:
        a = _approvals()
        x = a.pop(_key(kind, old), None)
        if x is not None:
            x["id"] = new
            a[_key(kind, new)] = x
            ds.write("approvals.json", a)
