#!/usr/bin/env python3
"""Rebuild the offline evidence for KernScope's HPC kernel analysis."""
import argparse
import csv
import io
import json
import math
import subprocess
import tempfile
from pathlib import Path

from mlu.cnperf import convert
from s5000.normalize import normalize

ROOT = Path(__file__).resolve().parent


def check(condition, message):
    if not condition:
        raise ValueError(message)


def by_kernel(profile):
    return {g["name"]: (g["calls"], round(g["us"] * 1000)) for g in profile["list"]}


def verify_cnperf(name, profile, records):
    """Compare against CNPerf totals in ns, independently of the JS CSV reader."""
    raw = ROOT / "mlu/raw" / name
    with (raw / "KernelStatistics.csv").open(encoding="utf-8") as f:
        stats = {r["Name"]: (int(r["Occurrence"]), int(r["Total"])) for r in csv.DictReader(f)}
    check(stats.pop("[total]") == (profile["calls"], round(profile["us"] * 1000)),
          f"{name} 的调用总数或总耗时与 CNPerf 不一致")
    check(stats == by_kernel(profile), f"{name} 的分内核汇总与 CNPerf 不一致")
    if name.startswith("tasks-"):
        return
    check((raw / "timechart.json").is_file(), f"{name} 缺少 PMU 配套时间线")
    stream = io.StringIO()
    convert(raw, stream)
    check(stream.getvalue() == (ROOT / "mlu/profiles" / (name + ".csv")).read_text(),
          f"{name} 的 PMU 明细与仓库样本不一致")
    events = json.loads((raw / "timechart.json").read_text())["traceEvents"]
    check(len(records) == len(events), f"{name} 的 PMU 与时间线行数不一致")
    for i, (row, event) in enumerate(zip(records, events), 1):
        dims = tuple(row["mlu_dim_" + axis] for axis in "xyz")
        args = event["args"]
        check(row["kernel"] == event["name"] and event["pid"] == f'MLU{row["device"]} task[Async]'
              and round(row["duration_us"] * 1000) == round(event["dur"] * 1000)
              and dims == tuple(args["dim" + axis] for axis in "xyz")
              and row["mlu_visible_clusters"] == int(args["visible_cluster"].split("/")[0]),
              f"{name} 第 {i} 次调用与时间线不一致")


def run_case(out, case, title, vendor, source, *, other=None, counters=None, fixture=False):
    dest = out / case
    args = ["node", "cli.js", source, "--out", str(dest)]
    if other:
        args.extend(["--vs", other])
    if counters:
        args.extend(["--counters", counters])
    process = subprocess.run(args, cwd=ROOT, stdout=subprocess.DEVNULL,
                             stderr=subprocess.PIPE, text=True)
    check(process.returncode == 0, f"{case} 分析失败，{process.stderr.strip()}")
    result = json.loads((dest / "analysis.json").read_text())
    records = json.loads((dest / "records.json").read_text())
    check(all(g["vendor"] == vendor for g in result["list"]), f"{case} 平台识别错误")
    check(result["info"]["skipped"] == result["info"]["invalid"] == 0,
          f"{case} 存在无效行或指标")
    check(sum(r["calls"] for r in records) == result["calls"], f"{case} 调用次数有误")
    check(math.isclose(sum(g["share"] for g in result["list"]), 100), f"{case} 耗时占比有误")
    check(len({g["name"] for g in result["list"]}) == len(result["list"]),
          f"{case} 参考样本中出现同名分组")
    ranked = [g["us"] for g in result["list"]]
    check(ranked == sorted(ranked, reverse=True), f"{case} 热点排序错误")
    count = result["hotCount"]
    check(0 < count <= len(ranked) and
          sum(ranked[:count - 1]) < 0.8 * result["us"] <= sum(ranked[:count]) and
          all(g["hot"] == (i < count) for i, g in enumerate(result["list"])),
          f"{case} 热点范围有误")
    if vendor == "cambricon":
        verify_cnperf(Path(source).stem, result, records)
    item = dict(id=case, title=title, evidence="格式样例" if fixture else "实机记录",
                source=source, other=other, counters=counters, calls=result["calls"],
                groups=len(result["list"]), total_us=result["us"], report=case + "/analysis.md")
    return item, result


def pair_metrics(profile, name):
    return next(r["metrics"] for r in profile["comparison"] if r["kernel"] == name)


def verify(out):
    with tempfile.TemporaryDirectory() as folder:
        summary = normalize(ROOT / "s5000/raw", Path(folder))
        check((summary["activity_records"], summary["independent_samples"]) == (591, 441),
              "S5000 采样规模变化，请核对原始记录")
        for key in summary["profiles"]:
            file = key + ".csv"
            check((Path(folder) / file).read_text() == (ROOT / "s5000/profiles" / file).read_text(),
                  f"重建的 {file} 与归档不一致")

    cases = []
    results = {}

    def run(case, *args, **kw):
        item, result = run_case(out, case, *args, **kw)
        cases.append(item)
        results[case] = result
        return result

    for mode, title in [("mupti", "S5000 · MUPTI 设备计时"), ("event", "S5000 · MUSA Event 独立复测")]:
        base = "s5000/profiles/" + mode
        p = run(mode, title, "mthreads", base + "-base.csv", other=base + "-tuned.csv")
        check(len(p["comparison"]) == 5, f"{mode} 内核匹配不完整")
        ref = summary["profiles"]
        for row in p["comparison"]:
            name = row["kernel"]
            for side, suffix in [("base", "base"), ("other", "tuned")]:
                expected = ref[mode + "-" + suffix][name]
                check(row[side + "_calls"] == expected["calls"] == 63
                      and math.isclose(row[side + "_us"], expected["mean_us"])
                      and math.isclose(row[side + "_p95_us"], expected["p95_us"])
                      and math.isclose(row["metrics"]["effective_gbs"][side], expected["effective_gbs"]),
                      f"{mode} {name} 的次数、均值、P95 或有效带宽不一致")
            changed = name in {"grid_axpy", "matrix_transpose"}
            check(math.isclose(row["speedup"], row["base_us"] / row["other_us"]),
                  f"{mode} {name} 的加速比有误")
            check(row["speedup"] > 1 if changed else row["speedup"] == 1,
                  f"{mode} {name} 的复测趋势发生变化")

    for n in (1, 4, 32):
        run(f"tasks-{n}", f"MLU590 · {n} 任务计时", "cambricon", f"mlu/profiles/tasks-{n}.json",
            other="mlu/profiles/tasks-32.json" if n != 32 else None)
    for n in (4, 32):
        run(f"pmu-{n}", f"MLU590 · {n} 任务 PMU", "cambricon", f"mlu/profiles/pmu-{n}.csv",
            other="mlu/profiles/pmu-32.csv" if n == 4 else None)
    torch = run("torch", "MLU590 · 填充、向量加与矩阵乘", "cambricon", "mlu/profiles/torch.csv")
    for n in (1, 4, 32):
        for mode in (["tasks"] if n == 1 else ["tasks", "pmu"]):
            sample = results[f"{mode}-{n}"]
            check(sample["calls"] == 10 and sample["list"][0]["m"]["mlu_tasks"] == n,
                  f"MLU590 {mode}-{n} 调用数或启动规模异常")
    check(torch["calls"] == 7 and [g["calls"] for g in torch["list"]] == [3, 3, 1],
          "MLU590 多算子样本不完整")

    samples = [
        ("ascend", "昇腾 · AI Core 任务过滤", "ascend", "op_summary_demo.csv", None,
         1, 18.5, {"mte2_pct": 74, "memory_bound": 3.08}),
        ("metax", "沐曦 · 设备事件与计数器合并", "metax", "mcTracer_demo.json", "mcProfiler_metrics.csv",
         1, 24, {"l2_pct": 42, "issue_pct": 18}),
        ("hygon", "海光 · hipprof 统计与 PMC", "hygon", "hipprof_stats.csv", "hipprof_pmc.csv",
         4, 40, {"wave_size": 64, "bank_conflicts": 12}),
        ("mcu", "摩尔线程 · MCU 长表", "mthreads", "mcu_details.csv", None,
         2, 80, {"compute_pct": 83, "l1_pct": 57.25}),
        ("ncu", "NVIDIA · Nsight Compute", "nvidia", "ncu_raw.csv", None,
         1, 20, {"occupancy_pct": 52, "physical_gbs": 6}),
        ("nsys", "NVIDIA · Nsight Systems", "nvidia", "nsys_summary.csv", None, 5, 100, {})
    ]
    for key, title, vendor, file, aux, calls, us, metrics in samples:
        result = run(key, title, vendor, "tests/fixtures/" + file, fixture=True,
                     counters="tests/fixtures/" + aux if aux else None)
        head = result["list"][0]
        check(result["calls"] == calls and result["us"] == us and
              all(head["m"].get(k) == v for k, v in metrics.items()), f"{key} 的样例期望值不匹配")
        if key == "nsys":
            check("p95" not in head and not head["m"], "汇总样例产生了无依据的逐次指标")

    primary = results["mupti"]
    axpy, transpose = primary["list"][:2]
    check(axpy["name"] == "grid_axpy" and axpy["findings"][0]["kind"] == "parallel"
          and transpose["name"] == "matrix_transpose" and transpose["findings"][0]["kind"] == "memory",
          "S5000 前两项热点或诊断类别有误")
    gemm = torch["list"][0]
    check("MLUMatMulGemm" in gemm["name"] and torch["hotCount"] == 1 and gemm["calls"] == 3,
          "MLU590 矩阵乘热点识别有误")
    for n in (1, 4):
        pair = results[f"tasks-{n}"]["comparison"][0]
        speedup = results[f"tasks-{n}"]["list"][0]["avg"] / results["tasks-32"]["list"][0]["avg"]
        check(math.isclose(pair["speedup"], speedup) and
              math.isclose(pair["task_scaling_pct"], 100 * speedup * n / 32),
              "MLU590 扩展效率计算错误")
    pmu = results["pmu-4"]["comparison"][0]["metrics"]
    check(pmu["mlu_cluster_balance_pct"] == {"base": 12.5, "other": 100}
          and pmu["mlu_alu_balance_pct"]["other"] > 99 and "physical_gbs" not in pmu,
          "MLU590 计数器或带宽层级有误")
    check("physical_gbs" not in primary["list"][1]["m"] and
          pair_metrics(primary, "matrix_transpose")["stride_bytes"] == {"base": 16384, "other": 4}
          and pair_metrics(primary, "grid_axpy")["grid_blocks"] == {"base": 56, "other": 672},
          "S5000 访存步长、网格或带宽口径异常")
    return cases, results


def render(cases, results, *, source_links=False):
    """The checked-in copy links to inputs. Local reports link to each analysis."""
    def pair(case, name):
        return next(r for r in results[case]["comparison"] if r["kernel"] == name)

    def elapsed(row):
        return f'{row["base_us"]:,.3f} → {row["other_us"]:,.3f} µs'

    def change(row, key, places=2):
        metric = row["metrics"][key]
        percent = "%" if key.endswith("_pct") else ""
        return f'{metric["base"]:,.{places}f}{percent} → {metric["other"]:,.{places}f}'

    axpy = pair("mupti", "grid_axpy")
    transpose = pair("mupti", "matrix_transpose")
    scale = results["tasks-4"]["comparison"][0]
    serial = results["tasks-1"]["comparison"][0]
    pmu = results["pmu-4"]["comparison"][0]
    gemm = results["torch"]["list"][0]
    a, b = results["mupti"]["list"][:2]
    hardware = sum(case["evidence"] == "实机记录" for case in cases)
    body = f"""# KernScope · 高性能计算内核分析验收报告

**复核结果**　{len(cases)} 项离线用例通过，含 {hardware} 项实机记录复核和 {len(cases)-hardware} 项格式验证。三项功能均有实机证据。五家国产平台中，摩尔线程 S5000、寒武纪 MLU590-M9D 已上机验证。昇腾、沐曦、海光待上机验证。NVIDIA 保留为格式对照。

## 一、任务要求与完成情况

|工具名称|适配范围|功能要求|
|---|---|---|
|针对高性能计算工作负载的内核级性能分析工具|针对高性能计算工作负载的内核级性能分析工具（昇腾、沐曦、寒武纪、海光、摩尔线程等）|提供内存访问优化、并行效率评估等，识别高性能计算任务中的性能瓶颈和热点|

|验收项|核验方法|实测结果|用例|
|---|---|---|---|
|内存访问优化|定位矩阵转置的跨行写入，改用 32 × 32 分块，校验输出并独立复测|有效带宽 {change(transpose,"effective_gbs")} GB/s，内核加速 **{transpose["speedup"]:.2f}×**|mupti、event|
|并行效率评估|固定向量长度，比较 1、4、32 个任务，另采集各 Core 和 Cluster 的分布|4 → 32 个任务加速 **{scale["speedup"]:.2f}×**，扩展效率 **{scale["task_scaling_pct"]:.2f}%**|tasks-1/4/32、pmu-4/32|
|性能瓶颈和热点识别|核对设备端累计耗时、排序、P95 和诊断类别，复核同一负载的不同实现|S5000 前两项占 **{a["share"]+b["share"]:.2f}%**，分别命中网格并行度和大步长访存。MLU 矩阵乘占 **{gemm["share"]:.2f}%**|mupti、torch|

## 二、内存访问优化

S5000 上采用 4096 × 4096 的 FP32 矩阵。基线转置相邻线程写入不同的行。分块实现通过 32 × 33 的共享存储交换读写方向，使相邻线程连续写入。两版都按每个元素一次读、一次写计算有效带宽。

|观测量|基线 → 分块实现|证据意义|
|---|---:|---|
|相邻线程写入步长|{change(transpose,"stride_bytes",0)} B|来自源码的地址计算|
|设备端平均耗时|{elapsed(transpose)}|MUPTI 每版 63 次|
|设备端 P95|{transpose["base_p95_us"]:.3f} → {transpose["other_p95_us"]:.3f} µs|每版 63 个样本的最近秩|
|独立 Event 平均耗时|{elapsed(pair("event","matrix_transpose"))}|关闭 MUPTI 后复测，加速 {pair("event","matrix_transpose")["speedup"]:.2f}×|

S5000 未采集物理显存读写量。上述有效带宽只反映固定算法数据量的处理速度。

## 三、并行效率评估

|实验|控制变量与观察结果|解释|
|---|---|---|
|S5000 · AXPY|线程块 {change(axpy,"grid_blocks",0)}，理论并发容量覆盖率 {change(axpy,"grid_fill_pct")}%|耗时 {elapsed(axpy)}，加速 {axpy["speedup"]:.2f}×，独立 Event 复测 {pair("event","grid_axpy")["speedup"]:.2f}×|
|MLU590 · 单任务基线|1 → 32 个任务，耗时 {elapsed(serial)}|加速 {serial["speedup"]:.2f}×，扩展效率 {serial["task_scaling_pct"]:.2f}%|
|MLU590 · 多任务基线|4 → 32 个任务，耗时 {elapsed(scale)}|加速 {scale["speedup"]:.2f}×，扩展效率 {scale["task_scaling_pct"]:.2f}%|
|MLU590 · 独立 PMU 采集|Cluster 读写带宽 {change(pmu,"mlu_cluster_gbs")} GB/s，流量均衡度 {change(pmu,"mlu_cluster_balance_pct")}%|Core ALU 周期均衡度 {change(pmu,"mlu_alu_balance_pct",3)}%，用于解释工作分布|

MLU 向量加法固定 16,777,216 个 FP32 元素。扩展效率 = 内核加速比 ÷ 任务数增长倍数。耗时比较采用关闭 PMU 的独立运行。Cluster 带宽只描述该层读写量。

S5000 的 AXPY 线程块数增至原来的 12 倍。相对单线程块的扩展效率从 {axpy["metrics"]["block_scaling_pct"]["base"]:.2f}% 降至 {axpy["metrics"]["block_scaling_pct"]["other"]:.2f}%。更多线程块缩短了耗时，但收益低于线性增长。容量覆盖率不代表硬件实际占用率。

## 四、性能瓶颈和热点识别

|工作负载|热点|调用数|累计耗时 ms|占比|判断依据|
|---|---|---:|---:|---:|---|
|S5000 · 五内核基线|grid_axpy|{a["calls"]}|{a["us"]/1000:.4f}|{a["share"]:.2f}%|56 个线程块仅覆盖理论容量的 1/12，增加任务后耗时下降|
|S5000 · 五内核基线|matrix_transpose|{b["calls"]}|{b["us"]/1000:.4f}|{b["share"]:.2f}%|分块后平均耗时和 P95 均下降|
|MLU590 · PyTorch|MLUMatMulGemmU1Ex|{gemm["calls"]}|{gemm["us"]/1000:.5f}|{gemm["share"]:.2f}%|与 CNPerf 原生汇总一致，现有数据不足以判定算力或访存受限|

占比按各自负载的内核累计时间计算。S5000 基线中前 {results["mupti"]["hotCount"]} 组覆盖 {results["mupti"]["hotShare"]:.2f}% 的耗时。MLU 的 7 次调用包括 1 次填充、3 次加法和 3 次矩阵乘。以上加速比只适用于对应内核。

## 五、数据完整性与复现

- S5000 逐条核对 3 轮共 591 条 MUPTI 启动记录的时间戳、网格、线程块、共享存储和执行顺序。排除校验、预热和单块参照后保留 441 条正式样本。对照组复用的记录只计一次。独立 Event 另行采集。
- MLU590 对照 6 份 KernelStatistics.csv，对 57 次内核调用按全名分组，核对调用次数和累计耗时。对其中开启 PMU 的 27 次调用，另从 9 张分表重建计数器，并逐次核对时间线、设备和启动维度。
- 在仓库根目录执行 `python3 verify.py --out verification`。脚本只读取归档数据，使用 Python 3.9+ 和 Node.js 18+，无需设备驱动。复核失败时返回非零状态。

## 六、逐项复核记录

下表按用例列出基线调用数。不同用例可能复用同一份对照数据，格式样例不参加实机统计。

|用例|验证内容|证据类型|调用数|结果|{'输入文件' if source_links else '明细'}|
|---|---|---|---:|---|---|"""
    lines = [body]
    for case in cases:
        if source_links:
            link = " · ".join(f'[{label}](../{case[key]})' for key, label in
                              [("source", "基线"), ("other", "对照"), ("counters", "计数器")] if case[key])
        else:
            link = f'[报告]({case["report"]})'
        lines.append(f'|{case["id"]}|{case["title"]}|{case["evidence"]}|{case["calls"]}|通过|{link}|')
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="新建验收输出目录")
    out = parser.parse_args().out.resolve()
    try:
        out.mkdir(parents=True, exist_ok=False)
        cases, results = verify(out)
        report = render(cases, results)
        for item in cases:
            print(f'通过  {item["id"]:<10} {item["title"]}')
        (out / "verification.json").write_text(json.dumps({"passed": len(cases), "cases": cases},
                                                         ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        (out / "README.md").write_text(report, encoding="utf-8")
        print(f"{len(cases)} 项复核通过，报告见 {out / 'README.md'}")
    except (OSError, ValueError, KeyError, IndexError, csv.Error, StopIteration) as error:
        parser.exit(1, f"复核未完成，{error}\n")


if __name__ == "__main__":
    main()
