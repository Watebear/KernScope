// MUPTI activity recorder, for a synchronized region of a MUSA application.
// Call ks_start(path) before the first MUSA call and ks_stop() after device sync.
#include <mupti.h>
#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <mutex>
#include <string>
namespace {
FILE *stream_out=nullptr;
std::mutex gate;
size_t total=0, dropped=0, invalid=0;
int check(MUptiResult r,const char *op) {
  if(r==MUPTI_SUCCESS) return 0;
  const char *note=nullptr;
  muptiGetResultString(r,&note);
  fprintf(stderr,"MUPTI %s: %d %s\n",op,(int)r,note?note:"");
  return 1;
}
void MUPTIAPI request(uint8_t **buf,size_t *n,size_t *limit) {
  *n=2*1024*1024; *limit=0;
  *buf=(uint8_t*)std::malloc(*n);
  if(!*buf) std::abort();
}
void MUPTIAPI complete(MUcontext ctx,uint32_t sid,uint8_t *buf,size_t,size_t valid) {
  std::lock_guard<std::mutex> lock(gate);
  MUpti_Activity *a=nullptr;
  while(valid&&stream_out){
    auto r=muptiActivityGetNextRecord(buf,valid,&a);
    if(r==MUPTI_ERROR_MAX_LIMIT_REACHED)break;
    if(check(r,"record")){++invalid;break;}
    if(a->kind!=MUPTI_ACTIVITY_KIND_CONCURRENT_KERNEL&&a->kind!=MUPTI_ACTIVITY_KIND_KERNEL)continue;
    auto k=reinterpret_cast<MUpti_ActivityKernel6*>(a);
    if(!k->name||!k->start||k->end<=k->start){++invalid;continue;}
    std::string name;
    for(const char *p=k->name;*p;p++){ if(*p=='"')name+='"';name+=*p; }
    fprintf(stream_out,"mthreads,%u,\"%s\",%llu,%llu,%llu,%u,%u,%d,%d,%d,%d,%d,%d,%u,%d,%d\n",
       k->deviceId,name.c_str(),(unsigned long long)(k->end-k->start),
       (unsigned long long)k->start,(unsigned long long)k->end,
       k->streamId,k->correlationId,k->gridX,k->gridY,k->gridZ,
       k->blockX,k->blockY,k->blockZ,k->registersPerThread,k->staticSharedMemory,k->dynamicSharedMemory);
    ++total;
  }
  size_t lost=0;
  if(!check(muptiActivityGetNumDroppedRecords(ctx,sid,&lost),"dropped")) dropped+=lost;
  else ++invalid;
  free(buf);
}
}
extern "C" int ks_start(const char *path) {
  stream_out=fopen(path,"wx");
  if(!stream_out){perror(path);return 1;}
  fprintf(stream_out,"platform,device,kernel,duration_ns,start_ns,end_ns,stream,correlation,grid_x,grid_y,grid_z,block_x,block_y,block_z,reg_count,static_shared,dynamic_shared\n");
  return check(muptiActivityRegisterCallbacks(request,complete),"callbacks")||
         check(muptiActivityEnable(MUPTI_ACTIVITY_KIND_CONCURRENT_KERNEL),"enable");
}
extern "C" int ks_stop() {
  int status=check(muptiActivityFlushAll(0),"flush");
  status|=check(muptiActivityDisable(MUPTI_ACTIVITY_KIND_CONCURRENT_KERNEL),"disable");
  std::lock_guard<std::mutex> lock(gate);
  if(stream_out){ status|=fclose(stream_out)!=0;stream_out=nullptr; }
  fprintf(stderr,"MUPTI records=%zu dropped=%zu invalid=%zu\n",total,dropped,invalid);
  return status||dropped||invalid||!total;
}
