# 输入字段与计算方法

## 最小数据

```csv
platform,device,kernel,calls,duration_us,read_bytes,write_bytes,flops,peak_gbs,peak_gflops,occupancy_pct
generic,0,synthetic_gemm,5,25,200000,50000,25000000,500,2000,64
```

上例仅展示格式。JSON 支持记录数组或对象的 records、rows、kernels 数组。字段由原始表头归一化，忽略大小写和分隔符。每行按一次调用或同一组调用的均值记录。时间支持 ns、us、ms、s；没有单位时需指定。总时间字段优先于均值字段，聚合行的总时间会除以次数后再统计。

- `kernel` 为非空内核名，`duration_us` 为正的单次微秒数，`calls` 默认为 1。汇总表中的总时长可写 `total_time_ns`。用 `device` 区分卡或 rank。默认设备标识为 0。
- `source` 是可选的源码位置字符串，展示用户提供的来源。工具不会反汇编，也不从事件名猜测指令级热点。
- _bytes 字段使用字节。_gbs 与 _gflops 使用十进制 GB/s 与 GFLOP/s。_pct 为百分数，例如 75 表示 75%。已知昇腾流水 _ratio 字段按 0 到 1 转换。原始字节和运算量均应为每次调用的平均值。
- 同平台、同设备、同名内核合并。MLU 还按 X/Y/Z 启动维度和可见 Cluster 数分组。同名但不同输入形状、精度、流、进程应在导入前区分。纯时间线不会产生硬件指标。某指标缺少部分样本时，不报告整个分组该项结果，不按 0 填充。
- 解析在内存中进行。超大 Trace 建议按设备和稳定迭代窗口预先裁剪。只识别公开字段与明确别名，未映射的额外列不参与计算。用户提供的计数器表必须确保口径一致。

## 统计

| 指标 | 方法 |
|---|---|
| 耗时占比 | 每组累计耗时除以输入中所有内核的累计耗时。并发区间重复计时。`--top` 不改变分母。 |
| 热点 | 以累计时长从大到小排序，选取达到累计 80% 的最短前缀。 |
| 平均与波动 | 总耗时除以调用数。仅每行一次调用时计算最近秩 P95 与总体标准差除以均值的变异系数。 |
| 流量与吞吐 | 首选 dram_bytes，其次实际读取加写入。除以平均微秒再除以 1000 得到 GB/s。没有字节数时可读实测 bandwidth_gbs 或一对主存读写带宽。 |
| 有效带宽 | 逻辑读取与逻辑写入之和除以时间，反映算法工作量，可能高于显存带宽。不能替代实际 DRAM 字节。 |
| 并行效率 | 直接读 parallel_pct，或在相同工作规模下用 serial_us 除以并行平均时间和 workers，再乘 100%。占用率与并行效率独立。 |
| 负载均衡 | 示例中取线程工作时间均值除以最长线程工作时间。该值可能同时受同步、调度和调频影响。 |
| 聚合 | 百分比、带宽和 memory_bound 按耗时加权。其他单次指标按调用次数加权。缓存命中率的时间加权均值与全局请求数加权比值可能不同。 |
| MLU | Cluster 带宽按该层的读写量计算。LLC 命中率按总命中数除以总请求数计算。Core 周期均衡度与任务扩展效率分别统计，详见 [MLU 指标](../mlu/README.md#指标)。 |
| Roofline | 算力 = FLOP ÷ 微秒 ÷ 1000。强度 = FLOP ÷ 显存字节。上限为 min(峰值 GFLOP/s, 强度 × 峰值 GB/s)。需提供正的 FLOP、实际显存字节和两个峰值。结果写入 `analysis.md` 和 `analysis.json` 的 `list[].roofline`。 |
| 比较 | 只取各组中均唯一的同名内核，比较平均耗时。加速比 = 基线均值 ÷ 对照均值。耗时变化 = 对照均值 ÷ 基线均值 − 1。 |

## 诊断阈值

同一个内核可能触发多条规则。阈值可以按硬件调整，见 `src/engine.js` 中的 `diagnose` 函数。

| 信号 | 默认提示 |
|---|---|
| 步长 ≥ 128 B | 检查合并访问、连续布局及分块复用 |
| 显存带宽或存储管线 ≥ 75% | 检查实际字节数、带宽或管线压力 |
| L2 命中率 < 50% 或共享内存冲突 > 0 | 检查复用与共享内存布局，流式读取低命中可能属正常 |
| memory_bound > 1.1，或 MTE2 占比 > 60% 且已有计算流水占比低于 40% | 复核搬运路径和流水重叠 |
| 负载均衡 < 80%、并行效率 < 70%、分支效率 < 80% | 分别检查切分、扩展性、分支分化 |
| 实际占用率 < 45% | 检查寄存器、共享内存及工作组规模 |
| 停顿 ≥ 35%，或可发射 Warp < 1 且发射活跃率 < 60% | 检查数据依赖与同步 |
| 工作组大小不是 Wave 宽度整数倍 | 检查尾部线程利用率 |
| 计算吞吐率 ≥ 75% | 检查运算冗余及计算指令选择 |
| 耗时变异系数 > 0.2 且无其他诊断 | 提示重复测量和输入形状检查 |

## 字段与别名

下表的别名用于兼容指定布局，不意味着所有版本都会采集到这些字段。跨设备只有在计数口径一致时才能直接比较。

| 通用字段 | 含义 | 单位 | 可识别的原始名称举例 |
|---|---|---|---|
| read_bytes | DRAM 读取 | B | dram__bytes_read.sum、dram read bytes、HBM Read Bytes |
| write_bytes | DRAM 写入 | B | dram__bytes_write.sum、dram write bytes、HBM Write Bytes |
| dram_bytes | 显存总流量 | B | dram__bytes.sum、HBM bytes |
| logical_read_bytes | 算法读取 | B | — |
| logical_write_bytes | 算法写入 | B | — |
| flops | 浮点运算量 | FLOP | flop_count、flop_count_sp |
| stride_bytes | 访问步长 | B | — |
| main_read_gbs | 主存读带宽 | GB/s | main_mem_read_bw(GB/s)、main_mem_read_bw |
| main_write_gbs | 主存写带宽 | GB/s | main_mem_write_bw(GB/s)、main_mem_write_bw |
| aic_read_gbs | AI Core 主存读带宽 | GB/s | aic_main_mem_read_bw(GB/s) |
| aic_write_gbs | AI Core 主存写带宽 | GB/s | aic_main_mem_write_bw(GB/s) |
| aiv_read_gbs | Vector 主存读带宽 | GB/s | aiv_main_mem_read_bw(GB/s) |
| aiv_write_gbs | Vector 主存写带宽 | GB/s | aiv_main_mem_write_bw(GB/s) |
| bandwidth_gbs | 实测显存带宽 | GB/s | dram__bytes.sum.per_second、dram bandwidth(gb/s)、hbm bandwidth(gb/s) |
| mem_pct | 显存带宽利用率 | % | dram__throughput.avg.pct_of_peak_sustained_elapsed、dram throughput (%)、dram throughput |
| mem_pipe_pct | 存储子系统吞吐率 | % | Memory Throughput、Memory Throughput (%)、gpu__compute_memory_throughput.avg.pct_of_peak_sustained_elapsed |
| compute_pct | 计算吞吐率 | % | sm__throughput.avg.pct_of_peak_sustained_elapsed、compute (sm) throughput (%)、mp__throughput.avg.pct_of_peak_sustained_elapsed |
| l1_pct | L1 命中率 | % | L1 Hit Rate、L1/TEX Hit Rate、l1tex__t_sector_hit_rate.pct |
| l2_pct | L2 命中率 | % | L2 Hit Rate、L2 cache hit rate、lts__t_sector_hit_rate.pct |
| bank_conflicts | 共享内存冲突 | 次 | Bank Conflicts、lds_bank_conflict |
| occupancy_pct | 实际占用率 | % | Achieved Occupancy、sm__warps_active.avg.pct_of_peak_sustained_active、mp__warps_active.avg.pct_of_peak_sustained_active |
| eligible_warps | 每调度器可发射 Warp | 个 | Eligible Warps Per Scheduler、smsp__warps_eligible.avg.per_cycle_active |
| issue_pct | 发射活跃率 | % | Issue Slots Busy、smsp__issue_active.avg.pct_of_peak_sustained_active、Issue Active |
| branch_pct | 分支效率 | % | branch efficiency、smsp__sass_average_branch_targets_threads_uniform.pct |
| stall_pct | 停顿周期比例 | % | stall (%)、stall ratio (%) |
| active_pct | 执行单元活跃率 | % | cu_busy_pct、SM Active (%)、mp_active_pct |
| balance_pct | 负载均衡度 | % | load balance (%) |
| parallel_pct | 并行效率 | % | parallel efficiency (%) |
| workers | 并行单元数 | 个 | threads_used |
| serial_us | 单单元耗时 | µs | serial time(us) |
| mac_pct | Cube 流水占比 | % | aic_mac_ratio、mac_ratio、mac_exe_ratio |
| vec_pct | Vector 流水占比 | % | aiv_vec_ratio、aic_vec_ratio、vec_ratio |
| mte2_pct | MTE2 流水占比 | % | aic_mte2_ratio、aiv_mte2_ratio、mte2_ratio |
| mte3_pct | MTE3 流水占比 | % | aic_mte3_ratio、aiv_mte3_ratio、mte3_ratio |
| memory_bound | 数据搬运 / 计算 | × | — |
| vgpr | 向量寄存器 | 个 | arch_vgpr、VGPR_Count |
| sgpr | 标量寄存器 | 个 | SGPR_Count |
| grid_blocks | 启动线程块数 | 个 | — |
| mp_count | 多处理器数量 | 个 | — |
| resident_blocks_limit | 每个 MP 驻留块上限 | 个 | — |
| theoretical_occupancy_pct | 理论占用率上限 | % | — |
| single_block_us | 单线程块参考耗时 | µs | — |
| wave_size | Wave 大小 | 线程 | — |
| workgroup_size | 工作组大小 | 线程 | wg_size |
| reg_count | 每线程寄存器 | 个 | Registers Per Thread、launch__registers_per_thread |
| shared_bytes | 每组共享内存 | B | lds_bytes、lds_size_bytes、launch__shared_mem_per_block.sum |
| peak_gbs | 显存带宽上限 | GB/s | — |
| peak_gflops | 算力上限 | GFLOP/s | — |
