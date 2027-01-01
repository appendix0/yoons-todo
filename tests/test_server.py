"""python3 -m unittest tests.test_server"""
import http.client
import json
import os
import pwd
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

TMP = Path(tempfile.mkdtemp())
os.environ.update(TODO_DATA=str(TMP / "data"), TODO_CONFIG=str(TMP / "config.json"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server as s  # noqa: E402

ME = pwd.getpwuid(os.getuid()).pw_name


class Api(unittest.TestCase):
    def setUp(self):
        (TMP / "data/planner.db").unlink(missing_ok=True)
        s.CONFIG.write_text(json.dumps({"devices": {"100.1.1.1": "iPad"}, "accounts": {ME: "roy"}}))
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), s.Handler)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()

    def call(self, method, path, body=None, ctype="application/json"):
        c = http.client.HTTPConnection("127.0.0.1", self.srv.server_address[1])
        c.request(method, path, json.dumps(body) if body is not None else None, {"Content-Type": ctype} if body is not None else {})
        r = c.getresponse()
        raw = r.read()
        c.close()
        return r.status, json.loads(raw) if r.headers.get_content_type() == "application/json" else raw

    def put(self, rid, **patch):
        return self.call("POST", "/api/put", {"id": rid, "patch": patch})

    def item(self, rid):
        return next((i for i in self.call("GET", "/api/state")[1]["items"] if i["id"] == rid), None)

    def test_dump_one_per_line(self):
        st, r = self.call("POST", "/api/dump", {"text": "- call mom\n\n2) 논문 읽기\n3.5 inch disk\n"})
        self.assertEqual([i["text"] for i in r["items"]], ["call mom", "논문 읽기", "3.5 inch disk"])
        self.assertEqual(r["in_dump"], 3)
        many = [f"thought {n}" for n in range(30)]
        self.call("POST", "/api/dump", {"text": "\n".join(many)})
        got = [i["text"] for i in sorted(self.call("GET", "/api/state")[1]["items"], key=lambda i: i["created"])]
        self.assertEqual([x for x in got if x in many], many)
        self.assertEqual(self.call("POST", "/api/dump", {"text": " \n"})[0], 400)

    def test_eva_writes_down_roys_words(self):
        s.CONFIG.write_text(json.dumps({"devices": {}, "accounts": {ME: "eva"}}))
        self.assertEqual(self.call("POST", "/api/dump", {"text": "x", "by": "roy"})[1]["items"][0]["by"], "roy")
        self.assertEqual(self.put("y", text="y")[1]["by"], "eva")
        self.assertEqual(self.call("GET", "/api/changes?skip=eva")[1]["changes"], [])

    def test_sorting_empties_the_dump(self):
        rid = self.call("POST", "/api/dump", {"text": "x"})[1]["items"][0]["id"]
        for patch, still in (({"type": "scheduled"}, True), ({"date": "2099-01-01"}, False), ({"type": "next", "date": ""}, True),
                             ({"tags": ["P1"]}, False), ({"type": "revisit"}, True), ({"type": "delegated"}, True),
                             ({"type": "someday"}, False)):
            self.assertEqual(self.put(rid, **patch)[0], 200)
            self.assertEqual(self.item(rid)["dump"], still, patch)

    def test_today_keeps_leftovers_and_due(self):
        self.put("a", text="late", type="scheduled", date="2020-01-01")
        self.put("b", text="due", type="next", tags=["P2"], due=s.today())
        self.put("c", text="later", type="scheduled", date="2099-01-01")
        self.assertEqual([self.item(x)["today"] for x in "abc"], [True, True, False])
        self.put("g", text="gym", type="scheduled", date="2020-01-01", time="16:00")
        self.assertEqual((self.item("g")["today"], self.item("g")["past"]), (False, True))
        self.put("g", due="2020-01-02")
        self.assertEqual((self.item("g")["today"], self.item("g")["past"]), (True, False))
        self.put("a", done=True)
        self.assertTrue(self.item("a")["today"])      # done today stays visible today

    def test_undo(self):
        self.put("a", text="keep me")
        n = self.call("POST", "/api/delete", {"id": "a"})[1]["undo"]
        self.assertIsNone(self.item("a"))
        self.assertEqual(self.call("POST", "/api/undo", {"n": n})[0], 200)
        self.assertEqual(self.item("a")["text"], "keep me")
        self.put("a", text="edited")
        self.assertEqual(self.call("POST", "/api/undo", {"n": 1})[0], 400)   # changed since
        self.assertEqual([c["what"] for c in self.call("GET", "/api/changes")[1]["changes"]], ["added", "deleted", "added", "changed"])

    def test_bad_input(self):
        for patch in ({"text": ""}, {"text": "x", "type": "nope"}, {"text": "x", "date": "1/2"}, {"text": "x", "tags": ["?"]},
                      {"text": "x", "time": "25:00"}, {"text": "x", "mins": True}, {"text": "x", "evil": 1}, {"done": True}):
            self.assertEqual(self.put("z", **patch)[0], 400, patch)
        self.assertEqual(self.call("POST", "/api/dump", {"text": "x"}, "text/plain")[0], 400)

    def test_files(self):
        self.assertEqual(self.call("GET", "/server.py")[0], 404)
        self.assertEqual(self.call("GET", "/../../../../etc/passwd")[0], 404)
        self.assertEqual(self.call("GET", "/.git/config")[0], 404)
        self.assertEqual(self.call("GET", "/")[0], 200)

    def test_import_is_repeatable(self):
        old = {"state": {"planDay": s.today(), "brainDump": "idea", "scheduled": [{"id": "f", "title": "gym", "start": "16:00", "end": "17:30"}],
                         "prioritized": [{"id": "p", "title": "paper", "mins": 60}, {"id": "q", "title": "old", "done": True}]},
               "plans": [{"id": "j", "text": "Jeju", "start": "2027-01-12", "end": "2027-01-14"}, {"id": "k", "text": "x", "deleted": True}],
               "months": {"2027-01": {"goals": [{"text": "MLCS"}]}}, "archive": {"2026-12-30": {"planDay": "2026-12-30"}}}
        self.assertEqual(self.call("POST", "/api/import", old)[1], {"items": 3, "plans": 1, "months": 1, "days": 1})
        self.assertEqual(self.call("POST", "/api/import", old)[1], {"items": 0, "plans": 0, "months": 0, "days": 0})
        self.assertEqual((self.item("f")["time"], self.item("f")["mins"], self.item("p")["today"]), ("16:00", 90, True))

    def test_who_may_connect(self):
        cfg = {"devices": {"100.1.1.1": "iPad"}, "accounts": {"gbroker": "eva"}}
        self.assertEqual(s.caller(0, {"X-Forwarded-For": "100.1.1.1"}, cfg), "roy")
        self.assertIsNone(s.caller(0, {"X-Forwarded-For": "100.9.9.9"}, cfg))
        self.assertIsNone(s.caller(0, {}, cfg))
        self.assertIsNone(s.caller(None, {"X-Forwarded-For": "100.1.1.1"}, cfg))
        self.assertIsNone(s.caller(os.getuid(), {"X-Forwarded-For": "100.1.1.1"}, cfg))   # local account faking a device
        s.CONFIG.write_text(json.dumps({"devices": {"100.1.1.1": "iPad"}, "accounts": {}}))
        self.assertEqual(self.call("GET", "/api/state")[0], 403)
        self.assertEqual(self.call("GET", "/")[0], 403)
        self.assertEqual(self.call("POST", "/api/dump", {"text": "x"})[0], 403)

    def test_week(self):
        self.put("a", text="done thing")
        self.put("a", done=True)
        import datetime as d
        t = d.date.fromisoformat(s.today())
        mon = (t - d.timedelta(days=t.weekday())).isoformat()
        w = self.call("GET", f"/api/week?start={mon}")[1]
        self.assertEqual(([i["text"] for i in w["done"]], len(w["dumped"])), (["done thing"], 1))


if __name__ == "__main__":
    unittest.main()
