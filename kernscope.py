"""Portable, explicit synchronized span recording. No vendor or Python packages required."""
import json
import math
import threading
import time
from contextlib import contextmanager
from pathlib import Path


class Recorder:
    """Record one named span per invocation, using a user-provided synchronization function.

    For accelerators the callback must wait for exactly the device/stream used.
    Host wall time includes launch and synchronization overhead. For asynchronous
    overlaps and pure device times use vendor event/trace data instead.
    """
    def __init__(self, platform, device, synchronize=None):
        if not callable(synchronize) and (platform.lower() != 'cpu' or synchronize is not None):
            raise ValueError('Pass a completion callback for asynchronous devices')
        self.platform, self.device = platform, str(device)
        self.synchronize = synchronize or (lambda: None)
        self._lock = threading.Lock()
        self.rows = []

    def add(self, kernel, duration_us, **fields):
        """Import a device-event duration or an existing per-invocation measurement."""
        if not kernel or duration_us <= 0 or not math.isfinite(duration_us):
            raise ValueError('A nonempty kernel and a positive duration_us are required')
        with self._lock:
            self.rows.append(dict(fields, kernel=kernel, duration_us=duration_us,
                                  platform=self.platform, device=self.device))

    @contextmanager
    def measure(self, kernel, **fields):
        self.synchronize()
        start = time.perf_counter_ns()
        yield
        self.synchronize()
        self.add(kernel, (time.perf_counter_ns()-start)/1000, **fields)

    def save(self, filename):
        with self._lock:
            if not self.rows:
                raise ValueError('No measurements captured')
            text = json.dumps(self.rows, ensure_ascii=False, allow_nan=False)
        with Path(filename).open('x', encoding='utf-8') as stream:
            stream.write(text)
