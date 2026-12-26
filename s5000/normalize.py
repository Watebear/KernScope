"""Verify bench.mu activity/event pairs and write standalone KernScope inputs."""
import csv
import json
import math
import statistics as stat
import sys
from collections import Counter, defaultdict
from pathlib import Path

LINES = dict(transpose_naive=14,transpose_tiled=18,vector_triad=26,
             stencil_5point=30,stream_copy=35,grid_axpy=39)


def read(path):
    with path.open(encoding="utf-8") as infile:
        return list(csv.DictReader(infile))


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def classify(e):
    if e["kernel"] == "transpose_naive":
        return ["base"]
    if e["kernel"] == "transpose_tiled" or e["phase"] == "sample_tuned":
        return ["tuned"]
    if e["kernel"] == "grid_axpy":
        return ["base"]
    return ["base", "tuned"]  # identical controls shared across the two tables


def normalize(root, dest):
    out, stats = defaultdict(list), {}
    total = samples = 0
    for run in sorted(root.glob("run*")):
        traces = read(run/"trace/activity.csv")
        paired = read(run/"trace/events.csv")
        plain = read(run/"timing/events.csv")
        require(len(traces)==len(paired)==len(plain)==197, "Unexpected record count")
        for mode in ["trace", "timing"]:
            log = (run/mode/"run.log").read_text()
            require(log.count("verified ")==8 and "mp=56 warp=32 max_threads_mp=3072" in log,
                    "Wrong device or missing numerical validation")
            if mode=="trace":
                require("records=197 dropped=0 invalid=0" in log, "Incomplete trace")
        require(len(set(t["correlation"] for t in traces))==len(traces),"Duplicate correlation")
        prev=0
        for a,b,c in zip(traces,paired,plain):
            require(a["kernel"]==b["kernel"]==c["kernel"], "Launch order mismatch")
            require(all(b[k]==c[k] for k in b if k!="duration_us"), "Metadata mismatch")
            require(a["device"]=="0" and a["stream"]=="0","Not a single-device default-stream run")
            for coord, key in [("grid","grid_blocks"),("block","block_threads")]:
                require(math.prod(int(a[coord+"_"+i]) for i in "xyz")==int(b[key]),"Geometry mismatch")
            start,end=int(a["start_ns"]),int(a["end_ns"])
            require(prev<=start<end and end-start==int(a["duration_ns"]), "Inconsistent timestamps")
            require(int(a["static_shared"])+int(a["dynamic_shared"])==int(b["shared_bytes"]),"Shared size mismatch")
            require(float(c["duration_us"])>0 and float(b["duration_us"])>0, "Invalid event duration")
            prev=end
        total+=len(traces)
        samples+=sum(e["phase"].startswith("sample") for e in paired)
        for mode,events in [("mupti",paired),("event",plain)]:
            durations = [int(t["duration_ns"])/1000 for t in traces] if mode=="mupti" else [float(t["duration_us"]) for t in plain]
            one=[us for e,us in zip(events,durations) if e["phase"]=="reference" and e["grid_blocks"]=="1"]
            require(len(one)==7, "Wrong reference size")
            seen=Counter()
            for e,us in zip(events,durations):
                if not e["phase"].startswith("sample"):
                    continue
                native=e["kernel"]
                name="matrix_transpose" if native.startswith("transpose_") else native
                r=dict(platform="mthreads",device="MTT S5000 #0",kernel=name,
                       duration_us=us,source="s5000/bench.mu:"+str(LINES[native]),
                       symbol=native,run=run.name,rep=e["rep"],mp_count=56,workgroup_size=256,
                       single_block_us=stat.median(one) if name=="grid_axpy" else "")
                for key in ["grid_blocks","logical_read_bytes","logical_write_bytes","flops","stride_bytes",
                            "reg_count","shared_bytes","resident_blocks_limit","theoretical_occupancy_pct"]:
                    r[key]=e[key]
                for variant in classify(e):
                    seen[variant,name]+=1
                    out[mode+"-"+variant].append(r)
            require(len(seen)==10 and set(seen.values())=={21}, "Unexpected sample counts")
    require(total>0,"No runs found")
    dest.mkdir(parents=True,exist_ok=True)
    for key,rows in out.items():
        with (dest/(key+".csv")).open("w",newline="") as f:
            w=csv.DictWriter(f,fieldnames=list(rows[0]))
            w.writeheader()
            w.writerows(rows)
        stats[key]={}
        for name in sorted(set(r["kernel"] for r in rows)):
            data=[r for r in rows if r["kernel"]==name]
            times=[r["duration_us"] for r in data]
            m=stat.mean(times)
            stats[key][name]={"calls":len(data),"mean_us":m,"median_us":stat.median(times),
                "p95_us":sorted(times)[math.ceil(.95*len(times))-1],
                "effective_gbs":(int(data[0]["logical_read_bytes"])+int(data[0]["logical_write_bytes"]))/m/1000}
    result=dict(activity_records=total,independent_samples=samples,profiles=stats)
    (dest/"summary.json").write_text(json.dumps(result,indent=2)+"\n")
    print("Verified",total,"MUPTI records,",samples,"samples after checks, warmup and references")
    return result


if __name__=="__main__":
    normalize(Path(sys.argv[1]),Path(sys.argv[2]))
