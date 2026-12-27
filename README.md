# KernScope

**针对高性能计算工作负载的内核级性能分析工具**

[验收报告](docs/validation.md) · [平台采集](docs/platforms.md) · [指标与计算方法](docs/metrics.md) · [Python / C++ 接口](docs/recording.md)

KernScope 从厂商性能工具导出的时间线和计数器中提取内核调用，按累计耗时定位热点。对同一工作负载的两次运行，可以逐个内核比较访问步长、带宽、并行规模、平均耗时和 P95。工具给出优化建议，开发者修改内核后再用同一输入复测。

## 功能与实测结果

|功能要求|分析方法|实机验证|
|---|---|---|
|内存访问优化|分析读写量、访问步长、缓存命中率和搬运流水，区分有效带宽、Cluster 带宽与物理显存带宽|[S5000 矩阵转置](s5000/验证报告.md) 改为分块读写，步长从 16,384 B 降至 4 B，有效带宽从 507.98 增至 954.50 GB/s，内核加速 **1.88×**|
|并行效率评估|固定问题规模，比较任务数与加速比。用网格容量、Core 周期和 Cluster 流量分布检查任务切分|[MLU590 向量加法](mlu/README.md) 从 4 个任务增至 32 个，平均耗时从 1,282.884 降至 207.400 µs，加速 **6.19×**，扩展效率 **77.32%**|
|性能瓶颈和热点识别|按设备、内核与启动配置统计次数、耗时占比、P95 和波动。通过对照实验检验诊断|[S5000 五内核基线](s5000/profiles/summary.json) 中 AXPY 和矩阵转置合计占 **66.34%**。调整 AXPY 网格后加速 **3.49×**。[MLU 多算子负载](mlu/raw/torch/KernelStatistics.csv) 中矩阵乘占 **94.03%**|

以上数值均为单个内核或指定负载内的统计结果。S5000 的两处优化另用 MUSA Event 复测。MLU 的计时和硬件计数器分开采集。

## 平台覆盖

按任务要求覆盖昇腾、沐曦、寒武纪、海光和摩尔线程，保留 NVIDIA 作为对照。实机验证包括采集、解析、诊断和复测。格式验证只检查给定样例的解析和计算。

|平台|采集与数据接口|可分析的代表性指标|验证范围|
|---|---|---|---|
|昇腾|msprof · op_summary|AI Core 任务时长、MTE 搬运占比、Cube 利用率|[格式验证](tests/fixtures/op_summary_demo.csv)|
|沐曦|mcTracer · mcProfiler|设备内核时间、L2 命中率、发射活跃率、占用率|[时间线](tests/fixtures/mcTracer_demo.json)与[计数器](tests/fixtures/mcProfiler_metrics.csv)格式验证|
|寒武纪|CNPerf · timechart、kernel、report|任务维度、Cluster 读写、ALU / LT 周期、LLC 命中率|[MLU590-M9D 实机验证](mlu/README.md)|
|海光|hipprof · kernel 统计、PMC|调用次数、Wave、寄存器、LDS 冲突|[统计表](tests/fixtures/hipprof_stats.csv)与[计数器](tests/fixtures/hipprof_pmc.csv)格式验证|
|摩尔线程|MUPTI · MUSA Event · MCU|设备时间、网格、线程块扩展效率、有效带宽|[S5000 实机验证](s5000/验证报告.md)，MCU 单独做[格式验证](tests/fixtures/mcu_details.csv)|
|NVIDIA 对照|Nsight Compute · Nsight Systems|显存流量、实际占用率、内核时间占比|[NCU](tests/fixtures/ncu_raw.csv) 与 [NSYS](tests/fixtures/nsys_summary.csv) 格式验证|

## 复核实测结果

使用 Node.js 18+ 和 Python 3.9+，无需安装厂商驱动或第三方依赖。从仓库根目录运行以下命令，输出目录须为新目录。

```bash
python3 verify.py --out verification
```

[复核程序](verify.py) 执行 14 项用例，生成 `verification/README.md`、`verification.json` 和各用例的分析报告。

- **S5000**　核对 [3 轮共 591 条 MUPTI 活动记录](s5000/raw)，排除校验、预热和单块参照后保留 441 条正式样本。重建 MUPTI 和独立 Event 的基线、优化组，逐项校验均值、P95、带宽及加速方向。
- **MLU590**　核对 [6 份 CNPerf 原生汇总](mlu/raw)中的 57 次调用。对其中开启 PMU 的 27 次调用，从 9 张硬件计数器分表重建指标，并与设备时间线逐次核对。
- **格式兼容性**　检查昇腾、沐曦、海光、摩尔线程 MCU 以及两种 NVIDIA 导出格式，覆盖设备事件筛选、单位换算、长表展开和独立计数器合并。

## 分析工作负载

### 定位热点并比较两次运行

```bash
node cli.js s5000/profiles/mupti-base.csv \
  --vs s5000/profiles/mupti-tuned.csv --out results
```

|内核|基线占比|基线均值|优化后均值|MUPTI 加速比|独立 Event 加速比|
|---|---:|---:|---:|---:|---:|
|`grid_axpy`|44.86%|551.888 µs|157.933 µs|3.49×|3.35×|
|`matrix_transpose`|21.48%|264.216 µs|140.616 µs|1.88×|1.82×|

每种实现采集 3 轮，每轮 21 次。另三个内核作为对照，两个版本共用同一批记录。加速比按同名内核的单次平均时间计算。并发区间分别计时，累计时间可能超过程序运行时间。

### 采集 MLU 程序

在已安装 CNPerf 和 `torch_mlu` 的节点上，可以用仓库里的[矩阵乘示例](mlu/torch_ops.py)采集。将 `--` 后的命令换成自己的程序即可。

```bash
python3 collect.py mlu --pmu --out capture -- python3 mlu/torch_ops.py
node cli.js capture --out report
```

只看时间线时去掉 `--pmu`。计算节点没有 Node.js 时，可以将 `capture/mlu.csv` 或仅计时的 `capture/cnperf.json` 复制到本地分析。其他平台见[采集说明](docs/platforms.md)。

### 导入已有数据

支持 CSV、TSV、JSON 和 Chrome Trace。最小输入包含内核名和带单位的耗时。

```csv
kernel,duration_us
axpy,18.2
axpy,17.6
reduce,42.1
```

```bash
node cli.js run.csv --top 10
node cli.js tests/fixtures/hipprof_stats.csv --counters tests/fixtures/hipprof_pmc.csv
```

`--top` 只影响终端显示。使用 `--counters` 时，每个内核在补充表中只占一行，设备和输入规模应一致。缺失的指标不按零填充。

|输出|内容|
|---|---|
|`analysis.md`|热点排名、访存与并行指标对照、瓶颈依据、优化建议及内核明细|
|`analysis.json`|分组指标、诊断、可比内核的基线和对照数据，便于自动化回归|
|`records.json`|归一化后的基线记录，可再次导入分析|

## 开发与测试

|模块|实现|
|---|---|
|采集与数据校验|[厂商命令调度](collect.py) · [MUPTI 活动采集](s5000/trace.cpp) · [S5000 记录校验](s5000/normalize.py) · [CNPerf 分表合并](mlu/cnperf.py)|
|内核分析|[解析、聚合、Roofline 与诊断](src/engine.js) · [MLU 指标](src/mlu.js) · [分析报告](src/report.js)|
|可复现实验|[S5000 五内核](s5000/bench.mu) · [MLU BANG C](mlu/bench.mlu) · [PyTorch MLU](mlu/torch_ops.py) · [CPU 参考程序](examples/hpc.cpp)|

```bash
node --test tests/engine.test.js
python3 -B -m unittest discover -s tests
```

Python 测试包含 C++17 计时接口的编译和运行，需安装支持 C++17 的编译器。
