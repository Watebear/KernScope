import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest

import verify


class TestValidation(unittest.TestCase):
    def test_rebuild_reports(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            with contextlib.redirect_stdout(io.StringIO()):
                cases, results = verify.verify(out)
            self.assertEqual(sum(c["evidence"] == "实机记录" for c in cases), 8)
            self.assertEqual(sum(c["evidence"] == "格式样例" for c in cases), 6)
            report = verify.render(cases, results)
            for c in cases:
                self.assertIn(f']({c["report"]})', report)
                md = (out / c["report"]).read_text()
                for section in ("内存访问优化", "并行效率评估", "性能瓶颈和热点识别"):
                    self.assertIn("## " + section, md)
            checked_in = (verify.ROOT / "docs/validation.md").read_text()
            self.assertEqual(checked_in, verify.render(cases, results, source_links=True))

    def test_mismatch_in_same_kernel_repeated_launches(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            _, profile = verify.run_case(out, "torch", "torch", "cambricon", "mlu/profiles/torch.csv")
            data = json.loads((out / "torch/records.json").read_text())
            # Preserve the aggregate but change one matching pair by a nanosecond.
            self.assertEqual(data[1]["kernel"], data[3]["kernel"])
            data[1]["duration_us"] += 0.001
            data[3]["duration_us"] -= 0.001
            with self.assertRaisesRegex(ValueError, "第 2 次调用"):
                verify.verify_cnperf("torch", profile, data)
