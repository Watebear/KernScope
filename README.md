# KernScope · 高性能计算内核性能分析

双击 **KernScope.html** 即可离线使用。数据留在浏览器内存中，页面不请求网络，不需要安装依赖。建议使用新版 Chrome 或 Edge。在服务器上批量分析可使用 Node.js 18 及以上版本。Python 3.9 及以上版本可用于编译页面、调用已安装的厂商采集器或接入计时接口。C++ 接口需要 C++17。

## 先看一次完整分析

1. 打开离线页面。默认展示 MTT S5000 的 MUPTI 实测数据。选择“运行对比”查看 AXPY 和转置，或切换至独立 Event 计时。复现方法见 [S5000 实机验证报告](s5000/验证报告.md)。热点表按累计耗时降序排列，绿色部分覆盖至少 80% 的内核总耗时。
2. 切换至 HPC 基准的原始实现后，选中 `column_reduce`，检查访存步长、有效带宽、并行效率与耗时分布。选择“运行对比”查看改变循环访问顺序后的单次平均耗时。
3. 在“导入数据”中选择自己的 CSV、TSV 或 JSON。每个文件是一组独立运行。平台可手选，设备可筛选。导入两份运行数据可进行同名比较，实测示例与用户导入数据分开对比。
4. 只有时间线时，先确认高耗时内核。使用详情底部的“补充计数器”添加同一次任务、同一设备及相同输入规格的计数器表。每个名称只能有一行，原始耗时与已有指标优先保留。重复名称、混合设备或不一致的平台需先拆分。若来源缺少设备或平台标识，请手动核对。
5. 选择“导出报告”保存分析。Markdown 便于阅读，JSON 保存逐内核分析，两次运行的对比可另存 CSV。浏览器导出的 JSON 为分析结果；重新分析请保留原始数据或使用 CLI 的 records.json。

**本机示例结果**　每组为 7 个内核、每内核 9 次，共 63 次。基线累计 95.685 ms，矩阵转置和列归约合计占 87.95%。优化组累计 37.945 ms，列归约单次均值从 3769.91 µs 降到 166.12 µs。该结果包含缓存、调度与计时噪声，不代表任何加速卡实测性能。结果按逐内核时间求和，不能直接换算应用端到端加速比。

## 在计算节点上使用

以下命令在解压目录内执行。Node 分析器只使用内置模块。请为每次导出选一个新目录。

```bash
node cli.js examples/baseline.csv --vs examples/tuned.csv --out cpu-report
node cli.js tests/fixtures/hipprof_stats.csv --counters tests/fixtures/hipprof_pmc.csv --out test-report
node cli.js tests/fixtures/roofline.csv --out roofline-test
node cli.js --help
```

输出目录中有 report.html、analysis.md、analysis.json、records.json。可以把 report.html 单独拷贝至其他机器离线查看。命令不带 `--out` 时只在终端查看排名。平台选项包括 ascend、metax、cambricon、hygon、mthreads、nvidia、cpu 和 auto。引擎在浏览器和 CLI 中共用。

### 调用厂商采集器

`collect.py` 负责启动已安装的本地命令。先用 `--dry-run` 核对命令及当前 SDK 版本，再去掉该参数执行。脚本会切换到新建的输出目录，二进制及输入数据建议都使用绝对路径。CPU/设备同步、采集范围和进程权限由被测程序及厂商 SDK 控制。使用足够小的代表性输入，硬件计数器采集可能触发多次重放。

```bash
python3 collect.py ascend    --dry-run --out capture-a -- /path/to/app
python3 collect.py metax     --dry-run --out capture-b -- /path/to/app
python3 collect.py cambricon --dry-run --out capture-c -- /path/to/app
python3 collect.py hygon     --dry-run --out capture-d -- /path/to/app
python3 collect.py hygon-pmc --dry-run --out capture-e -- /path/to/app
python3 collect.py mthreads  --dry-run --out capture-f -- /path/to/app
python3 collect.py nvidia    --dry-run --out capture-g -- /path/to/app
```

采集完成后在输出目录中选择对应的设备表或事件文件。采集工作目录内可能还包含厂商原始文件和日志。版本差异见 [平台接入与实机验收](docs/platforms.md)。

## 直接在自己的程序里计时

Python 使用标准库。异步平台请传入对应流或设备的同步函数。前后各同步一次，计时包含主机发射与尾部等待，可能改变异步并发。要获得纯设备时间，应使用厂商事件或原生 Trace。一个计时区间只应包围目标内核；高层函数可能发射多个内核。

```python
from kernscope import Recorder

rec = Recorder("cpu", "host")
for _ in range(10):
    with rec.measure("integer_reduce"):
        result = sum(range(100000))
rec.save("measurements.json")
```

设备端调用示例，变量由业务代码提供。两种方式可独立使用。

```python
rec = Recorder("hygon", "0", synchronize=wait_for_stream)
with rec.measure("axpy", logical_read_bytes=8*n, logical_write_bytes=4*n, flops=2*n):
    launch_axpy()
# 另一个内核也可直接传入厂商事件测得的微秒数
rec.add("gemm", elapsed_us, flops=2*m*n*k)
rec.save("run.json")
```

C++ 引入 `include/kernscope.hpp`。每个进程或 rank 使用独立的输出路径，构造 Log 时会新建或截断同名文件。可调用 `record` 直接提交已有设备时间。

```cpp
#include "include/kernscope.hpp"
// 在应用函数内执行，N 和两个回调由应用提供
kernscope::Log log("profile-0.csv", "metax", "0");
log.measure({"axpy", 0, 8.0*N, 4.0*N, 2.0*N}, launch_axpy, wait_for_stream);
```

### 编译并复现实测

```bash
mkdir rerun
c++ -O3 -std=c++17 -pthread examples/hpc.cpp -o rerun/hpc
(cd rerun && ./hpc 4)
node cli.js rerun/baseline.csv --vs rerun/tuned.csv --out rerun/report
```

基准包含转置、五点模板、三角区域 AXPY、向量运算、分块点积和按列归约。点积测量线程局部累加阶段。线程创建在计时外，开始信号到最晚线程结束为单次耗时。每个版本各取 5 次单线程运行的中位数作参照，4 线程版本预热后测 9 次。两版运行后比较数组和归约结果，失败时进程报错。算法读写由源码推算，忽略部分中间数据和线程私有归约结果。

### 开发与回归

```bash
node --test tests/engine.test.js
python3 -B -m unittest discover -s tests -v
python3 build.py
```

源码在 src，最后一条命令重建离线页面。本机检查覆盖浏览器交互、CPU 基准、格式解析、诊断及采集命令组装。tests/fixtures 内所有厂商文件均为人工构造的最小格式用例。摩尔线程 S5000 已完成 MUPTI 与 MUSA Event 实机验证，原始数据在 s5000/raw。MCU 专有导出及其余五个平台仍需实机验证。工具不读取厂商专有二进制，不直接编程硬件计数器，不自动改写内核。

更多信息见 [指标与诊断规则](docs/metrics.md) 和 [平台接入与实机验收](docs/platforms.md)。
