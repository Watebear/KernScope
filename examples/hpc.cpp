// Reproducible CPU experiment. Both implementations must produce identical
// arrays (or numerically equivalent reductions) before the run succeeds.
#include "../include/kernscope.hpp"
#include <algorithm>
#include <cmath>
#include <condition_variable>
#include <functional>
#include <iostream>
#include <thread>
#include <vector>
using namespace kernscope;
using std::vector;
using Body = std::function<void(int,int)>;

// A synchronized start excludes thread construction. The slowest worker
// determines the end time. Actual work time per worker quantifies imbalance.
struct Timing { double us,balance; };
Timing run(const Body &body,int n) {
    std::mutex mutex;
    std::condition_variable gate;
    int ready=0;
    bool go=false;
    vector<std::thread> threads;
    vector<Clock::time_point> end(n);
    vector<double> busy(n);
    for (int id=0; id<n; id++) threads.emplace_back([&,id]{
        std::unique_lock<std::mutex> hold(mutex);
        ++ready;
        gate.notify_all();
        gate.wait(hold,[&]{return go;});
        hold.unlock();
        auto begin=Clock::now();
        body(id,n);
        end[id]=Clock::now();
        busy[id]=elapsed(begin,end[id]);
    });
    std::unique_lock<std::mutex> hold(mutex);
    gate.wait(hold,[&]{return ready==n;});
    auto start=Clock::now();
    go=true;
    hold.unlock();
    gate.notify_all();
    for (auto &t:threads) t.join();
    double sum=0;
    for (auto d:busy) sum+=d;
    return {elapsed(start,*std::max_element(end.begin(),end.end())),
            100*sum/(n * *std::max_element(busy.begin(),busy.end()))};
}

int main(int argc,char **argv) {
    const int N=2048,M=N*N,n=argc>1?std::stoi(argv[1]):4;
    if(n<1||n>64) return 2;
    vector<float> a(M),b(M),y(M);
    vector<double> partial(n*16);
    for(int i=0;i<M;i++) {a[i]=(i%127)*0.03125f; b[i]=(i%251)*0.015625f;}
    Log base("baseline.csv","CPU","CPU"), opt("tuned.csv","CPU","CPU");
    auto test=[&](std::string name,double rd,double wr,double ops, int line, auto kernel) {
        vector<float> ref;
        double checksum=0;
        for (bool tuned : {false,true}) {
            std::fill(y.begin(),y.end(),0);
            Body body=[&](int i,int p){kernel(i,p,tuned);};
            run(body,1);
            vector<double> serial;
            for(int r=0;r<5;r++) serial.push_back(run(body,1).us);
            std::sort(serial.begin(),serial.end());
            // Exclude warmup. Serial and parallel use the same implementation.
            std::fill(partial.begin(),partial.end(),0);
            run(body,n);
            for(int r=0;r<9;r++) {
                auto t=run(body,n);
                (tuned?opt:base).record({name,t.us,rd*4,wr*4,ops,double(n),serial[2],t.balance,
                        "examples/hpc.cpp:"+std::to_string(line),
                        (name=="column_reduce"&&!tuned)||(name=="matrix_transpose") ? N*4.0 : 4.0});
            }
            double sum=0;
            for(double d:partial) sum+=d;
            if (!tuned) {ref=y;checksum=sum;}
            else if(y!=ref||std::abs(sum-checksum)>1e-6) throw std::runtime_error(name);
        }
        std::cerr<<name<<" verified\n";
    };
    test("matrix_transpose",M,M,0,__LINE__,[&](int id,int p,bool fast){
        const int tile=fast?32:N;
        for(int i0=N*id/p;i0<N*(id+1)/p;i0+=tile)
            for(int j0=0;j0<N;j0+=tile)
                for(int i=i0;i<std::min(i0+tile,N*(id+1)/p);i++)
                    for(int j=j0;j<j0+tile;j++) y[j*N+i]=a[i*N+j];
    });
    test("stencil_5point",5.*(N-2)*(N-2),(N-2)*(N-2),5.*(N-2)*(N-2),__LINE__,[&](int id,int p,bool){
        for(int i=1+(N-2)*id/p;i<1+(N-2)*(id+1)/p;i++)
            for(int j=1;j<N-1;j++) {int k=i*N+j; y[k]=(a[k]+a[k+1]+a[k-1]+a[k+N]+a[k-N])*0.2f;}
    });
    const double tri=N*(N+1)/2;
    test("triangular_axpy",tri*2,tri,tri*2,__LINE__,[&](int id,int p,bool fast){
        auto cut=[&](int t){return fast?int(N*std::sqrt(double(t)/p)):N*t/p;};
        for(int i=cut(id);i<cut(id+1);i++)
            for(int j=0;j<=i;j++) {int k=i*N+j; y[k]=1.25f*a[k]+b[k];}
    });
    test("vector_triad",M*2,M,2.*M,__LINE__,[&](int id,int p,bool){
        for(int k=M*id/p;k<M*(id+1)/p;k++) y[k]=a[k]+1.5f*b[k];
    });
    test("dot_product",M*2,0,2.*M,__LINE__,[&](int id,int p,bool){
        double sum=0;
        for(int k=M*id/p;k<M*(id+1)/p;k++) sum+=a[k]*b[k];
        partial[id*16]=sum;
    });
    test("column_reduce",M,N,M,__LINE__,[&](int id,int p,bool fast){
        int step=fast?64:1;
        for(int j=N*id/p;j<N*(id+1)/p;j+=step) {
            int last=std::min(j+step,N*(id+1)/p);
            for(int k=j;k<last;k++) y[k]=0;
            for(int i=0;i<N;i++) for(int k=j;k<last;k++) y[k]+=a[i*N+k];
        }
    });
    test("vector_scale",M,M,M,__LINE__,[&](int id,int p,bool){
        for(int k=M*id/p;k<M*(id+1)/p;k++) y[k]=1.5f*a[k];
    });
}
