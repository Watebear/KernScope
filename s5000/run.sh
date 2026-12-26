#!/usr/bin/env bash
# Execute from a fresh output directory. Limit visibility to one idle GPU.
set -euo pipefail
src="$(cd "$(dirname "$0")" && pwd)"
export MUSA_HOME="${MUSA_HOME:-/usr/local/musa}"
export MUSA_VISIBLE_DEVICES="${MUSA_VISIBLE_DEVICES:-0}"
export PATH="$MUSA_HOME/bin:$PATH" LD_LIBRARY_PATH="$MUSA_HOME/lib:${LD_LIBRARY_PATH:-}"
mkdir raw
g++ -O2 -std=c++17 -I"$MUSA_HOME/include" -c "$src/trace.cpp" -o raw/trace.o
mcc --offload-arch=mp_31 -std=c++17 -O3 -I"$MUSA_HOME/include" -L"$MUSA_HOME/lib" "$src/bench.mu" raw/trace.o -lmusart -lmupti -lmusa -o raw/bench
for i in 1 2 3; do
  mkdir "raw/run$i" "raw/run$i/timing" "raw/run$i/trace"
  (cd "raw/run$i/timing" && timeout 90 ../../bench 2>&1 | tee run.log)
  (cd "raw/run$i/trace" && timeout 90 ../../bench --trace 2>&1 | tee run.log)
done
if [ -f "$src/normalize.py" ]; then python3 "$src/normalize.py" raw profiles; fi
