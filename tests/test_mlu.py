import csv
import io
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from collect import check_cnperf_status, plan
from mlu.cnperf import EVENTS, IDENTITY, convert, normalize


CLUSTER = {"tp_cluster0__read_bytes(bytes)": "600", "tp_cluster1__read_bytes(bytes)": "0",
           "tp_cluster0__write_bytes(bytes)": "300", "tp_cluster1__write_bytes(bytes)": "0"}
CORE = {"tp_core0__alu_cycles(cycles)": "30", "tp_core1__alu_cycles(cycles)": "10",
        "tp_core0__lt_cycles(cycles)": "0", "tp_core1__lt_cycles(cycles)": "0"}
LLC = {"llc0__tagram_hit(counts)": "30", "llc1__tagram_hit(counts)": "1",
       "llc0__tagram_miss(counts)": "5", "llc1__tagram_miss(counts)": "4"}


def export(directory, device, mismatch=None):
    for name, data in (("tp_cluster", CLUSTER), ("tp_core", CORE), ("llc", LLC)):
        with (directory / f"card{device}_{name}.csv").open("w", newline="") as f:
            writer = csv.writer(f)
            writer.writerow([*IDENTITY, *data, ""])
            for duration in (2000, 3000):
                if name == "llc" and duration == 3000:
                    if mismatch == "missing":
                        break
                    if mismatch == "duration":
                        duration += 1
                writer.writerow(["add<float, 4>[BLOCK]", "4 * 1 * 1", 17, duration,
                                 "(0x3)", device, *data.values(), ""])


class MluTest(unittest.TestCase):
    def test_commands(self):
        work = ["python3", "my program.py", "--option"]
        out = Path("/tmp/run")
        simple = plan("mlu", out, work)
        self.assertEqual(simple, plan("cambricon", out, work))
        self.assertEqual(len(simple), 2)
        self.assertNotIn("--pmu", simple[0])
        self.assertEqual(simple[1][-1], "mlu.cnperf-rep")
        record, trace, pmu = plan("mlu", out, work, pmu=True)
        self.assertEqual(record[-3:], work)
        self.assertIn("--replay_mode=none", record)
        self.assertIn(",".join(EVENTS), record)
        self.assertIn("--detail", pmu)
        self.assertEqual(trace[-1], pmu[-1])

    def test_exit_status(self):
        with tempfile.TemporaryDirectory() as td:
            log = Path(td) / "stdout.log"
            log.write_text("[INFO][TID 14]trace exited with status: 23\n")
            with self.assertRaisesRegex(SystemExit, "23"):
                check_cnperf_status(log)

    def test_per_launch_conversion_and_cli(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            export(root, 0)
            export(root, 2)
            with (root / "mlu.csv").open("w", newline="") as f:
                convert(root, f)
            records = list(csv.DictReader((root / "mlu.csv").read_text().splitlines()))
            self.assertEqual([r["device"] for r in records], ["0", "0", "2", "2"])
            self.assertEqual([r["duration_ns"] for r in records], ["2000", "3000"] * 2)
            # The timechart belongs to the same capture. Do not double count it.
            (root / "cnperf.json").write_text('{"traceEvents":[]}')
            out = root / "report"
            subprocess.run(["node", "cli.js", str(root), "--platform", "mlu", "--out", str(out)],
                           capture_output=True, check=True)
            p = json.loads((out / "analysis.json").read_text())
            self.assertEqual((p["calls"], p["us"], len(p["list"])), (4, 10, 2))
            m = p["list"][0]["m"]
            self.assertEqual(m["mlu_cluster_gbs"], 0.36)
            self.assertEqual(m["mlu_cluster_balance_pct"], 50)
            self.assertAlmostEqual(m["mlu_alu_balance_pct"], 100 * 20 / 30)
            self.assertNotIn("mlu_lt_balance_pct", m)
            self.assertEqual(m["mlu_llc_hit_pct"], 77.5)
            self.assertNotIn("physical_gbs", m)
            self.assertNotIn("parallel_pct", m)
            self.assertIn("寒武纪 MLU", (out / "analysis.md").read_text())

    def test_mismatched_exports(self):
        with tempfile.TemporaryDirectory() as td:
            for reason in ("duration", "missing"):
                export(Path(td), 0, mismatch=reason)
                with self.assertRaisesRegex(ValueError, "第 3 行"):
                    convert(Path(td), io.StringIO())

    def test_partial_mask_and_missing_events(self):
        cluster = dict(CLUSTER, **{"Visible Cluster": "(0x1)", "Dim": "4 * 1 * 1",
                                  "Kernel Name": "f", "Device ID": "0", "Duration(ns)": "5"})
        result = normalize(cluster, CORE, {"llc0__tagram_hit(counts)": "5"})
        self.assertEqual(result["mlu_cluster_balance_pct"], 100)
        self.assertNotIn("mlu_llc_hits", result)
        self.assertNotIn("mlu_alu_balance_pct", result)
        cluster["tp_cluster1__read_bytes(bytes)"] = "N/A"
        result = normalize(cluster, CORE, LLC)
        self.assertNotIn("mlu_cluster_read_bytes", result)
        self.assertNotIn("mlu_cluster_balance_pct", result)
