# 寒武纪 MLU

在 MLU590-M9D 上用 CNPerf 6.7.5 验证过 BANG C 和 PyTorch `torch_mlu` 程序。采集需要 Python 3.9+ 和 `cnperf-cli`，分析只用 Node.js 18+。下文命令从仓库根目录运行。

## 采集自己的程序

```bash
python3 collect.py mlu --out timing -- python3 train.py
node cli.js timing --out timing-report
```

`--` 后面是被测命令，可以换成编译好的可执行文件。程序从当前目录运行。每次采集使用新目录。要查访存和并行情况，用相同的输入再跑一次。

```bash
python3 collect.py mlu --pmu --out counters -- python3 train.py
node cli.js counters --out counter-report
```

- 只计时时，读取 `cnperf.json` 里的内核 X 事件。耗时取 `dur`，单位为微秒。主机 API、拷贝和关联事件不参与排名。
- 开启 PMU 后，采集器指定六个事件，关闭内核重放。分析目录时优先读 `mlu.csv`。它已有每次调用的耗时，同目录的时间线不会重复计入。PMU 可能影响耗时，比较优化前后请用不带 PMU 的采集。
- `cambricon` 可作为 `mlu` 的别名。为兼容旧脚本，分析 JSON 里的 `vendor` 仍为 `cambricon`。同名内核按设备、启动维度和可见 Cluster 数分组。输入形状可能不同，比较前请核对工作量。
- `stdout-0.log` 保存程序和采集器的标准输出。原始时间线和二进制报告可能含有命令行参数、路径和主机信息。分享结果前请检查文件内容。

## 已有 CNPerf 数据

`cnperf-cli report --csv` 导出的 `KernelStatistics.csv` 可以直接传给 `node cli.js`。该表的 `Total` 是纳秒，`Occurrence` 是调用次数，末尾的 `[total]` 行会跳过。汇总表无法恢复逐次调用或设备分布。保留分卡信息时请使用 timechart 或 PMU 明细。

已有 `.cnperf-rep` 时，用生成该文件的 CNPerf 版本导出。

```bash
cnperf-cli timechart --detail --name cnperf run.cnperf-rep
node cli.js cnperf.json --platform mlu
```

如果录制时开启了 PMU，且包含 Cluster 读写、Core ALU/LT 周期和 LLC 命中/未命中事件，可以从同一份报告转换明细。

```bash
cnperf-cli kernel --csv --detail -o raw run.cnperf-rep
python3 mlu/cnperf.py raw/cnperf_kernel > mlu.csv
node cli.js mlu.csv
```

转换器按卡、按导出顺序读取 `tp_cluster`、`tp_core`、`llc` 三张表。每行核对内核全名、Dim、TID、纳秒耗时、可见 Cluster 掩码和设备编号。行数或标识不一致时停止转换。不能混用多次运行的表。其他芯片或 CNPerf 版本缺少这些事件时，可先不加 `--pmu` 采集时间线。

## 指标

| 报告字段 | 计算方法 |
|---|---|
| `mlu_tasks` | 启动任务数，等于 Dim X × Y × Z。 |
| `mlu_cluster_gbs` | 所有 Cluster 的读写字节总和 ÷ 耗时，以十进制 GB/s 表示。该值不用于推算 DRAM 带宽或 Roofline。 |
| `mlu_cluster_balance_pct` | 每次调用中，可见 Cluster 读写字节的均值 ÷ 最大值 × 100%。 |
| `mlu_alu_balance_pct`、`mlu_lt_balance_pct` | 分别计算各 Core 的 ALU、LT 周期均值 ÷ 最大值 × 100%。部分 Cluster 不可见时省略。 |
| `mlu_llc_hit_pct` | 所有调用、所有 LLC 分片的 tagram 命中数 ÷ 命中与未命中总数 × 100%。 |
| `comparison[].task_scaling_pct` | 相同工作量下，加速比 × 基线任务数 ÷ 对照任务数 × 100%。仅比较同卡号、可见 Cluster 数相同、任务数增加且名称唯一的 MLU 内核。 |

均衡度按各次耗时加权。分母为零时省略对应比率。均衡度低于 80% 会提示复查任务或数据分片，LLC 命中率低于 50% 会提示检查复用。均衡度只能说明工作分布，不能直接推断硬件占用率或并行效率。

## MLU590 实测

[向量加法](bench.mlu) 处理 16,777,216 个 FP32 元素。每个任务循环处理 4,096 个元素的分块，启动 10 次，最后把整个输出拷回主机逐项校验。下表保留全部 10 次调用，包括首次调用。

| 任务数 | 不开 PMU 的平均耗时 | Cluster 读写带宽 | Cluster 流量均衡度 | Core ALU 周期均衡度 |
|---:|---:|---:|---:|---:|
| 1 | 4,837.332 µs | — | — | — |
| 4 | 1,282.884 µs | 157.20 GB/s | 12.50% | 12.50% |
| 32 | 207.400 µs | 970.28 GB/s | 100.00% | 99.999% |

4 个任务的读写集中在 1 个 Cluster。增加到 32 个任务后，8 个 Cluster 均有读写。按独立计时结果，4 到 32 个任务加速 6.19 倍，扩展效率 77.32%。以 1 个任务为基线则加速 23.32 倍，扩展效率 72.89%。这些结果只适用于这次向量加法。

仓库里的 [profiles](profiles) 保留了计时事件的内核字段和单独采集的 PMU 数据。离线复核可运行以下命令。

```bash
node cli.js mlu/profiles/tasks-4.json --vs mlu/profiles/tasks-32.json
node cli.js mlu/profiles/pmu-4.csv
node cli.js mlu/profiles/pmu-32.csv
```

在 MLU590 上重新编译和采集时，先加载 Neuware 环境。程序使用当前可见的 0 号设备。

```bash
cncc --bang-mlu-arch=mtp_592 -O3 -std=c++17 mlu/bench.mlu -o mlu/bench \
  -I"$NEUWARE_HOME/include" -L"$NEUWARE_HOME/lib64" -lcnrt -lstdc++
for n in 1 4 32; do
  python3 collect.py mlu --out "run-$n" -- ./mlu/bench "$n"
done
for n in 4 32; do
  python3 collect.py mlu --pmu --out "pmu-$n" -- ./mlu/bench "$n"
done
node cli.js run-4 --vs run-32
node cli.js pmu-4
node cli.js pmu-32
```

## 多内核热点复核

[torch_ops.py](torch_ops.py) 在 MLU 上创建 2048 × 2048 的 FP32 矩阵，执行三轮向量加法与矩阵乘，最后在主机逐元素检查结果。下面两条命令分别读取[逐次 PMU 记录](profiles/torch.csv)和[原生汇总](raw/torch/KernelStatistics.csv)。

```bash
node cli.js mlu/profiles/torch.csv
node cli.js mlu/raw/torch/KernelStatistics.csv
```

|内核类型|调用次数|累计耗时 µs|占比|
|---|---:|---:|---:|
|矩阵乘|3|1,022.92|94.03%|
|向量加法|3|53.60|4.93%|
|填充|1|11.36|1.04%|

[raw](raw) 中保留了 6 组 CNPerf 内核汇总，以及 3 组开启 PMU 的逐次时间线和硬件计数器明细。时间线只保留设备内核的名称、设备、耗时与启动参数。明细中的 TID 在每次采集内按出现顺序重编号，保留三张表的对应关系。主机名、进程参数和原始二进制报告不随样本分发。

在仓库根目录使用 `python3 verify.py --out verification`，可重建 PMU 记录并按纳秒核对逐次耗时及各内核总时长。
