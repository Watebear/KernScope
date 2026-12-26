import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from collect import plan
from kernscope import Recorder


class TestRecords(unittest.TestCase):
    def test_host_device_sync(self):
        events = []
        rec = Recorder("cambricon", 0, lambda: events.append("wait"))
        with rec.measure("enqueue", logical_read_bytes=1000, logical_write_bytes=0):
            events.append("work")
        self.assertEqual(events, ["wait", "work", "wait"])
        self.assertGreater(rec.rows[0]["duration_us"], 0)
        self.assertRaises(ValueError, Recorder, "ascend", 0)
        self.assertRaises(ValueError, rec.add, "bad", -1)

    def test_failed_block(self):
        rec = Recorder("cpu", "host")
        with self.assertRaises(RuntimeError):
            with rec.measure("broken"):
                raise RuntimeError("kernel failed")
        self.assertEqual(rec.rows, [])

    def test_roundtrip(self):
        rec = Recorder("cpu", "host")
        with rec.measure("reduce"):
            self.assertEqual(sum(range(1000)), 499500)
        rec.add("device_time", 17.5, flops=123)
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "input.json"
            rec.save(p)
            self.assertRaises(FileExistsError, rec.save, p)
            d = Path(td) / "out"
            subprocess.run(["node", "cli.js", str(p), "--out", str(d)], check=True, capture_output=True)
            data = json.loads((d / "analysis.json").read_text())
            self.assertEqual(data["calls"],2)
            self.assertEqual(len(data["list"]),2)
            self.assertTrue((d / "report.html").is_file())

    def test_dispatch(self):
        for mode, app in [("ascend","msprof"),("metax","mcTracer"),("cambricon","cnperf-cli"),
                          ("hygon","hipprof"),("hygon-pmc","hipprof"),
                          ("mthreads","mcu"),("nvidia","ncu")]:
            cmd = plan(mode,Path("out"),["./app","name with space"])[0]
            self.assertEqual(cmd[0],app)
            if mode != "ascend":
                self.assertEqual(cmd[-1],"name with space")

    def test_cpp_wrapper(self):
        with tempfile.TemporaryDirectory() as td:
            td=Path(td)
            source=td / "test.cpp"
            source.write_text(r"""
#include "kernscope.hpp"
int main(){
  kernscope::Log log("x.csv","cpu","host");
  int n=0;
  auto t=log.measure({"f<int, double>",0,100,200,10},[&]{n++;},[&]{n++;});
  return n==3 && t>=0 ? 0 : 1;
}""")
            subprocess.run(["c++","-std=c++17","-Iinclude",str(source),"-o",str(td/"measure")],check=True)
            subprocess.run([str(td/"measure")],cwd=td,check=True)
            self.assertIn('"f<int, double>"',(td/"x.csv").read_text())


if __name__=="__main__":
    unittest.main()
