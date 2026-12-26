# 在程序中计时

## Python

`kernscope.py` 只依赖 Python 3.9+ 标准库。在仓库根目录运行下面的例子，再用 `node cli.js measurements.json` 查看结果。保存时使用新文件名。

```python
from kernscope import Recorder

rec = Recorder("cpu", "host")
for _ in range(10):
    with rec.measure("integer_reduce"):
        result = sum(range(100000))
rec.save("measurements.json")
```

测量异步内核时，传入等待当前流完成的回调。下面的 `wait_for_stream` 和 `launch_axpy` 由应用提供，`n` 是 FP32 元素个数。

```python
rec = Recorder("hygon", "0", synchronize=wait_for_stream)
with rec.measure("axpy", logical_read_bytes=8*n, logical_write_bytes=4*n, flops=2*n):
    launch_axpy()
rec.save("run.json")
```

`measure` 在调用前后同步，测得的时间包含主机发射和等待开销。如果已有设备事件测得的微秒数，可直接调用 `rec.add("axpy", elapsed_us, flops=2*n)`。每次计时只包围一个内核。

## C++17

```cpp
#include "include/kernscope.hpp"

// N 是向量长度，两个回调由应用提供。
kernscope::Log log("profile-0.csv", "metax", "0");
log.measure({"axpy", 0, 8.0*N, 4.0*N, 2.0*N}, launch_axpy, wait_for_stream);
```

构造 `Log` 会截断同名文件。多进程运行时给每个 rank 单独指定输出路径。已有设备耗时可通过 `log.record` 写入。

## CPU 算例

```bash
mkdir rerun
c++ -O3 -std=c++17 -pthread examples/hpc.cpp -o rerun/hpc
(cd rerun && ./hpc 4)
node cli.js rerun/baseline.csv --vs rerun/tuned.csv --out rerun/report
```

每个内核取 5 次单线程运行的中位数作为参照，4 线程版本预热后测 9 次。并行耗时从发出开始信号算到最后一个线程结束，排除线程创建。程序比较两版的数组和归约结果，结果不一致时退出并报错。
