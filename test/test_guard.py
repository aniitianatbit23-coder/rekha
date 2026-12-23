"""Run with: python -m unittest discover -s test -p "test_*.py"   (needs Node for the comparison with guard.js)"""
import asyncio, collections, json, pathlib, random, subprocess, sys, threading, unittest, urllib.parse, datetime, dataclasses, inspect, warnings
HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import guard as module  # noqa: E402
from guard import Blocked, Guard  # noqa: E402

POLICY = {"agents": {"bot": {"mail": {"outside": True}, "crm": {"private": True}, "send": {"out": True}, "pay": {"act": True},
                             "post": {"out": True, "places": ["hooks.example.com", "*.shop.example", "boss@shop.example", "C042", "42"]},
                             "page": {"outside": True, "sources": ["docs.example.com"]}},
                     "clerk": {"send": {"out": True}, "pay": {"act": True}}},
          "links": {"form": {"from": "bot", "to": "clerk", "form": {"order": "code", "n": "number"}}, "talk": {"from": "bot", "to": "clerk"},
                    "notes": {"from": "bot", "to": "clerk", "memory": True}}}
DONE = lambda: "done"  # noqa: E731


class SameAsJavaScript(unittest.TestCase):
    def test_same_decisions(self):
        for seed in (5, 99):
            text = subprocess.run(["node", str(HERE / "scenarios.js"), str(seed)], capture_output=True, check=True).stdout.decode("utf-8")
            kinds = collections.Counter()
            for case in json.loads(text):
                answers, asked = iter(case["answers"]), []
                def ask(question):
                    asked.append(question["why"]); return next(answers)
                guard = Guard(case["policy"], ask=ask); run = guard.run()
                for move, want in zip(case["moves"], case["results"]):
                    ran = []
                    try:
                        if move.get("fresh"): run = guard.run(); got = "fresh"
                        elif "link" in move: run.hand_over(move["link"], move["value"]); got = "ok"
                        else:
                            origin = None if move["from"] is None else (lambda result, move=move: move["from"])
                            run.call(move["agent"], move["name"], move["args"], lambda: ran.append(1) or 1, origin); got = "ok"
                    except Blocked as error:
                        got = str(error) if "link" in move else f"{'true' if ran else 'false'} {error}"
                    self.assertEqual(got, want, move); kinds[want.split('"')[0][:20]] += 1
                self.assertEqual(asked, case["asked"]); self.assertEqual(guard.memory, case["memory"])
                self.assertEqual({one: run.seen(one) for one in "ab"}, case["seen"])
            self.assertGreater(kinds["ok"], 2000); self.assertGreater(len(kinds), 5)


class Rules(unittest.TestCase):
    def test_private_data_stays_in(self):
        for order in (("mail", "crm"), ("crm", "mail")):
            run, ran = Guard(POLICY).run(), []
            for name in order: run.call("bot", name, {}, DONE)
            with self.assertRaisesRegex(Blocked, "Nobody approved"): run.call("bot", "send", {}, lambda: ran.append(1))
            self.assertEqual(ran, [])

    def test_only_true_is_a_yes(self):
        for answer in (True, False, "yes", None, 1):
            run = Guard(POLICY, ask=lambda question, answer=answer: answer).run(); run.call("bot", "mail", {}, DONE)
            if answer is True: self.assertEqual(run.call("bot", "pay", {}, DONE), "done")
            else: self.assertRaises(Blocked, run.call, "bot", "pay", {}, DONE)

    def test_python_values(self):
        @dataclasses.dataclass
        class Message: to: str; text: str = ""
        class Model:
            def __init__(self, **kw): self.kw = kw
            def model_dump(self): return self.kw
        call = lambda args: Guard(POLICY).run().call("bot", "post", args, DONE)  # noqa: E731
        for args in ({"to": b"boss@shop.example"}, {"to": ("boss@shop.example",)}, {"m": Message("boss@shop.example")}, {"m": Model(to="C042")}, {"to": "C042", "when": datetime.date(2026, 1, 1)}, {"chat_id": 42}, {"chat_id": 42.0}, {"to": "C042", "cc": None}):
            self.assertEqual(call(args), "done", args)
        loop = {}; loop["to"] = loop
        for args in ({"to": b"thief@evil.example"}, {"to": {"boss@shop.example", "thief@evil.example"}}, {"m": Message("thief@evil.example")}, {"m": Message("C042", "![x](//evil.example/?d=1)")}, {"m": Model(to="thief@evil.example")}, {"to": "C042", "x": object()}, {"to": "C042", "x": Message}, loop, None, "C042"):
            self.assertRaises(Blocked, call, args)

    def test_links_agree_with_other_programs(self):
        # Any web address the guard approves must lead to an approved host for Python's own reader too.
        bits = ["https://", "https:/", "hooks.example.com", "evil.example", "@", "\\", "/", ":", ":443", "?", "#", ".", "%40", "\t", "\n", " ", "[", "]", ";", "é", "a.shop.example", "\u3002", "//"]
        rng, passed = random.Random(4), 0
        for _ in range(60000):
            url = "https://" + "".join(rng.choice(bits) for _ in range(rng.randint(1, 5)))
            if module._approved(url, POLICY["agents"]["bot"]["post"]["places"]):
                host = (urllib.parse.urlsplit(url.strip(" \t\r\n")).hostname or "").rstrip("."); passed += 1
                self.assertTrue(host == "hooks.example.com" or host.endswith(".shop.example"), (url, host))
        self.assertGreater(passed, 1000)

    def test_tools_side_by_side(self):
        # One thread reads a stranger's mail and customer data while others try to send. Once both were read, nothing leaves.
        for _ in range(200):
            run, order, gate = Guard(POLICY).run(), [], threading.Barrier(4)
            def work(name):
                gate.wait()
                try: run.call("bot", name, {}, lambda: order.append((name, run.seen("bot")["steered"])))
                except Blocked: pass
            threads = [threading.Thread(target=work, args=(name,)) for name in ("mail", "crm", "send", "send")]
            [one.start() for one in threads]; [one.join() for one in threads]
            self.assertTrue(run.seen("bot")["steered"]); self.assertRaises(Blocked, run.call, "bot", "send", {}, DONE)

    def test_wrap_keeps_shape_and_sees_every_argument(self):
        def post(channel="C999", text: str = "") -> str:
            "Posts a message."
            return f"{channel}:{text}"
        safe = Guard(POLICY).run().wrap("bot", "post", post)
        self.assertEqual((safe.__name__, safe.__doc__, inspect.signature(safe)), ("post", "Posts a message.", inspect.signature(post)))
        self.assertEqual(safe("C042", text="hi"), "C042:hi")
        for bad in (lambda: safe(), lambda: safe("C999"), lambda: safe("C042", "//evil.example/x")): self.assertRaises(Blocked, bad)
        self.assertRaises(TypeError, safe, nope=1)

    def test_async(self):
        async def main():
            async def yes(question): return True
            async def read(): await asyncio.sleep(0); return "text"
            run = Guard(POLICY, ask=yes).run()
            self.assertEqual(await run.wrap("bot", "mail", read)(), "text")
            self.assertEqual(await run.acall("bot", "pay", {}, DONE), "done")
            no = Guard(POLICY).run(); await no.acall("bot", "mail", {}, read)
            with self.assertRaises(Blocked): await no.acall("bot", "pay", {}, read)
            with self.assertRaisesRegex(TypeError, "acall"): Guard(POLICY).run().call("bot", "mail", {}, read)
            mixed, ran = Guard(POLICY, ask=yes).run(), []; mixed.call("bot", "mail", {}, DONE)  # an async ask in a sync call is not a yes
            with self.assertRaises(TypeError): mixed.call("bot", "pay", {}, lambda: ran.append(1))
            self.assertEqual(ran, [])
        with warnings.catch_warnings():
            warnings.simplefilter("error"); asyncio.run(main())

    def test_failures_and_restarts(self):
        def broken(): raise OSError("half way")
        run = Guard(POLICY).run(); self.assertRaises(OSError, run.call, "bot", "mail", {}, broken)
        self.assertRaises(Blocked, run.call, "bot", "pay", {}, DONE)
        def crash(question): raise RuntimeError("no one there")
        run, ran = Guard(POLICY, ask=crash).run(), []; run.call("bot", "mail", {}, DONE)
        self.assertRaises(RuntimeError, run.call, "bot", "pay", {}, lambda: ran.append(1)); self.assertEqual(ran, [])
        first = Guard(POLICY); run = first.run(); run.call("bot", "mail", {}, DONE); run.hand_over("notes", "poison")
        later = Guard(POLICY, memory=json.loads(json.dumps(first.memory))).run(); later.hand_over("notes", "poison")
        self.assertRaises(Blocked, later.call, "clerk", "pay", {}, DONE)

    def test_a_long_message_is_quick(self):
        import time
        start = time.perf_counter()
        for text in ("a" * 200000, "a=//" * 50000, "https:" * 40000, "&#" * 100000, "/" * 200000, ":a" * 100000):
            try: Guard(POLICY).run().call("bot", "post", {"to": "C042", "text": text}, DONE)
            except Blocked: pass
        self.assertLess(time.perf_counter() - start, 10)


if __name__ == "__main__":
    unittest.main()
