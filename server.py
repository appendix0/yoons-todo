#!/usr/bin/python3
"""Yoon's To-Do server: the page and its data on this VM, for Roy's own devices only.

Listens on 127.0.0.1 behind `tailscale serve`. Nothing is keyed; a caller is known by who owns the
other end of its socket (see `caller`): tailscaled (root) speaks for a tailnet device, which must be
listed in the config; a local account must be listed too. Everyone else gets 403.

Data: one SQLite table of JSON rows (items, month plans, months, old day archive) plus a log of every
change, which gives Eva something to follow and every edit an undo.
"""
import datetime
import json
import os
import pwd
import re
import sqlite3
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HOST, PORT = "127.0.0.1", int(os.environ.get("TODO_PORT", 8775))
APP = Path(__file__).resolve().parent
DATA = Path(os.environ.get("TODO_DATA", Path.home() / ".local/share/yoons-todo"))
CONFIG = Path(os.environ.get("TODO_CONFIG", Path.home() / ".config/yoons-todo/config.json"))
KST = datetime.timezone(datetime.timedelta(hours=9))
RESET_HOUR = 6
MAX_BODY = 8 * 1024 * 1024

TYPES = ("", "scheduled", "next", "revisit", "delegated", "someday")
TAGS = ("P1", "P2", "Mindless", "Low battery", "Creative", "Computer", "Phone", "Home", "Out", "Office", "Anywhere")
ITEM = {"text": str, "note": str, "type": str, "tags": list, "date": str, "time": str, "due": str, "mins": int,
        "who": str, "book": str, "rank": (int, float), "done": bool, "at_min": (int, type(None)), "at_date": str}
STATIC = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
          ".webmanifest": "application/manifest+json"}
LOCK = threading.Lock()


class Bad(ValueError):
    """The request is wrong; the message goes back to the caller."""


def now_ms():
    return int(time.time() * 1000)


def today():
    """The app's day: KST, starting at 06:00."""
    return (datetime.datetime.now(KST) - datetime.timedelta(hours=RESET_HOUR)).strftime("%Y-%m-%d")


def db():
    DATA.mkdir(parents=True, exist_ok=True, mode=0o700)
    con = sqlite3.connect(DATA / "planner.db", timeout=10)
    con.executescript("""
        CREATE TABLE IF NOT EXISTS rows(kind TEXT, id TEXT, json TEXT, deleted INTEGER DEFAULT 0, PRIMARY KEY(kind, id));
        CREATE TABLE IF NOT EXISTS log(n INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, who TEXT, kind TEXT, id TEXT,
                                       before TEXT, after TEXT);""")
    return con


def get(con, kind, rid):
    r = con.execute("SELECT json FROM rows WHERE kind=? AND id=? AND deleted=0", (kind, rid)).fetchone()
    return json.loads(r[0]) if r else None


def rows(con, kind):
    return [json.loads(r[0]) for r in con.execute("SELECT json FROM rows WHERE kind=? AND deleted=0", (kind,))]


def store(con, who, kind, rid, after):
    """Write one row (after=None deletes it) and log the change."""
    before = get(con, kind, rid)
    if before == after:
        return
    b, a = (json.dumps(x, ensure_ascii=False) if x is not None else None for x in (before, after))
    con.execute("INSERT INTO rows VALUES(?,?,?,?) ON CONFLICT(kind, id) DO UPDATE SET json=excluded.json, "
                "deleted=excluded.deleted", (kind, rid, a or b, int(after is None)))
    con.execute("INSERT INTO log(at, who, kind, id, before, after) VALUES(?,?,?,?,?,?)", (now_ms(), who, kind, rid, b, a))


def check_item(patch):
    for k, v in patch.items():
        if k not in ITEM:
            raise Bad(f"unknown field {k!r}; fields: {', '.join(ITEM)}")
        if not isinstance(v, ITEM[k]) or (isinstance(v, bool) and ITEM[k] is not bool):
            raise Bad(f"{k} has the wrong type")
    if patch.get("type", "") not in TYPES:
        raise Bad(f"type is one of {', '.join(TYPES[1:])}, or '' for the Dump")
    if any(t not in TAGS for t in patch.get("tags", [])):
        raise Bad(f"tags are from: {', '.join(TAGS)}")
    for k in ("date", "due", "at_date"):
        if patch.get(k):
            try:
                if datetime.date.fromisoformat(patch[k]).isoformat() != patch[k]:
                    raise ValueError
            except ValueError:
                raise Bad(f"{k} is YYYY-MM-DD") from None
    if patch.get("time") and not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", patch["time"]):
        raise Bad("time is HH:MM")
    if "text" in patch and not patch["text"].strip():
        raise Bad("text is empty")
    if patch.get("book") and not re.fullmatch(r"[a-z]+/[a-z0-9._-]+", patch["book"]):
        raise Bad("book is a Memex Book name such as projects/memex")


def in_dump(it):
    """Still needs sorting: SBOS's inbox rule, plus Delegated without a check date."""
    t = it["type"]
    return not it["done"] and (not t or (t == "next" and not it["tags"])
                               or (t in ("scheduled", "revisit", "delegated") and not it["date"]))


def is_past(it, day):
    """A time block whose day is over (gym at 16:00 yesterday): it is gone, not left over. One with a deadline stays."""
    return it["type"] == "scheduled" and bool(it["time"]) and not it["due"] and "" < it["date"] < day


def on_today(it, day):
    """Dated today, due today, or left over from an earlier day."""
    if it["done"]:
        return it.get("done_day") == day
    if is_past(it, day):
        return False
    return not in_dump(it) and bool((it["date"] and it["date"] <= day) or (it["due"] and it["due"] <= day))


def put_item(con, who, rid, patch, nth=0, by=None):
    """nth keeps the order of things added in the same moment; by is whose thought it is, if not the caller's."""
    check_item(patch)
    old = get(con, "item", rid)
    if old is None:
        if "text" not in patch:
            raise Bad(f"no item {rid}")
        old = {"id": rid, "text": "", "note": "", "type": "", "tags": [], "date": "", "time": "", "due": "", "mins": 30,
               "who": "", "book": "", "rank": now_ms() + nth, "done": False, "at_min": None, "at_date": "",
               "created": now_ms() + nth, "by": by or who}
    new = {**old, **patch}
    if new["done"] and not old["done"]:
        new.update(done_at=now_ms(), done_day=today())
    elif not new["done"]:
        new.pop("done_at", None), new.pop("done_day", None)
    store(con, who, "item", rid, new)
    return new


def dump(con, who, text, by=None):
    """One thought per line; list markers are dropped."""
    lines = [re.sub(r"^\s*(?:[-*•]|\d+[.)])\s+", "", x).strip() for x in str(text).splitlines()]
    lines = [x for x in lines if x]
    if not lines:
        raise Bad("nothing to dump")
    return [put_item(con, who, str(uuid.uuid4()), {"text": x[:2000]}, n, by) for n, x in enumerate(lines)]


def state(con):
    day = today()
    items = [i for i in rows(con, "item") if not i["done"] or i.get("done_day") == day]
    for i in items:
        i["dump"], i["today"], i["past"] = in_dump(i), on_today(i, day), is_past(i, day)
    return {"day": day, "rev": rev(con), "items": sorted(items, key=lambda i: i["rank"]),
            "plans": rows(con, "plan"), "months": {m["id"]: m for m in rows(con, "month")}}


def rev(con):
    return con.execute("SELECT COALESCE(MAX(n), 0) FROM log").fetchone()[0]


def changes(con, after=None, limit=100, skip=()):
    """Newest last. `skip` drops changes made by those callers (Eva does not follow herself)."""
    q = con.execute("SELECT n, at, who, kind, id, before, after FROM log WHERE n > ? ORDER BY n DESC LIMIT ?",
                    (after or 0, limit)).fetchall()
    out = []
    for n, at, who, kind, rid, b, a in reversed(q):
        if who in skip:
            continue
        b, a = (json.loads(x) if x else None for x in (b, a))
        what = "deleted" if a is None else "added" if b is None else \
            "done" if a.get("done") and not b.get("done") else "changed"
        src = a or b
        ch = {} if a is None or b is None else \
            {k: v for k, v in a.items() if b.get(k) != v and k not in ("rank", "done_at", "done_day", "updatedAt")}
        out.append({"n": n, "at": at, "who": who, "kind": kind, "id": rid, "what": what,
                    "text": src.get("text") or src.get("planDay") or rid, "fields": ch})
    return out


def undo(con, who, n):
    r = con.execute("SELECT kind, id, before, after FROM log WHERE n=?", (n,)).fetchone()
    if not r:
        raise Bad("no such change")
    kind, rid, before, after = r
    if get(con, kind, rid) != (json.loads(after) if after else None):
        raise Bad("it has changed again since; undo the later change first")
    store(con, who, kind, rid, json.loads(before) if before else None)
    return {"undone": n}


def import_old(con, who, d):
    """Bring over the old page's browser data (or the cloud copy). Safe to repeat: existing ids are kept."""
    n = {"items": 0, "plans": 0, "months": 0, "days": 0}

    def once(kind, rid, obj):
        if con.execute("SELECT 1 FROM rows WHERE kind=? AND id=?", (kind, rid)).fetchone():
            return 0
        store(con, who, kind, rid, obj)
        return 1

    st = d.get("state") or {}
    day = st.get("planDay") or today()
    for i, j in enumerate([*(st.get("scheduled") or []), *(st.get("prioritized") or [])]):
        if j.get("done") or not (j.get("title") or "").strip() or \
                con.execute("SELECT 1 FROM rows WHERE kind='item' AND id=?", (j["id"],)).fetchone():
            continue
        p = {"text": j["title"], "date": day, "rank": now_ms() + i}
        if j.get("start"):
            a, b = ([int(x) for x in t.split(":")] for t in (j["start"], j.get("end") or j["start"]))
            p.update(type="scheduled", time=j["start"], mins=max(15, (b[0] - a[0]) * 60 + b[1] - a[1]))
        else:
            p.update(type="next", tags=["Anywhere"], mins=int(j.get("mins") or 30))
        put_item(con, who, j["id"], p)
        n["items"] += 1
    if (st.get("brainDump") or "").strip():
        have = {i["text"] for i in rows(con, "item")}
        fresh = [x for x in st["brainDump"].splitlines() if x.strip() and x.strip() not in have]
        n["items"] += len(dump(con, who, "\n".join(fresh))) if fresh else 0
    for p in d.get("plans") or []:
        if not p.get("deleted") and (p.get("text") or "").strip():
            n["plans"] += once("plan", p["id"], {k: p.get(k) for k in ("id", "text", "start", "end", "tag", "done")})
    for k, m in (d.get("months") or {}).items():
        if re.fullmatch(r"\d{4}-\d{2}", k) and (m.get("goals") or m.get("notList")):
            n["months"] += once("month", k, {"id": k, "goals": m.get("goals") or [], "notList": m.get("notList") or ""})
    for k, a in (d.get("archive") or {}).items():
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", k):
            n["days"] += once("day", k, a)
    return n


def week(con, start):
    """What happened between start (a Monday) and the next Monday: for the weekly Memex Book."""
    d0 = datetime.datetime.fromisoformat(start).replace(tzinfo=KST, hour=RESET_HOUR)
    lo, hi = (int((d0 + datetime.timedelta(days=x)).timestamp() * 1000) for x in (0, 7))
    end = (d0 + datetime.timedelta(days=6)).strftime("%Y-%m-%d")
    items = rows(con, "item")
    return {"done": sorted((i for i in items if lo <= i.get("done_at", 0) < hi), key=lambda i: i["done_at"]),
            "dumped": sorted((i for i in items if lo <= i["created"] < hi), key=lambda i: i["created"]),
            "plans": sorted((p for p in rows(con, "plan") if p["start"] <= end and p["end"] >= start),
                            key=lambda p: p["start"]),
            "open": [i for i in items if not i["done"]]}


def socket_uid(peer_port, server_port):
    """Who owns the client end of a loopback connection (kernel's table, so it cannot be forged)."""
    me, srv = f"0100007F:{peer_port:04X}", f"0100007F:{server_port:04X}"
    for line in Path("/proc/net/tcp").read_text().splitlines()[1:]:
        f = line.split()
        if f[1] == me and f[2] == srv:
            return int(f[7])
    return None


def caller(uid, headers, cfg):
    """The name changes are logged under, or None to refuse."""
    if uid is None:
        return None
    if uid == 0:       # tailscaled, which sets X-Forwarded-For itself
        return "roy" if headers.get("X-Forwarded-For", "").strip() in cfg.get("devices", {}) else None
    try:
        name = pwd.getpwuid(uid).pw_name
    except KeyError:
        return None
    return cfg.get("accounts", {}).get(name)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version, sys_version = "todo", ""

    def reply(self, code, body, ctype="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype + ("" if ctype.startswith("image") else "; charset=utf-8"))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def who(self):
        uid = socket_uid(self.client_address[1], self.server.server_address[1])
        name = caller(uid, self.headers, json.loads(CONFIG.read_text()))
        if name is None:
            self.close_connection = True
            self.reply(403, {"error": "this device is not allowed"})
        return name

    def run(self, fn):
        try:
            with LOCK:
                con = db()
                try:
                    with con:
                        out = fn(con)
                finally:
                    con.close()
            self.reply(200, out)
        except Bad as e:
            self.reply(400, {"error": str(e)})
        except ConnectionError:
            pass          # the page was closed before the answer; the write itself is done
        except Exception as e:  # noqa: BLE001 — one bad request must not look like success
            print("error:", repr(e), file=sys.stderr, flush=True)
            self.reply(500, {"error": "the planner failed; see its log"})

    def do_GET(self):
        if self.who() is None:
            return
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        num = lambda k, d: int(q[k]) if q.get(k, "").isdigit() else d  # noqa: E731
        if u.path == "/api/state":
            return self.run(state)
        if u.path == "/api/rev":
            return self.run(lambda c: {"rev": rev(c), "day": today()})
        if u.path == "/api/changes":
            skip = tuple(x for x in q.get("skip", "").split(",") if x)
            return self.run(lambda c: {"rev": rev(c), "changes": changes(c, num("after", 0), min(num("limit", 100), 500), skip)})
        if u.path == "/api/archive":
            return self.run(lambda c: {"days": rows(c, "day"), "done": [i for i in rows(c, "item") if i["done"]]})
        if u.path == "/api/week":
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", q.get("start", "")):
                return self.reply(400, {"error": "start is the week's Monday, YYYY-MM-DD"})
            return self.run(lambda c: week(c, q["start"]))
        path = (APP / (u.path.lstrip("/") or "index.html")).resolve()
        rel = path.relative_to(APP).parts if path.is_relative_to(APP) else ()
        ok = path.is_file() and path.suffix in STATIC and rel and (len(rel) == 1 or rel[0] in ("js", "css", "icons"))
        if not ok:
            return self.reply(404, {"error": "not found"})
        self.reply(200, path.read_bytes(), STATIC[path.suffix])

    def do_POST(self):
        who = self.who()
        if who is None:
            return
        # A JSON content type makes browsers ask first (and never get a yes), so no other site can post here.
        size = int(self.headers.get("Content-Length") or 0)
        if size > MAX_BODY or self.headers.get_content_type() != "application/json":
            self.close_connection = True
            return self.reply(400, {"error": "send JSON, at most 8 MB"})
        try:
            d = json.loads(self.rfile.read(size))
            if not isinstance(d, dict):
                raise ValueError
        except ValueError:
            return self.reply(400, {"error": "not a JSON object"})
        kind, rid = d.get("kind", "item"), str(d.get("id") or uuid.uuid4())

        def put(con):
            patch = d.get("patch")
            if not isinstance(patch, dict):
                raise Bad("patch is missing")
            if kind == "item":
                return put_item(con, who, rid, patch)
            if kind not in ("plan", "month"):
                raise Bad("kind is item, plan or month")
            new = {**(get(con, kind, rid) or {}), **patch, "id": rid}
            if kind == "plan":
                check_item({"date": new.get("start") or "-", "due": new.get("end") or "-"})
                if new["end"] < new["start"]:
                    raise Bad("end is before start")
            store(con, who, kind, rid, new)
            return new

        def delete(con):
            if get(con, kind, rid) is None:
                raise Bad(f"no {kind} {rid}")
            store(con, who, kind, rid, None)
            return {"deleted": rid, "undo": rev(con)}

        def add(con):
            made = dump(con, who, d.get("text") or "", "roy" if d.get("by") == "roy" else None)   # Eva wrote down his words
            return {"added": len(made), "items": made, "in_dump": sum(map(in_dump, rows(con, "item")))}

        fn = {"/api/put": put, "/api/delete": delete, "/api/dump": add,
              "/api/undo": lambda c: undo(c, who, d.get("n")),
              "/api/import": lambda c: import_old(c, who, d)}.get(urlparse(self.path).path)
        return self.run(fn) if fn else self.reply(404, {"error": "not found"})

    def log_message(self, fmt, *args):
        pass       # what Roy writes and when stays out of the journal


if __name__ == "__main__":
    print(f"Yoon's To-Do on http://{HOST}:{PORT}, data in {DATA}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
