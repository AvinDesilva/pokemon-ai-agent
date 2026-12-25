"""python3 -m unittest discover -s solver/tests  (no dependencies; numpy only for the fit test, skipped without it)"""
import json
import random
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "serve"), str(ROOT / "train")]

import handler  # noqa: E402
import device  # noqa: E402
import league as lg  # noqa: E402

MODEL = handler.load_model({})
WIDTH = len(MODEL["features"])


def event(body, method="POST"):
    return {"requestContext": {"http": {"method": method}}, "body": json.dumps(body)}


def req(lines):
    return {"schema": MODEL["schema"], "engineVersion": 13, "features": MODEL["features"], "lines": lines}


class HandlerTest(unittest.TestCase):
    def test_stub_scores_lines(self):
        r = handler.handler(event(req([{"key": "you", "x": [0.0] * WIDTH}, {"key": "e0", "x": [2.0] + [0.0] * (WIDTH - 1)}])))
        self.assertEqual(r["statusCode"], 200)
        body = json.loads(r["body"])
        self.assertEqual(body["model"], "stub-0")
        p = {v["key"]: v["pWin"] for v in body["values"]}
        self.assertEqual(p["you"], 0.5)
        self.assertGreater(p["e0"], 0.5)  # two Prize cards ahead

    def test_bad_requests(self):
        bad = [
            "not json",
            json.dumps({"schema": 99, "features": MODEL["features"], "lines": [{"key": "a", "x": [0] * WIDTH}]}),
            json.dumps(req([])),
            json.dumps(req([{"key": "a", "x": [0] * (WIDTH - 1)}])),
            json.dumps(req([{"key": "a", "x": [True] * WIDTH}])),
            json.dumps(req([{"key": "a" * 40, "x": [0] * WIDTH}])),
        ]
        for b in bad:
            r = handler.handler({"requestContext": {"http": {"method": "POST"}}, "body": b})
            self.assertEqual(r["statusCode"], 400, b[:60])
        self.assertEqual(handler.handler(event({}, "PUT"))["statusCode"], 405)
        self.assertEqual(handler.handler({"body": "x" * (handler.MAX_BODY + 1)})["statusCode"], 413)

    def test_get_describes_model(self):
        body = json.loads(handler.handler(event(None, "GET"))["body"])
        self.assertEqual(body["features"], MODEL["features"])

    def test_s3_model_follows_current(self):
        store = {"models/value/CURRENT": b"v7\n", "models/value/v7/model.json": json.dumps({**MODEL, "version": "v7"}).encode()}
        m = handler.load_model({"SOLVER_BUCKET": "b"}, read_s3=lambda _b, k: store[k])
        self.assertEqual(m["version"], "v7")

    def test_stub_until_a_model_is_uploaded(self):
        class NoKey(Exception):
            response = {"Error": {"Code": "AccessDenied"}}  # what S3 says for a missing key without ListBucket

        def read(_b, _k):
            raise NoKey()

        self.assertEqual(handler.load_model({"SOLVER_BUCKET": "b"}, read_s3=read)["version"], MODEL["version"])

        def broken(_b, _k):
            raise RuntimeError("network down")

        with self.assertRaises(RuntimeError):
            handler.load_model({"SOLVER_BUCKET": "b"}, read_s3=broken)

    def test_bad_base64_is_a_400(self):
        for body in ("%%%", "//8="):  # not base64; base64 of bytes that aren't UTF-8
            r = handler.handler({"requestContext": {"http": {"method": "POST"}}, "body": body, "isBase64Encoded": True})
            self.assertEqual(r["statusCode"], 400, body)

    def test_rejects_broken_model(self):
        broken = {**MODEL, "layers": [{"W": [[0.0]], "b": [0.0], "act": "sigmoid"}]}
        with self.assertRaises(ValueError):
            handler.check_model(broken)


class LeagueTest(unittest.TestCase):
    def make(self):
        L = lg.League(snapshot_every=10, rng=random.Random(1))
        L.add(lg.Player("main-a", lg.MAIN, "dragapult", "ckpt/a0"))
        L.add(lg.Player("main-b", lg.MAIN, "absol", "ckpt/b0"))
        L.add(lg.Player("mx", lg.MAIN_EXPLOITER, "dragapult", "ckpt/init"))
        L.add(lg.Player("lx", lg.LEAGUE_EXPLOITER, "absol", "ckpt/init"))
        L.snapshot("main-a", "ckpt/a0")
        L.snapshot("main-b", "ckpt/b0")
        return L

    def test_pfsp_prefers_opponents_we_lose_to(self):
        L = self.make()
        for _ in range(50):
            L.record("main-a", "main-b@0", 0)  # main-a loses to main-b's snapshot
            L.record("main-a", "main-a@0", 1)
        L.self_play_share = 0
        picks = [L.match("main-a").id for _ in range(400)]
        self.assertGreater(picks.count("main-b@0"), picks.count("main-a@0") * 5)

    def test_exploiters_pick_their_targets(self):
        L = self.make()
        for _ in range(20):
            self.assertIn(L.match("mx").kind, (lg.MAIN, lg.FROZEN))
            self.assertEqual(L.match("lx").kind, lg.FROZEN)
        with self.assertRaises(ValueError):
            L.match("main-a@0")

    def test_snapshot_and_reset(self):
        L = self.make()
        for _ in range(10):
            L.record("mx", "main-a", 1)
            L.record("mx", "main-b", 1)
        self.assertTrue(L.due_snapshot("main-a"))
        self.assertTrue(L.should_reset("mx"))
        L.reset("mx", "ckpt/init")
        self.assertEqual(L.players["mx"].games, 0)
        self.assertEqual(L.win_rate("mx", "main-a"), 0.5)


    def test_self_play_counts_once_and_snapshots_stay_due(self):
        L = self.make()
        L.players["main-a"].games = 9
        L.record("main-a", "main-a", 1)
        self.assertEqual(L.players["main-a"].games, 10)
        L.players["main-a"].games = 11  # stepped past the multiple between checks
        self.assertTrue(L.due_snapshot("main-a"))
        L.snapshot("main-a", "ckpt/a1")
        self.assertFalse(L.due_snapshot("main-a"))

    def test_snapshot_ids_never_repeat(self):
        L = self.make()
        L.players["mx"].games = 10
        first = L.snapshot("mx", "ckpt/mx1")
        L.reset("mx", "ckpt/init")
        L.players["mx"].games = 10
        second = L.snapshot("mx", "ckpt/mx2")
        self.assertNotEqual(first.id, second.id)
        self.assertEqual(L.players[first.id].checkpoint, "ckpt/mx1")


class DeviceTest(unittest.TestCase):
    def fake(self, cuda: bool, mps: bool):
        class T:
            class cuda:  # noqa: N801
                is_available = staticmethod(lambda: cuda)

            class backends:  # noqa: N801
                class mps:  # noqa: N801
                    is_available = staticmethod(lambda: mps)
        return T

    def test_prefers_cuda_then_mps_then_cpu(self):
        self.assertEqual(device.pick({}, self.fake(True, True)), "cuda")
        self.assertEqual(device.pick({}, self.fake(False, True)), "mps")
        self.assertEqual(device.pick({}, self.fake(False, False)), "cpu")
        self.assertEqual(device.pick({"SOLVER_DEVICE": "cpu"}, self.fake(False, True)), "cpu")


class FitTest(unittest.TestCase):
    def test_fit_writes_a_model_the_handler_serves(self):
        try:
            import numpy  # noqa: F401
        except ImportError:
            self.skipTest("numpy not installed")
        import fit_value

        rng = random.Random(0)
        with tempfile.TemporaryDirectory() as d:
            data, out = Path(d) / "v.jsonl", Path(d) / "m.json"
            with open(data, "w") as f:
                for g in range(120):
                    lead = rng.choice([-2, -1, 0, 1, 2])
                    won = int(rng.random() < 1 / (1 + 2.718 ** (-1.2 * lead)))
                    for _ in range(4):
                        x = [float(lead)] + [rng.gauss(0, 1) for _ in range(WIDTH - 1)]
                        f.write(json.dumps({"game": f"g{g}", "date": f"2026-11-{1 + g % 28:02d}", "schema": MODEL["schema"], "features": MODEL["features"], "x": x, "won": won}) + "\n")
            fit_value.main([str(data), "--out", str(out), "--steps", "800"])
            m = json.loads(out.read_text())
            handler.check_model(m)
            hi = handler.predict(m, [2.0] + [0.0] * (WIDTH - 1))
            lo = handler.predict(m, [-2.0] + [0.0] * (WIDTH - 1))
            self.assertGreater(hi, lo)

    def test_heldout_list_is_never_fitted(self):
        try:
            import numpy  # noqa: F401
        except ImportError:
            self.skipTest("numpy not installed")
        import fit_value

        rows = [{"game": f"g{g}", "date": "2026-11-01", "x": [0.0], "won": 0} for g in range(6) for _ in range(3)]
        train, test = fit_value.split_by_ids(rows, {"g1", "g4"})
        self.assertEqual({r["game"] for r in test}, {"g1", "g4"})
        self.assertEqual(len(test), 6)
        self.assertFalse({r["game"] for r in train} & {"g1", "g4"})
        # The dataset's "fullbench-<id>" and the split files' bare "<id>" are the same game.
        crawl = [{"game": "fullbench-abc", "x": [0.0], "won": 0}, {"game": "xyz", "x": [0.0], "won": 0}]
        self.assertEqual(fit_value.split_by_ids(crawl, {"abc"})[1], crawl[:1])
        # A list for one engine version refuses rows from another, or rows that don't say.
        fit_value.check_engine([{"engineVersion": 37}], 37)
        fit_value.check_engine([{"engineVersion": 36}], None)
        with self.assertRaises(SystemExit):
            fit_value.check_engine([{"engineVersion": 37}, {"engineVersion": 36}], 37)
        with self.assertRaises(SystemExit):
            fit_value.check_engine([{}], 37)

        with tempfile.TemporaryDirectory() as d:
            listed, bare = Path(d) / "h.json", Path(d) / "b.json"
            ids, turns = ["g1", "4", "fullbench-g5"], {"g1": 3}
            good = fit_value.list_hash(37, ids, turns)
            listed.write_text(json.dumps({"hash": good, "engineVersion": 37, "ids": ids, "turns": turns}))
            bare.write_text(json.dumps(["g2"]))
            self.assertEqual(fit_value.load_heldout(str(listed)),
                             {"ids": {"g1", "4", "g5"}, "hash": good, "engineVersion": 37, "simCommit": None})
            # The same text and hash as src/solver/heldout.ts (src/solver/__tests__/heldout.test.ts checks this value).
            self.assertEqual(fit_value.list_hash(37, ["b", "a", "c"], {"c": 2, "a": 5}),
                             "92128d036ffcc2c5d04c004edf504413d090794a4dcff8121a152ad9b764e145")
            # A hash that doesn't match, or that can't be checked, stops the fit.
            for bad in ({"hash": "abc", "engineVersion": 37, "ids": ids, "turns": turns},
                        {"hash": good, "engineVersion": 38, "ids": ids, "turns": turns},
                        {"hash": good, "engineVersion": 37, "ids": ids, "turns": {"g1": 4}},
                        {"hash": good, "ids": ids, "turns": turns},
                        {"hash": good, "engineVersion": 37, "ids": ids}):
                listed.write_text(json.dumps(bad))
                with self.assertRaises(SystemExit):
                    fit_value.load_heldout(str(listed))
            self.assertEqual(fit_value.load_heldout(str(bare))["hash"], None)
            empty = Path(d) / "e.json"
            empty.write_text(json.dumps({"ids": []}))
            with self.assertRaises(SystemExit):
                fit_value.load_heldout(str(empty))

    def test_heldout_flag_scores_the_listed_games(self):
        try:
            import numpy  # noqa: F401
        except ImportError:
            self.skipTest("numpy not installed")
        import fit_value

        rng = random.Random(1)
        with tempfile.TemporaryDirectory() as d:
            data, out, hl = Path(d) / "v.jsonl", Path(d) / "m.json", Path(d) / "heldout.json"
            with open(data, "w") as f:
                for g in range(80):
                    lead = rng.choice([-2, -1, 0, 1, 2])
                    won = int(rng.random() < 1 / (1 + 2.718 ** (-1.2 * lead)))
                    x = [float(lead)] + [rng.gauss(0, 1) for _ in range(WIDTH - 1)]
                    f.write(json.dumps({"game": f"fullbench-g{g}", "date": "2026-11-01", "turn": 1, "engineVersion": 37, "schema": MODEL["schema"], "features": MODEL["features"], "x": x, "won": won}) + "\n")
            # One date only: the date split would refuse, so the list alone decides the held-out games.
            # 20 games from the dataset plus 2 it doesn't have, spelled without the prefix as the split files do.
            listed = [f"g{g}" for g in range(0, 80, 4)] + ["gone1", "gone2"]
            turns = {f"g{g}": 1 for g in range(0, 80, 8)}
            h1 = fit_value.list_hash(37, listed, turns)
            hl.write_text(json.dumps({"hash": h1, "engineVersion": 37, "simCommit": "c0ffee", "ids": listed, "turns": turns}))
            fit_value.main([str(data), "--out", str(out), "--steps", "400", "--heldout", str(hl), "--force"])
            m = json.loads(out.read_text())
            self.assertIn(f"held-out list {h1}", m["note"])
            self.assertEqual(m["heldout"], {"hash": h1, "engineVersion": 37, "simCommit": "c0ffee", "listed": 22, "found": 20})
            handler.check_model(m)
            # A dataset without some of the clean turns the list counts (built without --conceded) can't carry its hash.
            for more in ({"gone1": 1}, {"g0": 2}):
                counts = {**turns, **more}
                hl.write_text(json.dumps({"hash": fit_value.list_hash(37, listed, counts), "engineVersion": 37, "ids": listed, "turns": counts}))
                with self.assertRaisesRegex(SystemExit, "--conceded"):
                    fit_value.main([str(data), "--out", str(out), "--steps", "50", "--heldout", str(hl), "--force"])
            # A list with no scored games has no turns to check, and can still hold games out.
            hl.write_text(json.dumps({"hash": fit_value.list_hash(37, listed, {}), "engineVersion": 37, "ids": listed, "turns": {}}))
            fit_value.main([str(data), "--out", str(out), "--steps", "50", "--heldout", str(hl), "--force"])
            # A bare list records a null hash.
            hl.write_text(json.dumps([f"g{g}" for g in range(0, 80, 4)]))
            fit_value.main([str(data), "--out", str(out), "--steps", "50", "--heldout", str(hl), "--force"])
            self.assertIsNone(json.loads(out.read_text())["heldout"]["hash"])
            # A list for another engine version stops the fit.
            hl.write_text(json.dumps({"hash": fit_value.list_hash(38, ["g0"], {"g0": 1}), "engineVersion": 38, "ids": ["g0"], "turns": {"g0": 1}}))
            with self.assertRaisesRegex(SystemExit, "engine 38"):
                fit_value.main([str(data), "--out", str(out), "--heldout", str(hl), "--force"])
            hl.write_text(json.dumps(["nope"]))
            with self.assertRaises(SystemExit):
                fit_value.main([str(data), "--out", str(out), "--heldout", str(hl)])

    def test_scored_rows_are_each_games_clean_turns(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("numpy not installed")
        import fit_value

        def row(game, turn, won=1):
            return {"game": game, "turn": turn, "x": [0.0], "won": won}

        # Out of order, and turn 2 of g1 was left out of the dataset: the count is of rows, not turn numbers.
        rows = [row("fullbench-g1", 4), row("fullbench-g1", 1), row("fullbench-g1", 3), row("g2", 1, 0), row("g3", 1)]
        got = fit_value.scored_rows(rows, {"g1": 2, "g2": 1})
        self.assertEqual({g: [r["turn"] for r in rs] for g, rs in got.items()}, {"g1": [1, 3], "g2": [1]})
        self.assertEqual({g: len(rs) for g, rs in fit_value.scored_rows(rows).items()}, {"g1": 3, "g2": 1, "g3": 1})
        for bad, turns in [(rows, {"g1": 4}), (rows, {"gone": 1}),            # fewer turns than the list counted
                           (rows + [row("g1", 3)], None),                     # one game in the dataset twice
                           ([{"game": "g1", "x": [0.0], "won": 1}], None)]:   # built before rows had a turn
            with self.assertRaises(SystemExit):
                fit_value.scored_rows(bad, turns)

        scores = fit_value.game_scores(got, lambda X: np.full(len(X), 0.8))
        self.assertEqual(scores["g1"], {"won": 1, "turns": [1, 3], "logLoss": [0.223144, 0.223144], "mean": 0.223144})
        self.assertEqual(scores["g2"]["mean"], 1.609438)

    def test_scores_file_counts_each_game_once(self):
        try:
            import numpy  # noqa: F401
        except ImportError:
            self.skipTest("numpy not installed")
        import fit_value

        rng = random.Random(2)
        with tempfile.TemporaryDirectory() as d:
            data, out, hl, sc = (Path(d) / n for n in ("v.jsonl", "m.json", "heldout.json", "scores.json"))
            with open(data, "w") as f:
                for g in range(40):
                    for t in range(1, 2 + g % 5):
                        x = [rng.gauss(0, 1) for _ in range(WIDTH)]
                        f.write(json.dumps({"game": f"fullbench-g{g}", "date": "2026-11-01", "turn": t, "engineVersion": 37, "schema": MODEL["schema"], "features": MODEL["features"], "x": x, "won": g % 2}) + "\n")
            args = [str(data), "--out", str(out), "--steps", "50", "--force", "--scores", str(sc)]
            # No hash: these lists test --scores, not the hash check (FitTest.test_heldout_list_is_never_fitted does).
            listed = {"engineVersion": 37, "ids": ["g3", "g4", "g9"]}
            hl.write_text(json.dumps({**listed, "turns": {"g3": 1, "fullbench-g4": 3}}))
            fit_value.main([*args, "--heldout", str(hl)])
            s = json.loads(sc.read_text())
            self.assertEqual({g: v["turns"] for g, v in s["games"].items()}, {"g3": [1], "g4": [1, 2, 3]})
            self.assertTrue(s["cleanTurns"])
            self.assertEqual(s["n"], 2)  # g9 is listed and found, but has no clean turns
            self.assertEqual(s["heldout"], json.loads(out.read_text())["heldout"])
            self.assertAlmostEqual(s["logLoss"], (s["games"]["g3"]["mean"] + s["games"]["g4"]["mean"]) / 2, places=5)
            # A list with no clean turn counts scores every turn, and says so.
            hl.write_text(json.dumps(listed))
            fit_value.main([*args, "--heldout", str(hl)])
            s = json.loads(sc.read_text())
            self.assertFalse(s["cleanTurns"])
            self.assertEqual(s["games"]["g9"]["turns"], [1, 2, 3, 4, 5])
            # Counts that aren't whole numbers from 1 up, and scores with no list, are refused.
            # So are a game that isn't listed, and one game under both spellings.
            for turns in ({"g3": 0}, {"g3": True}, ["g3"], {}, {"g3": 1, "g5": 1}, {"g3": 1, "fullbench-g3": 2}):
                hl.write_text(json.dumps({**listed, "turns": turns}))
                with self.assertRaises(SystemExit):
                    fit_value.main([*args, "--heldout", str(hl)])
                self.assertFalse(sc.exists())  # the last good run's scores don't survive a refused one
            with self.assertRaises(SystemExit):
                fit_value.main(args)


if __name__ == "__main__":
    unittest.main()
