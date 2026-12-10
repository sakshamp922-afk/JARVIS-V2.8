"""Offline tests for the v2.8 additions. Run:  python -m unittest discover -s tests -v
No network, no Gemini, no WhatsApp/mail account needed (all external parts are faked)."""
import json, os, struct, sys, tempfile, time, types, unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
if "pyautogui" not in sys.modules:                    # headless CI: fake the GUI library
    fake = types.ModuleType("pyautogui"); fake.FAILSAFE = True; fake.PAUSE = 0
    fake.calls = []
    for n in ("press", "hotkey", "write", "screenshot"):
        setattr(fake, n, (lambda _n: (lambda *a, **k: fake.calls.append((_n, a))))(n))
    sys.modules["pyautogui"] = fake

from actions import model_maker as mm


class ModelMaker(unittest.TestCase):
    def test_every_template_builds_valid_glb_and_stl(self):
        with tempfile.TemporaryDirectory() as d:
            for word in ["car", "house", "robot", "tree", "rocket", "plane", "chair", "table", "tower", "boat", "snowman", "lamp", "zebra"]:
                r = mm.make_model(word, use_ai=False, open_after=False, out_dir=Path(d))
                b = Path(r["glb"]).read_bytes()
                magic, ver, total = struct.unpack("<III", b[:12])
                self.assertEqual((magic, ver, total), (0x46546C67, 2, len(b)), word)
                jl = struct.unpack("<I", b[12:16])[0]
                g = json.loads(b[20:20 + jl])
                for acc in g["accessors"]:
                    view = g["bufferViews"][acc["bufferView"]]
                    width = {"VEC3": 12, "SCALAR": 4}[acc["type"]]
                    self.assertEqual(view["byteLength"], acc["count"] * width)
                stl = Path(r["stl"]).read_bytes()
                self.assertEqual(len(stl), 84 + 50 * struct.unpack("<I", stl[80:84])[0])
                self.assertGreater(r["triangles"], 10)

    def test_normalize_cleans_bad_ai_output(self):
        d = mm.normalize({"name": "x" * 200, "parts": [
            {"shape": "cube", "size": [1, "bad", 1e9], "pos": [0, 0], "color": "red"},
            {"shape": "teapot"}, "junk",
            {"shape": "capsule", "size": [0.2, 1, 0.2], "pos": [0, 1, 0]}]})
        self.assertEqual(len(d["name"]), 60)
        self.assertEqual(d["parts"][0]["shape"], "box")
        self.assertEqual(d["parts"][0]["size"], [1.0, 1.0, 50.0])
        self.assertEqual(d["parts"][0]["color"], "#e53935")
        self.assertEqual(len(d["parts"]), 4)            # box + capsule → 3 parts, teapot/junk dropped
        with self.assertRaises(ValueError):
            mm.normalize({"parts": [{"shape": "teapot"}]})

    def test_ai_failure_falls_back_to_builtin(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(mm, "ai_design", side_effect=RuntimeError("no key")):
            r = mm.make_model("a blue car", "blue", open_after=False, out_dir=Path(d))
        self.assertIn("built-in car", r["source"]); self.assertIn("no key", r["note"])

    def test_ai_design_is_used(self):
        fake = {"name": "Mug", "parts": [{"shape": "cylinder", "size": [1, 1, 1], "pos": [0, .5, 0]},
                                         {"shape": "torus", "size": [.6, .6, .6], "pos": [.6, .5, 0], "rot": [90, 0, 0]},
                                         {"shape": "cylinder", "size": [.9, .05, .9], "pos": [0, 1, 0], "color": "#5d4037"}]}
        with tempfile.TemporaryDirectory() as d, mock.patch.object(mm, "ai_design", return_value=fake):
            r = mm.make_model("coffee mug", open_after=False, out_dir=Path(d))
        self.assertEqual((r["name"], r["parts"], r["source"]), ("Mug", 3, "designed by AI"))

    def test_tool_wrapper(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ, {"JARVIS_MODELS_DIR": d}), \
             mock.patch.object(mm, "ai_design", side_effect=RuntimeError("offline")), mock.patch.object(mm, "open_file", return_value=True):
            text, design = mm.make_3d_model({"description": "house"})
        self.assertIn("ready", text); self.assertTrue(design["parts"])
        self.assertEqual(mm.make_3d_model({})[1], None)


from actions import email_inbox as ib

RAW_PERSONAL = (b"From: Aman Sharma <aman@example.com>\r\nTo: me@gmail.com\r\nSubject: =?utf-8?b?TWVldGluZyDwn5mC?=\r\n"
                b"Message-ID: <abc@example.com>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nCan we meet tomorrow?\r\n\r\n"
                b"On Mon, Bob wrote:\r\n> old stuff\r\n")
RAW_NEWS = (b"From: Shop <news@shop.com>\r\nSubject: Sale\r\nList-Unsubscribe: <mailto:u@shop.com>\r\nMessage-ID: <n1@shop.com>\r\n"
            b"Content-Type: text/html\r\n\r\n<p>Big <b>sale</b></p>")


class Inbox(unittest.TestCase):
    def test_parse(self):
        m = ib.parse_message(RAW_PERSONAL)
        self.assertEqual((m["from"], m["subject"]), ("aman@example.com", "Meeting 🙂"))
        self.assertEqual(m["body"], "Can we meet tomorrow?")      # quoted history removed
        self.assertFalse(m["is_bulk"])
        n = ib.parse_message(RAW_NEWS)
        self.assertTrue(n["is_bulk"]); self.assertIn("Big sale", n["body"])

    def test_policy(self):
        st = {"replied_ids": [], "by_sender": {}, "day": "", "count": 0}
        ok = ib.parse_message(RAW_PERSONAL)
        self.assertTrue(ib.should_auto_reply(ok, st, "me@gmail.com")[0])
        self.assertFalse(ib.should_auto_reply(ib.parse_message(RAW_NEWS), st, "me@gmail.com")[0])
        self.assertFalse(ib.should_auto_reply({**ok, "from": "no-reply@bank.com"}, st, "me")[0])
        self.assertFalse(ib.should_auto_reply({**ok, "from": "me@gmail.com"}, st, "me@gmail.com")[0])
        st2 = {**st, "by_sender": {"aman@example.com": time.time() - 3600}}
        self.assertFalse(ib.should_auto_reply(ok, st2, "me")[0])
        st3 = {**st, "day": time.strftime("%Y-%m-%d"), "count": 20}
        self.assertFalse(ib.should_auto_reply(ok, st3, "me")[0])
        with mock.patch.dict(os.environ, {"EMAIL_AUTOREPLY_ONLY": "@work.com"}):
            self.assertFalse(ib.should_auto_reply(ok, st, "me")[0])
            self.assertTrue(ib.should_auto_reply({**ok, "from": "boss@work.com"}, st, "me")[0])

    def test_run_once_replies_once(self):
        mails = [ib.parse_message(RAW_PERSONAL), ib.parse_message(RAW_NEWS)]
        sent = []
        with tempfile.TemporaryDirectory() as d, \
             mock.patch.object(ib, "STATE_FILE", Path(d) / "s.json"), mock.patch.object(ib, "LOG_DIR", Path(d)), \
             mock.patch.object(ib, "fetch_unread", return_value=mails), \
             mock.patch.object(ib, "draft_reply", return_value="Thanks!\n\n— JARVIS, AI assistant of Tony (automatic reply)"), \
             mock.patch.object(ib, "send_reply", side_effect=lambda m, b: sent.append(m["from"]) or "ok"):
            ar = ib.AutoReplier(notify=lambda t: None)
            self.assertEqual(len(ar.run_once()), 1)
            self.assertEqual(ar.run_once(), [])          # same mail again → not answered twice
        self.assertEqual(sent, ["aman@example.com"])

    def test_reply_headers(self):
        m = ib.parse_message(RAW_PERSONAL); captured = {}

        class FakeSMTP:
            def __init__(self, *a, **k): pass
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def login(self, *a): pass
            def send_message(self, msg): captured["msg"] = msg
        env = {"SMTP_USER": "me@gmail.com", "SMTP_PASS": "abcd efgh ijkl mnop"}
        with mock.patch.dict(os.environ, env), mock.patch("smtplib.SMTP_SSL", FakeSMTP):
            self.assertEqual(ib.send_reply(m, "Sure, 5pm works."), "ok")
        msg = captured["msg"]
        self.assertEqual(msg["To"], "aman@example.com"); self.assertEqual(msg["Subject"], "Re: Meeting 🙂")
        self.assertEqual(msg["In-Reply-To"], "<abc@example.com>"); self.assertEqual(msg["Auto-Submitted"], "no")


from core import work_watch as ww


class WorkWatch(unittest.TestCase):
    def test_parse_report(self):
        r = ww.parse_report('noise {"app":"VS Code","activity":"editing main.py","issues":"NameError on line 4","severity":"2"} trailing')
        self.assertEqual((r["app"], r["issues"], r["severity"]), ("VS Code", ["NameError on line 4"], 2))
        self.assertEqual(ww.parse_report("garbage")["severity"], 0)

    def test_check_dedupes_and_alerts_once(self):
        frames = iter([(b"png1", "A"), (b"png2", "A"), (b"png3", "B")])
        said, notes = [], []
        rep = '{"app":"Excel","activity":"budget","issues":["#REF! error in C4"],"suggestion":"check the deleted column","severity":2}'
        with tempfile.TemporaryDirectory() as d, mock.patch.object(ww, "JOURNAL", Path(d) / "j.jsonl"), \
             mock.patch.object(ww, "_active_title", return_value="Budget.xlsx - Excel"):
            w = ww.WorkWatcher(notify=notes.append, speak=said.append, analyse=lambda png: rep, grab=lambda: next(frames))
            self.assertIsNotNone(w.check_once())
            self.assertIsNone(w.check_once())             # unchanged screen → no AI call
            self.assertIsNotNone(w.check_once())          # changed, same issue → logged but not re-announced
            self.assertEqual(len(notes), 1); self.assertEqual(len(said), 1)
            self.assertIn("#REF!", notes[0])
            self.assertEqual(len((Path(d) / "j.jsonl").read_text().splitlines()), 2)
            self.assertEqual(len(ww.read_journal(1)), 2)

    def test_private_windows_skipped(self):
        with mock.patch.object(ww, "_active_title", return_value="HDFC NetBanking - Chrome"):
            w = ww.WorkWatcher(analyse=lambda p: self.fail("must not analyse"), grab=lambda: self.fail("must not capture"))
            self.assertIsNone(w.check_once(force=True))


from actions import send_message as sm


class WhatsApp(unittest.TestCase):
    def test_platform_words(self):
        for p, want in [("signal", "signal"), ("ig", "instagram"), ("WhatsApp", "whatsapp"), ("sms", "sms"), ("big app", "big app")]:
            self.assertEqual(sm._which_platform(p), want)

    def test_number_goes_direct_and_unicode_survives(self):
        opened = []
        with mock.patch.object(sm, "_open_uri", opened.append), mock.patch.object(sm.time, "sleep"), \
             mock.patch.dict(os.environ, {"WHATSAPP_COUNTRY_CODE": "91"}):
            r = sm.send_message({"receiver": "Mom", "message_text": "खाना खा लिया? ₹", "receiver_phone": "98765 43210"})
        self.assertIn("+919876543210", r)
        self.assertTrue(opened[0].startswith("whatsapp://send?phone=919876543210&text=%E0%A4%96"))

    def test_wrong_chat_is_not_sent(self):
        typed = []
        with mock.patch.object(sm, "_open_app", return_value=True), mock.patch.object(sm.time, "sleep"), \
             mock.patch.object(sm, "_type_text", typed.append), mock.patch.object(sm, "_open_chat_title", return_value="Office Group"), \
             mock.patch.object(sm.contacts, "resolve_recipient", return_value=""):
            r = sm.send_message({"receiver": "Aman", "message_text": "secret"})
        self.assertIn("NOT send", r); self.assertNotIn("secret", typed)


class ToolsDeclared(unittest.TestCase):
    def test_new_tools_declared_and_dispatched(self):
        ns = {}; exec(compile((ROOT / "core" / "tools.py").read_text(encoding="utf-8"), "tools", "exec"), ns)
        names = [t["name"] for t in ns["TOOL_DECLARATIONS"]]
        main = (ROOT / "main.py").read_text(encoding="utf-8")
        for n in ("make_3d_model", "email_inbox", "work_watch"):
            self.assertIn(n, names); self.assertIn(f'name == "{n}"', main)
        self.assertEqual(len(names), len(set(names)))


if __name__ == "__main__":
    unittest.main()
