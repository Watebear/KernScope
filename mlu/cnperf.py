"""Stream one CNPerf kernel --csv --detail export into per-launch records."""
import argparse
import csv
import re
import sys
from contextlib import ExitStack
from itertools import zip_longest
from pathlib import Path


EVENTS = ("tp_cluster__read_bytes", "tp_cluster__write_bytes",
          "tp_core__alu_cycles", "tp_core__lt_cycles",
          "llc__tagram_hit", "llc__tagram_miss")
IDENTITY = ("Kernel Name", "Dim", "TID", "Duration(ns)", "Visible Cluster", "Device ID")
FIELDS = ("platform", "device", "kernel", "duration_ns",
          "mlu_dim_x", "mlu_dim_y", "mlu_dim_z", "mlu_visible_clusters",
          "mlu_cluster_read_bytes", "mlu_cluster_write_bytes", "mlu_cluster_balance_pct",
          "mlu_alu_cycles", "mlu_alu_balance_pct", "mlu_lt_cycles", "mlu_lt_balance_pct",
          "mlu_llc_hits", "mlu_llc_misses")


def counters(row, prefix, event):
    """Keep unit indices. A missing counter is different from a measured zero."""
    pattern = re.compile(rf"{prefix}(\d+)__{event}\((?:bytes|counts|cycles)\)")
    result = {}
    for field, value in row.items():
        match = pattern.fullmatch(field)
        if match:
            if not value or not value.isdecimal():
                return {}
            result[int(match[1])] = int(value)
    return result


def balance(values):
    peak = max(values, default=0)
    return 100 * sum(values) / (len(values) * peak) if peak else None


def normalize(cluster, core, llc):
    dims = [int(x) for x in cluster["Dim"].split("*")]
    if len(dims) != 3 or min(dims) < 1:
        raise ValueError("CNPerf Dim 应为三个正整数")
    mask = re.search(r"0x[\da-f]+", cluster["Visible Cluster"], re.I)
    visible = int(mask[0], 16) if mask else 0
    row = dict(platform="mlu", device=cluster["Device ID"], kernel=cluster["Kernel Name"],
               duration_ns=int(cluster["Duration(ns)"]), mlu_dim_x=dims[0],
               mlu_dim_y=dims[1], mlu_dim_z=dims[2])
    if visible:
        row["mlu_visible_clusters"] = bin(visible).count("1")

    reads = counters(cluster, "tp_cluster", "read_bytes")
    writes = counters(cluster, "tp_cluster", "write_bytes")
    if reads and reads.keys() == writes.keys():
        row["mlu_cluster_read_bytes"] = sum(reads.values())
        row["mlu_cluster_write_bytes"] = sum(writes.values())
        selected = [i for i in reads if visible & (1 << i)]
        if len(selected) == row.get("mlu_visible_clusters"):
            row["mlu_cluster_balance_pct"] = balance([reads[i] + writes[i] for i in selected])

    for pipe in ("alu", "lt"):
        cycles = counters(core, "tp_core", pipe + "_cycles")
        if cycles:
            row[f"mlu_{pipe}_cycles"] = sum(cycles.values())
            # With a partial cluster mask the core-to-cluster mapping is unknown.
            if reads and visible == sum(1 << i for i in reads):
                row[f"mlu_{pipe}_balance_pct"] = balance(cycles.values())

    hits = counters(llc, "llc", "tagram_hit")
    misses = counters(llc, "llc", "tagram_miss")
    if hits and hits.keys() == misses.keys():
        row["mlu_llc_hits"] = sum(hits.values())
        row["mlu_llc_misses"] = sum(misses.values())
    return row


def launches(directory):
    # Tables in the same export have identical launch order, including repeats.
    cards = sorted({m[1] for p in directory.glob("card*.csv")
                    if (m := re.fullmatch(r"(card\d+)_(?:tp_cluster|tp_core|llc)\.csv", p.name))})
    for card in cards:
        with ExitStack() as stack:
            tables = []
            for suffix in ("tp_cluster", "tp_core", "llc"):
                path = directory / f"{card}_{suffix}.csv"
                reader = csv.DictReader(stack.enter_context(path.open(encoding="utf-8-sig", newline="")))
                if not set(IDENTITY).issubset(reader.fieldnames or ()) or not any(
                        re.match(rf"{suffix}\d+__", key) for key in reader.fieldnames):
                    raise ValueError(f"{path.name} 缺少 CNPerf --detail 列")
                tables.append(reader)
            for line, rows in enumerate(zip_longest(*tables), 2):
                if any(r is None or None in r or None in r.values() for r in rows):
                    raise ValueError(f"{card} 第 {line} 行缺少数据或列数不符")
                if len({tuple(r[k] for k in IDENTITY) for r in rows}) != 1:
                    raise ValueError(f"{card} 第 {line} 行的内核调用不一致，无法合并")
                yield normalize(*rows)


def convert(directory, stream):
    writer = csv.DictWriter(stream, fieldnames=FIELDS, lineterminator="\n")
    writer.writeheader()
    count = 0
    for row in launches(directory):
        writer.writerow(row)
        count += 1
    if not count:
        raise ValueError("未找到 CNPerf PMU 内核记录，请检查 --pmu 与 --detail 输出")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="CNPerf cnperf_kernel directory")
    args = parser.parse_args()
    try:
        convert(args.directory, sys.stdout)
    except (ValueError, OSError, csv.Error) as error:
        parser.error(str(error))
