// C++17, no vendor dependencies. Use a device/stream synchronization callback
// for asynchronous launches. This measures a host-observed synchronized span.
#pragma once
#include <chrono>
#include <fstream>
#include <iomanip>
#include <mutex>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>

namespace kernscope {
using Clock = std::chrono::steady_clock;
inline double elapsed(Clock::time_point begin, Clock::time_point end) {
    return std::chrono::duration<double,std::micro>(end-begin).count();
}
inline std::string quoted(std::string value) {
    std::string out = "\"";
    for (char c : value) { if (c=='"') out+='"'; out+=c; }
    return out+'"';
}
struct Sample {
    std::string name;
    double duration_us;
    // Per-invocation algorithmic traffic and arithmetic. Negative = unknown.
    double read_bytes=-1, write_bytes=-1, flops=-1;
    double workers=-1, serial_us=-1, balance_pct=-1;
    std::string source="";
    double stride_bytes=-1;
};
class Log {
    std::ofstream file;
    std::mutex lock;
    const std::string vendor, device;
public:
    Log(const std::string& path, std::string platform, std::string id)
        :file(path),vendor(std::move(platform)),device(std::move(id)) {
        file.exceptions(std::ios::badbit|std::ios::failbit);
        file << "platform,device,kernel,duration_us,logical_read_bytes,logical_write_bytes,flops,workers,serial_us,balance_pct,source,stride_bytes\n";
    }
    void record(const Sample& s) {
        std::ostringstream line;
        line << std::setprecision(12) << quoted(vendor) << ',' << quoted(device)
             << ',' << quoted(s.name) << ',' << s.duration_us;
        for (auto x : {s.read_bytes,s.write_bytes,s.flops,s.workers,s.serial_us,s.balance_pct}) {
            line << ',';
            if (x>=0) line << x;
        }
        line << ',' << quoted(s.source) << ',';
        if (s.stride_bytes>=0) line << s.stride_bytes;
        line << '\n';
        std::lock_guard<std::mutex> guard(lock);
        file << line.str();
    }
    template<class Run, class Sync> double measure(Sample meta, Run launch, Sync synchronize) {
        synchronize();
        auto start=Clock::now();
        launch();
        synchronize();
        meta.duration_us=elapsed(start,Clock::now());
        record(meta);
        return meta.duration_us;
    }
};
} // namespace kernscope
