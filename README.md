# KernScope

KernScope 是一个命令行工具，按累计耗时列出 GPU、MLU 等加速卡上的热点内核，结合访存和并行指标排查瓶颈。

分析已有数据只需要 Node.js 18 或更高版本，不用装 npm 包或 GPU 驱动。

## 比较两次运行

仓库自带一组摩尔线程 S5000 的实测数据，可以直接比较优化前后的耗时。

```bash
node cli.js s5000/profiles/mupti-base.csv \
  --vs s5000/profiles/mupti-tuned.csv \
  --out results
```

这次只改了两个内核，表中是各自 63 次调用的平均耗时。

| 内核 | 改动 | 优化前 | 优化后 | 加速比 |
| --- | --- | ---: | ---: | ---: |
| `grid_axpy` | 线程块从 56 个增加到 672 个 | 551.89 µs | 157.93 µs | 3.49× |
| `matrix_transpose` | 用 32 × 32 分块做转置 | 264.22 µs | 140.62 µs | 1.88× |

只看终端结果可以省略 `--out`。需要保存报告时，给 `--out` 指定一个新目录。

- `analysis.md` 记录热点、诊断依据和优化前后的耗时。
- `analysis.json` 适合在脚本里读取指标和对比结果。
- `records.json` 保存转换后的基线记录，可再次传给 `cli.js`。

## 寒武纪 MLU

在装有 CNPerf 的机器上运行自己的程序。加 `--pmu` 可以看各 Cluster 的读写流量、Core 周期分布和 LLC 命中率。

```bash
python3 collect.py mlu --pmu --out capture -- python3 train.py
node cli.js capture --out report
```

只看耗时可以去掉 `--pmu`。计算节点没有 Node.js 时，把 `capture/mlu.csv`（开启 PMU）或 `capture/cnperf.json`（只计时）拷到本地分析即可。

仓库里有一组 MLU590 上的向量加法记录。把任务数从 4 增加到 32，单次平均耗时从 1,282.88 µs 降到 207.40 µs。

```bash
node cli.js mlu/profiles/tasks-4.json --vs mlu/profiles/tasks-32.json
node cli.js mlu/profiles/pmu-4.csv
```

## 分析自己的数据

支持 CSV、TSV、JSON 和 Chrome Trace。要看耗时排名，只需把内核名和单次耗时写进 `run.csv`。

```csv
kernel,duration_us
axpy,18.2
axpy,17.6
reduce,42.1
```

```bash
node cli.js run.csv --top 10
```

`--top 10` 按累计耗时列出前 10 个内核。并发执行的内核各自计时，耗时相加可能超过程序运行时间。

如果计时和硬件计数器分开采集，可用 `--counters` 按内核名合并。计数器表中每个内核占一行，两份数据的设备和输入规模应一致。

```bash
node cli.js tests/fixtures/hipprof_stats.csv \
  --counters tests/fixtures/hipprof_pmc.csv --out report
```

## 采集与复现

已在摩尔线程 S5000 和寒武纪 MLU590-M9D 上实测。其他平台和 MCU 的解析器只跑过格式样例。

- [MLU590 上的 CNPerf 采集、指标和实测结果](mlu/README.md)
- [S5000 测试代码、数据和复现命令](s5000/验证报告.md)
- [昇腾、沐曦、寒武纪、海光、摩尔线程和 NVIDIA 的采集方法](docs/platforms.md)
- [Python 和 C++ 计时示例](docs/recording.md)
- [输入字段与计算方法](docs/metrics.md)
