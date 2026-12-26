// MTT S5000 validation suite. 4096*4096 FP32. One stream and no concurrent work.
#include <musa_runtime.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cmath>
#include <vector>
#include <algorithm>
extern "C" int ks_start(const char*);
extern "C" int ks_stop();
#define OK(f) do { auto r=(f); if(r!=musaSuccess){fprintf(stderr,"%s: %s\n",#f,musaGetErrorString(r));exit(2);} } while(0)
constexpr int N=4096,L=N*N,B=256,T=32;
constexpr int REPS=21;
extern "C" __global__ void transpose_naive(const float *a,float *out){
 int x=blockIdx.x*T+threadIdx.x, y=blockIdx.y*T+threadIdx.y;
 for(int j=0;j<T;j+=8)out[x*N+y+j]=a[(y+j)*N+x];
}
extern "C" __global__ void transpose_tiled(const float *a,float *out){
 __shared__ float tile[T][T+1];
 int x=blockIdx.x*T+threadIdx.x, y=blockIdx.y*T+threadIdx.y;
 for(int j=0;j<T;j+=8)tile[threadIdx.y+j][threadIdx.x]=a[(y+j)*N+x];
 __syncthreads();
 x=blockIdx.y*T+threadIdx.x; y=blockIdx.x*T+threadIdx.y;
 for(int j=0;j<T;j+=8)out[(y+j)*N+x]=tile[threadIdx.x][threadIdx.y+j];
}
extern "C" __global__ void vector_triad(const float *a,const float *b,float *out){
 int k=blockIdx.x*blockDim.x+threadIdx.x;
 out[k]=a[k]+1.5f*b[k];
}
extern "C" __global__ void stencil_5point(const float *a,float *out){
 int k=blockIdx.x*blockDim.x+threadIdx.x;
 if(k<N||k>=L-N||k%N==0||k%N==N-1)return;
 out[k]=(a[k]+a[k-1]+a[k+1]+a[k-N]+a[k+N])*0.25f;
}
extern "C" __global__ void stream_copy(const float *a,float *out){
 int k=blockIdx.x*blockDim.x+threadIdx.x;
 out[k]=a[k];
}
extern "C" __global__ void grid_axpy(const float *a,const float *b,float *out){
 for(int k=blockIdx.x*blockDim.x+threadIdx.x;k<L;k+=blockDim.x*gridDim.x)
   out[k]=2.0f*a[k]+b[k];
}
const char *names[]={"transpose_naive","transpose_tiled","vector_triad","stencil_5point","stream_copy","grid_axpy"};
int main(int argc,char **argv){
 bool trace=argc>1&&strcmp(argv[1],"--trace")==0;
 if(trace&&ks_start("activity.csv"))return 3;
 OK(musaSetDevice(0));
 musaDeviceProp prop{};
 OK(musaGetDeviceProperties(&prop,0));
 int mp=prop.multiProcessorCount;
 fprintf(stderr,"model=%s mp=%d warp=%d max_threads_mp=%d reps=%d trace=%d\n",prop.name,mp,prop.warpSize,prop.maxThreadsPerMultiProcessor,REPS,int(trace));
 if(mp<=0||prop.warpSize!=32||!strstr(prop.name,"S5000"))return 4;
 FILE *csv=fopen("events.csv","wx");
 if(!csv){perror("events.csv");return 4;}
 fprintf(csv,"phase,rep,kernel,duration_us,grid_blocks,block_threads,logical_read_bytes,logical_write_bytes,flops,stride_bytes,reg_count,shared_bytes,resident_blocks_limit,theoretical_occupancy_pct\n");
 std::vector<float> h(L),b(L),result(L);
 for(int i=0;i<L;i++){h[i]=(i%251)*0.03125f;b[i]=(i%113)*0.0625f;}
 float *x,*y,*out;size_t bytes=sizeof(float)*L;
 OK(musaMalloc((void**)&x,bytes));OK(musaMalloc((void**)&y,bytes));OK(musaMalloc((void**)&out,bytes));
 OK(musaMemcpy(x,h.data(),bytes,musaMemcpyHostToDevice));
 OK(musaMemcpy(y,b.data(),bytes,musaMemcpyHostToDevice));
 musaEvent_t start,end;OK(musaEventCreate(&start));OK(musaEventCreate(&end));
 int capacity[6]={};musaFuncAttributes attr[6]={};
 #define QUERY(i,fn) OK(musaOccupancyMaxActiveBlocksPerMultiprocessor(&capacity[i],fn,B,0)); OK(musaFuncGetAttributes(&attr[i],fn))
 QUERY(0,transpose_naive);QUERY(1,transpose_tiled);QUERY(2,vector_triad);
 QUERY(3,stencil_5point);QUERY(4,stream_copy);QUERY(5,grid_axpy);
 auto measure=[&](int k,const char *phase,int rep,int grid) {
    dim3 tiles(N/T,N/T),threads(T,8);
    OK(musaEventRecord(start,0));
    switch(k){
      case 0: transpose_naive<<<tiles,threads>>>(x,out);break;
      case 1: transpose_tiled<<<tiles,threads>>>(x,out);break;
      case 2: vector_triad<<<grid,B>>>(x,y,out);break;
      case 3: stencil_5point<<<grid,B>>>(x,out);break;
      case 4: stream_copy<<<grid,B>>>(x,out);break;
      case 5: grid_axpy<<<grid,B>>>(x,y,out);break;
    }
    OK(musaGetLastError());OK(musaEventRecord(end,0));OK(musaEventSynchronize(end));
    float ms=0;OK(musaEventElapsedTime(&ms,start,end));
    const long long count=k==3?(N-2)*(N-2):L;
    int reads=k==3?5:(k==2||k==5?2:1),ops=k==3?5:(k==2||k==5?2:0);
    fprintf(csv,"%s,%d,%s,%.6f,%d,%d,%lld,%lld,%lld,%d,%d,%zu,%d,%.6f\n",
      phase,rep,names[k],ms*1000.0,k<2?(N/T)*(N/T):grid,B,
      count*4*reads,count*4,count*ops,k==0?N*4:4,attr[k].numRegs,
      (size_t)attr[k].sharedSizeBytes,capacity[k],100.0*capacity[k]*B/prop.maxThreadsPerMultiProcessor);
 };
 auto verify=[&](int k){
   OK(musaMemcpy(result.data(),out,bytes,musaMemcpyDeviceToHost));
   int checked=0;
   for(int i=0;i<L;i++){
     float ref;
     if(k<2)ref=h[(i%N)*N+i/N];
     else if(k==2)ref=h[i]+1.5f*b[i];
     else if(k==3){
       if(i<N||i>=L-N||i%N==0||i%N==N-1)continue;
       ref=(h[i]+h[i-1]+h[i+1]+h[i-N]+h[i+N])*0.25f;
     } else if(k==4)ref=h[i];else ref=2.0f*h[i]+b[i];
     if(ref!=result[i]){fprintf(stderr,"mismatch %s[%d] %.8f %.8f\n",names[k],i,ref,result[i]); exit(5);}
     checked++;
   }
   fprintf(stderr,"verified %s elements=%d\n",names[k],checked);
 };
 for(int k=0;k<6;k++){
   OK(musaMemset(out,0xff,bytes));
   measure(k,"check",0,k==5?mp:L/B);verify(k);
 }
 OK(musaMemset(out,0xff,bytes));measure(5,"check",0,mp*capacity[5]);verify(5);
 // Fixed problem, one 256-thread block as reference for the mp-block run.
 OK(musaMemset(out,0xff,bytes));measure(5,"check",0,1);verify(5);
 for(int i=0;i<7;i++)measure(5,"reference",i,1);
 for(int rep=-5;rep<REPS;rep++){
   // Rotate execution order. Transpose variants take turns going first.
   for(int n=0;n<7;n++){
     int k=(rep%2==0)?n:6-n;
     if(k==6){measure(5,rep<0?"warmup":"sample_tuned",rep,mp*capacity[5]);continue;}
     measure(k,rep<0?"warmup":"sample",rep,k==5?mp:L/B);
   }
 }
 fclose(csv);
 OK(musaEventDestroy(start));OK(musaEventDestroy(end));
 OK(musaFree(x));OK(musaFree(y));OK(musaFree(out));OK(musaDeviceSynchronize());
 return trace?ks_stop():0;
}
