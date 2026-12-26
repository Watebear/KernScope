# 平台接入与实机验收

在已安装厂商 SDK 的计算节点上，用 Python 3.9+ 运行 `collect.py`。下面的命令先打印采集命令，去掉 `--dry-run` 才会启动程序。

```bash
python3 collect.py nvidia --dry-run --out capture -- /path/to/app
```

平台参数可选 `ascend`、`metax`、`mlu`（兼容 `cambricon`）、`hygon`、`hygon-pmc`、`mthreads` 和 `nvidia`。MLU 采集保留被测程序当前工作目录。其他平台会切换到新建的输出目录，请使用绝对路径传入程序和数据文件。`mthreads` 调用 MCU，S5000 实测用的 MUPTI 采集脚本见下表。

| 平台 | 数据入口 | 实现范围及边界 |
|---|---|---|
| 华为昇腾 | msprof 的 op_summary_*.csv | 识别 Op Name、Task Duration(us)、计算/搬运流水比例、主存读写带宽、memory_bound 等。过滤标为 AI_CPU、DPU、CCU 的记录。Task Duration 包括调度开销，粒度为任务。msOpProf 单核分表和仿真数据需先按目标内核归并，不自动相加并行核时长。 |
| 沐曦 | mcTracer 导出 JSON，mcProfiler 指标表 | 可读 Chrome Trace 兼容的设备 X 事件。其他 JSON 结构需提取活动记录。分批采集的 PMU 原始计数器目录及厂商内部字典需要先按 SDK 算出指标，再用通用表或列映射导入。 |
| 寒武纪 MLU | CNPerf 6.7.5（MLU590 实测） | `collect.py mlu` 导出 timechart，加 `--pmu` 后自动合并 Cluster、Core、LLC 分表。也可单独导入 KernelStatistics.csv。详见 [MLU 采集与复现](../mlu/README.md)。 |
| 海光 | hipprof 内核统计与 PMC CSV | 识别 KernelName、Calls、TotalDurationNs、工作组大小、Wave、向量/标量寄存器、LDS 冲突等。PMC 单独运行，不拿插桩时间替代原始时间。原始 PMC 如有同名多行，需按同一输入规格先做聚合。 |
| 摩尔线程 | MUPTI + MUSA Event（实测） | 使用 s5000/run.sh 采集，详见 [实测报告](../s5000/验证报告.md)。支持设备端时间、网格、资源、逻辑有效带宽和线程块扩展效率。 |
| 摩尔线程 | mcu --csv --page details | 读取 Kernel Name、ID、Metric Name、Metric Unit、Metric Value 形式的长表。支持内核耗时、命中率、部分吞吐与资源指标。不同芯片支持的调度指标可能不同，未识别列可映射。 |
| NVIDIA | ncu --csv --page raw 或 details，nsys 的 cuda_gpu_kern_sum | 支持单位行、复合名称、实际占用率、DRAM 读写、计算吞吐率、发射和部分缓存指标。只导入 Kernel 汇总表。NCU 的重放耗时与 NSYS 时间线分开处理。 |

## 版本不匹配时

1. 导出 UTF-8 文本。CSV 的每条记录应有稳定的内核名称，多个输入形状可将形状加入名称。时间线以设备活动为准。部分 Trace 的 pid 代表进程而非设备，请在有需要时显式提供设备编号。
2. 用 `--platform` 指定硬件平台。Trace 默认按 kernel、AI_CORE 等标记筛选 X 事件。`--category` 可以指定精确的 `cat` 值。不会配对异步 B/E 事件。SDK 导出缺少类别时，先转换为记录数组。
3. 将下面的列名映射保存为 `map.json`，执行 `node cli.js run.csv --map map.json`。映射只改列名，原始单位需与目标字段一致。
4. 用高耗时内核复查厂商 GUI 或原生摘要中的名称、调用数和总时长。核对设备 ID 与 rank，检查是否混入主机 API、Memcpy 或初始化调用。只有时间时无法凭空得出硬件瓶颈。

```json
{"函数名称":"kernel","平均时间(ns)":"duration_ns","总调用":"calls","L2命中百分比":"l2_pct","总线带宽GBs":"bandwidth_gbs"}
```

## 推荐验收实验

| 实验 | 自变量 | 核对数据 | 判断方法 |
|---|---|---|---|
| 时间线 | 重复固定次数的向量加法 | 名称、次数、时长、设备 | 同一份 Trace 与厂商汇总表按同名、同范围核对，扣除时间显示舍入差异。 |
| 访存 | 连续读写与跨行读写、分块转置 | 逻辑字节、物理字节、带宽、命中率 | 先验证数值结果，再比较访存路径变化。只比较同一口径的流量。 |
| 并行 | 等任务量与长尾分区、不同线程块大小 | 平衡度、可发射线程组、停顿、并行效率 | 无串行基线或独立效率指标时不输出并行效率，保留平台原生指标。 |
| 算力 | 固定精度 GEMM、流式向量加 | FLOP、实测 DRAM 字节、峰值算力和带宽 | 核对算术强度与峰值交点。峰值和实际精度、稀疏口径应一致。 |
| 回归 | 同输入、相同预热和重复次数 | 平均时长、P95、波动与加速比 | 标明被测版本，重复多轮。重放报告只做诊断，最终收益用不带重放的测量确认。 |

## 对照资料

- [昇腾单算子调优](https://www.hiascend.com/doc_center/source/zh/canncommercial/80RC3/devaids/opdev/optool/atlasopdev_16_0092.html)
- [沐曦 mcProfiler 概述](https://developer.metax-tech.com/api/client/document/preview/1121/split_files/%E6%A6%82%E8%BF%B0.html) 与 [mcTracer 手册](https://developer.metax-tech.com/api/client/document/preview/676/split_files/mctracer.html)
- [寒武纪 BANG C 开发指南第 5.3.5 节](https://github.com/Cambricon/mlu-ops/blob/master/docs/BANG-C-OPS-Develop-Guide.md)
- [海光光合社区 DTK 文档中心](https://developer.sourcefind.cn/dtk?tab=docs) 与 [hipprof 实践](https://mantuoluozk.github.io/kernelswift-2026-triton-kernels/tutorial/01_BW1000%E7%8E%AF%E5%A2%83%E4%B8%8E%E8%AF%84%E6%B5%8B/)
- [摩尔线程 MCU 用户指南](https://docs.mthreads.com/mooreperf/mooreperf-doc-online/moore_perf_compute/user_guide/)
- [NVIDIA NCU CLI](https://docs.nvidia.com/nsight-compute/NsightComputeCli/) 与 [Nsight Systems 分析](https://docs.nvidia.com/nsight-systems/AnalysisGuide/index.html)
