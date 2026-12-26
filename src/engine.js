/* KernScope: kernel analysis core. All internal durations
   are microseconds. Counter values are per call unless otherwise documented. */
'use strict';
const mlu = require('./mlu.js');
const vendors = {ascend:'华为昇腾',metax:'沐曦',cambricon:'寒武纪 MLU',hygon:'海光',mthreads:'摩尔线程',nvidia:'NVIDIA',cpu:'CPU',generic:'通用'};
const fields = {
  ...mlu.fields,
  read_bytes:['DRAM 读取','B','dram__bytes_read.sum','dram read bytes','HBM Read Bytes','readbytesdram'],
  write_bytes:['DRAM 写入','B','dram__bytes_write.sum','dram write bytes','HBM Write Bytes','writebytesdram'],
  dram_bytes:['显存总流量','B','dram__bytes.sum','HBM bytes'],
  logical_read_bytes:['算法读取','B'], logical_write_bytes:['算法写入','B'],
  flops:['浮点运算量','FLOP','flop_count','flop_count_sp'], stride_bytes:['访问步长','B'],
  main_read_gbs:['主存读带宽','GB/s','main_mem_read_bw(GB/s)','main_mem_read_bw'],
  main_write_gbs:['主存写带宽','GB/s','main_mem_write_bw(GB/s)','main_mem_write_bw'],
  aic_read_gbs:['AI Core 主存读带宽','GB/s','aic_main_mem_read_bw(GB/s)'],
  aic_write_gbs:['AI Core 主存写带宽','GB/s','aic_main_mem_write_bw(GB/s)'],
  aiv_read_gbs:['Vector 主存读带宽','GB/s','aiv_main_mem_read_bw(GB/s)'],
  aiv_write_gbs:['Vector 主存写带宽','GB/s','aiv_main_mem_write_bw(GB/s)'],
  bandwidth_gbs:['实测显存带宽','GB/s','dram__bytes.sum.per_second','dram bandwidth(gb/s)','hbm bandwidth(gb/s)'],
  mem_pct:['显存带宽利用率','%','dram__throughput.avg.pct_of_peak_sustained_elapsed','dram throughput (%)','dram throughput','dram utilization (%)','memory bandwidth utilization (%)','hbm utilization (%)'],
  mem_pipe_pct:['存储子系统吞吐率','%','Memory Throughput','Memory Throughput (%)','gpu__compute_memory_throughput.avg.pct_of_peak_sustained_elapsed','gpu__memory_throughput.avg.pct_of_peak_sustained_elapsed'],
  compute_pct:['计算吞吐率','%','sm__throughput.avg.pct_of_peak_sustained_elapsed','compute (sm) throughput (%)','mp__throughput.avg.pct_of_peak_sustained_elapsed','Compute (SM) Throughput','Compute (MP) Throughput','Compute Throughput','Compute Utilization (%)','Compute Efficiency (%)','cube_utilization(%)'],
  l1_pct:['L1 命中率','%','L1 Hit Rate','L1/TEX Hit Rate','l1tex__t_sector_hit_rate.pct','l1_hit_rate(%)','vl1 hit rate'],
  l2_pct:['L2 命中率','%','L2 Hit Rate','L2 cache hit rate','lts__t_sector_hit_rate.pct','L2 hit rate (%)','L2CacheHitRate(%)','L2C Hit Rate'],
  bank_conflicts:['共享内存冲突','次','Bank Conflicts','lds_bank_conflict'],
  occupancy_pct:['实际占用率','%','Achieved Occupancy','sm__warps_active.avg.pct_of_peak_sustained_active','mp__warps_active.avg.pct_of_peak_sustained_active','occupancy(%)','achieved occupancy (%)'],
  eligible_warps:['每调度器可发射 Warp','个','Eligible Warps Per Scheduler','smsp__warps_eligible.avg.per_cycle_active'],
  issue_pct:['发射活跃率','%','Issue Slots Busy','smsp__issue_active.avg.pct_of_peak_sustained_active','Issue Active'],
  branch_pct:['分支效率','%','branch efficiency','smsp__sass_average_branch_targets_threads_uniform.pct'],
  stall_pct:['停顿周期比例','%','stall (%)','stall ratio (%)'],
  active_pct:['执行单元活跃率','%','cu_busy_pct','SM Active (%)','mp_active_pct','core utilization (%)','IPU utilization (%)'],
  balance_pct:['负载均衡度','%','load balance (%)'],
  parallel_pct:['并行效率','%','parallel efficiency (%)'],
  workers:['并行单元数','个','threads_used'],serial_us:['单单元耗时','µs','serial time(us)'],
  mac_pct:['Cube 流水占比','%','aic_mac_ratio','mac_ratio','mac_exe_ratio'],
  vec_pct:['Vector 流水占比','%','aiv_vec_ratio','aic_vec_ratio','vec_ratio','vec_exe_ratio'],
  mte2_pct:['MTE2 流水占比','%','aic_mte2_ratio','aiv_mte2_ratio','mte2_ratio','mte2_exe_ratio'],
  mte3_pct:['MTE3 流水占比','%','aic_mte3_ratio','aiv_mte3_ratio','mte3_ratio','mte3_exe_ratio'],
  memory_bound:['数据搬运 / 计算','×'],
  vgpr:['向量寄存器','个','arch_vgpr','VGPR_Count'],sgpr:['标量寄存器','个','SGPR_Count'],
  grid_blocks:['启动线程块数','个'],mp_count:['多处理器数量','个'],
  resident_blocks_limit:['每个 MP 驻留块上限','个'],
  theoretical_occupancy_pct:['理论占用率上限','%'],
  single_block_us:['单线程块参考耗时','µs'],
  wave_size:['Wave 大小','线程'],workgroup_size:['工作组大小','线程','wg_size'],
  reg_count:['每线程寄存器','个','Registers Per Thread','launch__registers_per_thread'],
  shared_bytes:['每组共享内存','B','lds_bytes','lds_size_bytes','launch__shared_mem_per_block.sum'],
  peak_gbs:['显存带宽上限','GB/s'],peak_gflops:['算力上限','GFLOP/s']
};
const labels={...fields,...mlu.labels,grid_fill_pct:['网格规模 / 并发容量（封顶）','%'],block_speedup:['相对单块加速比','×'],block_scaling_pct:['线程块扩展效率','%'],physical_gbs:['显存带宽','GB/s'],effective_gbs:['有效带宽','GB/s'],gflops:['计算性能','GFLOP/s'],intensity:['算术强度','FLOP/B'],speedup:['并行加速比','×'],logical_bytes:['算法总流量','B']};
const finite=Number.isFinite, has=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
const norm=s=>String(s??'').trim().toLowerCase().replace(/[μµ]/g,'u').replace(/%/g,'pct').replace(/[^a-z0-9\u4e00-\u9fff]/g,'');
const aliases = new Map();
for (const [k,v] of Object.entries(fields)) for(const a of [k,...v.slice(2)]) aliases.set(norm(a),k);
function number(x){
  if(finite(x))return x;
  let s=String(x??'').trim().replace(/%$/,'').trim();
  if(/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s))s=s.replace(/,/g,'');
  return /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(s)&&finite(+s)?+s:null;
}
function platform(x) {
  let p=String(x||'').toLowerCase();
  for (const [v,rx] of Object.entries({ascend:/ascend|华为|昇腾|msprof|msopprof|op_summary/,metax:/metax|沐曦|maca|mcprofiler|mctracer|tracer_out/,cambricon:/cambricon|寒武纪|cnperf|mlu/,hygon:/hygon|hipprof|dcu|海光/,mthreads:/mthreads|moore|摩尔线程|musa|(?:^|[^a-z])mcu(?:[^a-z]|$)/,nvidia:/nvidia|ncu|cuda|nsys/,cpu:/^cpu$/}))if(rx.test(p))return v;
  return 'generic';
}
function parseCSV(s) {
  let rows=[],row=[],v='',quoted=false,delimiter=',';
  const first=s.split(/\r?\n/,16).sort((a,b)=>b.length-a.length)[0]||'';
  if(first.includes('\t')&&!first.includes('","'))delimiter='\t';
  else if(first.split(';').length>first.split(',').length)delimiter=';';
  for(let i=0;i<=s.length;i++){
    const c=s[i]??'\n';
    if(quoted){
      if(c==='"'&&s[i+1]==='"'){v+='"';i++;}
      else if(c==='"')quoted=false;else v+=c;
    } else if(c==='"'&&!v.trim()){quoted=true;v='';}
    else if(c===delimiter||c==='\n'||c==='\r'){
      row.push(v.trim());v='';
      if(c!==delimiter){if(row.some(Boolean))rows.push(row);row=[];}
    } else v+=c;
  }
  if(quoted)throw Error('CSV 引号未闭合。');
  return rows;
}
const names=['kernel','kernelname','kernelnamebase','kernelnamefull','opname','operatorname','kernelbasename','functionname','核函数','算子名称','name'];
const timings = /^(?:totalns|avgns|averagens|totalkerneldurationns|(?:total|avg|average|mean|elapsed|task|kernel|gpukernel|gpu|op)?(?:duration|time|elapsed)|gputimedurationsum|总耗时|耗时)(?:nsec|usec|msec|ns|us|ms|s|sec)?$/;
const unitTime={ns:.001,nsecond:.001,nsec:.001,nanosecond:.001,us:1,usecond:1,usec:1,microsecond:1,ms:1000,msecond:1000,msec:1000,millisecond:1000,s:1e6,sec:1e6,second:1e6};
function timeFactor(k,unit,defaultUnit) {
  const suffix=k.match(/(?:ns|us|ms|nsec|usec|msec|sec|s)$/)?.[0];
  return unitTime[norm(unit)]??unitTime[suffix]??unitTime[norm(defaultUnit)]??(k==='gputimedurationsum'?0.001:null);
}
function scale(value,unit,k) {
  let u=norm(unit).replace(/persecond$/,'s').replace(/second$/,'s');
  if(k==='bandwidth_gbs')return value*({bs:1e-9,bytes:1e-9,kbs:1e-6,kbytes:1e-6,mbs:1e-3,mbytes:1e-3,gbs:1,gbytes:1,tbs:1e3,tbytes:1e3}[u]??1);
  if(fields[k][1]==='B')return value*({kb:1e3,kbyte:1e3,mb:1e6,mbyte:1e6,gb:1e9,gbyte:1e9,kib:1024,mib:1048576,gib:1073741824}[u]??1);
  return value;
}
const asMap=o=>new Map(Object.entries(o).map(([k,v])=>[norm(k),v]));
function at(m,...keys){for(const k of keys)if(m.has(k)&&String(m.get(k)??'').trim()!=='')return m.get(k);}
function table(s,opt,info) {
  const data=parseCSV(s), keys=Object.keys(opt.map||{}).map(norm);
  const start=data.findIndex(r=>r.length>=2&&r.some(k=>names.includes(norm(k))||keys.includes(norm(k))));
  if(start<0)throw Error('未识别表头。请导出带内核名与耗时单位的 CSV，或使用字段映射。');
  let headers=data[start].map((k,i)=>k||'empty'+i);
  const cnperfStats = (opt.filename === 'KernelStatistics.csv' || platform(opt.platform) === 'cambricon') &&
    ['Ratio(%)','Total','Avg','Occurrence','Name'].every(h=>headers.includes(h));
  const units=new Map();
  let i=start+1;
  const u=data[i]||[];
  const nameidx=headers.findIndex(k=>names.includes(norm(k)));
  if(nameidx>=0&&!u[nameidx]&&u.some(v=>has(unitTime,norm(v))||v==='%')){
    headers.forEach((h,j)=>units.set(norm(h),u[j]));i++;
  }
  const long=headers.some(k=>norm(k)==='metricname');
  let rows=[], groups=new Map();
  for(;i<data.length;i++){
    let r=data[i];
    if(r.length===1||/^==|^\[.*\]$/.test(r[0])||r.every((v,j)=>v===headers[j]))continue;
    if(r.length!==headers.length){info.skipped++;continue;}
    const obj=Object.fromEntries(headers.map((k,i)=>[k,r[i]]));
    if(cnperfStats){
      if(obj.Name==='[total]')continue;
      rows.push([{platform:'cambricon',kernel:obj.Name,calls:obj.Occurrence,total_time_ns:obj.Total},units]);
      continue;
    }
    if(!long){rows.push([obj,units]);continue;}
    const m=asMap(obj),metric=at(m,'metricname'),name=at(m,...names);
    if(!metric||!name)continue;
    const id=JSON.stringify([at(m,'processid'),at(m,'device','deviceid'),at(m,'context'),at(m,'stream'),at(m,'id','launchid','kernelid'),name]);
    if(!groups.has(id))groups.set(id,[{kernel:name,device:at(m,'device','deviceid')},new Map()]);
    const [g,gu]=groups.get(id);
    if(aliases.has(norm(metric))||timings.test(norm(metric))||Object.hasOwn(opt.map||{},metric)){
      if(has(g,metric)&&timings.test(norm(metric))&&!at(m,'id','launchid','kernelid'))
        throw Error('长表重复出现耗时且缺少调用 ID，请先按调用整理。');
      g[metric]=at(m,'metricvalue','value');gu.set(norm(metric),at(m,'metricunit','unit'));
    }
  }
  return long?[...groups.values()]:rows;
}
function jsonRows(obj,opt,info) {
  const events=obj.traceEvents??(Array.isArray(obj)&&obj.some(e=>e?.ph)?obj:null);
  if(events){
    let out=[];
    for(const ev of events) {
      if(ev?.ph!=='X'||!ev.name)continue;
      const a=ev.args||{}, cat=String(ev.cat||''),label=cat+' '+(a['Task Type']||a['task_type']||'');
      const isKernel=opt.category?cat===opt.category:
        /kernel|ai_core|ai_vector_core|mix_aic|aicore/i.test(label)||Boolean(a['Kernel Name']||a['kernel_name']);
      if(!isKernel||/memcpy|memset|runtime|driver|launchkernel|cuda_api|cpu_op/i.test(label)){info.ignored++;continue;}
      out.push([{...a,kernel:a['Kernel Name']||a.kernel_name||ev.name,duration_us:ev.dur,
        device:a.device??a['Device Id']??a['device_id']??ev.pid,...mlu.traceFields(ev)},new Map()]);
    }
    return out;
  }
  const arr=Array.isArray(obj)?obj:obj.records||obj.kernels||obj.rows;
  if(!Array.isArray(arr))throw Error('请导出 JSON 记录数组或 Chrome Trace（traceEvents）。不直接读取专有报告。');
  return arr.filter(x=>x&&typeof x==='object').map(x=>[{platform:obj.platform,device:obj.device,...x},new Map()]);
}
function parse(text,opt={}) {
  const source=String(text).replace(/^\uFEFF/,'').trim();
  if(!source)throw Error('文件为空。');
  if(source.includes('\0'))throw Error('需要 UTF-8 文本。请先从厂商工具导出 CSV 或 JSON。');
  const info={skipped:0,ignored:0,invalid:0,noUnit:0,columns:new Set()};
  let pairs;
  if(/^(?:\{|\[\s*(?:\{|\]))/.test(source)){
    let obj;try{obj=JSON.parse(source);}catch(e){throw Error('JSON 格式有误：'+e.message);}
    pairs=jsonRows(obj,opt,info);
  } else pairs=table(source,opt,info);
  const rows=[], map=Object.entries(opt.map||{}).map(([from,to])=>[norm(from),norm(to)]);
  const chosen=opt.platform==='mlu'?'cambricon':opt.platform&&opt.platform!=='auto'?opt.platform:null;
  const auto=platform(opt.filename);
  for(const [raw,units] of pairs){
    const m=asMap(raw);
    for (const [from,to] of map)if(m.has(from)){let v=m.get(from);m.delete(from);m.set(to,v);}
    const name=String(at(m,...names)??'').trim();
    // The MUPTI adapter records launch geometry and device timestamps.
    if(m.has('gridx')&&m.has('blockx')&&m.has('correlation')&&m.has('durationns')){
      for(const [src,dst] of [['grid','gridblocks'],['block','workgroupsize']]){
        const dims=['x','y','z'].map(axis=>number(m.get(src+axis)));
        if(dims.every(x=>x>0))m.set(dst,dims.reduce((a,b)=>a*b,1));
      }
      if(number(m.get('regcount'))===0)m.delete('regcount');
      if(m.has('staticshared')&&m.has('dynamicshared'))m.set('sharedbytes',Number(m.get('staticshared'))+Number(m.get('dynamicshared')));
    }
    let duration=null,priority=0,missing=false;
    const calls=number(at(m,'calls','callcount','instances','count','numcalls','numkernelcalls')??1);
    if(['AI_CPU','DPU','CCU'].includes(at(m,'tasktype'))){info.ignored++;continue;}
    if(!name||!Number.isSafeInteger(calls)||calls<1){info.skipped++;continue;}
    const metrics={};
    for (const [key,orig] of m){
      let val=number(orig);
      if(val===null){if(aliases.has(key)&&orig&&!/^(?:n\/?a|nan|none|--|-|null)$/i.test(String(orig)))info.invalid++;continue;}
      if(timings.test(key)){
        let factor=timeFactor(key,units.get(key),opt.unit);
        if(!factor){missing=true;continue;}
        const total=key.startsWith('total')||key==='总耗时',priorityHere=total?3:key.startsWith('avg')?1:2;
        if(priorityHere>priority){duration=val*factor/(total?calls:1);priority=priorityHere;}
      }
      let k=aliases.get(key);
      if(!k)continue;
      let unit=units.get(key);
      if(k.endsWith('_pct')&&unit&&/byte|[ktmg]?b\s*\/|second/i.test(unit)){
        if(key==='dramthroughput'||key==='memorythroughput')k='bandwidth_gbs';
        else {info.invalid++;continue;}
      }
      if(k==='bandwidth_gbs'&&key==='drambytessumpersecond'&&!unit)unit='B/s';
      val=scale(val,unit,k);
      if(k.endsWith('_pct')&&key.endsWith('ratio')&&!String(orig).includes('%')&&unit!=='%')val*=100;
      if(!finite(val)||val<0||(k.endsWith('_pct')&&k!=='parallel_pct'&&val>100.0001)||
        (['peak_gbs','peak_gflops','serial_us','workers'].includes(k)&&!val)){info.invalid++;continue;}
      metrics[k]=val;info.columns.add(k);
    }
    if((!finite(duration)||duration<=0)&&!opt.countersOnly){
      info.skipped++;if(missing)info.noUnit++;continue;
    }
    if(opt.countersOnly&&!Object.keys(metrics).length){info.skipped++;continue;}
    let vendor=chosen||platform(at(m,'platform','vendor'));
    if(!chosen&&vendor==='generic'&&!at(m,'platform','vendor')){
      vendor=auto!=='generic'?auto:m.has('opname')&&m.has('taskdurationus')?'ascend':m.has('archvgpr')?'hygon':m.has('smthroughputavgpctofpeaksustainedelapsed')?'nvidia':'generic';
    }
    const device=at(m,'deviceid','gpuid','cardid','device');
    rows.push({name,vendor,device:String(device??'0'),deviceKnown:device!==undefined,calls,us:duration,
      source:String(at(m,'source','sourcelocation','sourcefile')??''),metrics});
  }
  if(!rows.length)throw Error(info.noUnit?'耗时列没有可识别的单位。请在导入时指定 ns、µs、ms 或 s。':'没有有效内核。请检查名称、正耗时列和单位，或指定 Trace 类别。纯计数器请作为补充指标导入。');
  return {rows,info:{...info,columns:[...info.columns]}};
}
// Explicit sidecar attachment only. Avoid matching multiple calls, devices,
// or architectures by accident. Never replace measured time with replay time.
function attach(base,side){
  let left=new Map(),right=new Map(),applied=0;
  for(const r of base) {if(!left.has(r.name))left.set(r.name,new Set());left.get(r.name).add(groupKey(r));}
  for(const r of side){
    if(right.has(r.name))throw Error('补充表需要每个内核名唯一。请先按设备、输入和调用聚合。');
    right.set(r.name,r);
  }
  const rows=base.map(r=>{
    const aux=right.get(r.name);
    if(!aux)return r;
    if(r.vendor==='cambricon'&&mlu.geometry.some(k=>finite(r.metrics[k])&&finite(aux.metrics[k])&&r.metrics[k]!==aux.metrics[k]))
      throw Error('MLU 启动维度或可见 Cluster 数不一致。');
    if(left.get(r.name).size>1|| (aux.vendor!=='generic'&&r.vendor!=='generic'&&aux.vendor!==r.vendor)
       ||(aux.deviceKnown&&r.deviceKnown&&aux.device!==r.device))throw Error('平台或设备不一致。请先分开导入。');
    applied++;return {...r,metrics:{...aux.metrics,...r.metrics}};
  });
  if(!applied)throw Error('找不到精确同名的内核，未合并。');
  return {rows,matched:[...right.keys()].filter(k=>left.has(k)).length,total:right.size};
}
const sum=(items,fn)=>items.reduce((n,x)=>n+fn(x),0);
const fmt=(x,d=2)=>finite(x)?x.toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:d}):'—';
function diagnose(g){
  const m=g.m,items=[];
  const add=(kind,title,why,advice)=>items.push({kind,title,why,advice});
  if(g.vendor==='cambricon')mlu.diagnose(m,add,fmt);
  if(m.grid_fill_pct<50)add('parallel','网格并行度不足','本次仅启动 '+fmt(m.grid_blocks,0)+' 个线程块。按 '+fmt(m.mp_count,0)+' 个 MP、每个最多 '+fmt(m.resident_blocks_limit,0)+' 个驻留块估算，网格仅覆盖并发容量的 '+fmt(m.grid_fill_pct,1)+'%。','在工作量不变且支持网格跨步循环时，增加独立线程块到 '+fmt(m.mp_count*m.resident_blocks_limit,0)+' 个并复测。该比例是静态上限估算。');
  if(m.stride_bytes>=128)add('memory','大步长访存','访问步长为 '+fmt(m.stride_bytes,0)+' B，跨行读写可能降低缓存行利用率。','按连续维度分配相邻线程，尝试 16×16 或 32×32 分块。对照有效带宽、缓存命中率与耗时。');
  if(m.mem_pct>=75)add('memory','显存带宽压力','显存带宽利用率 '+fmt(m.mem_pct,1)+'%。','优先减少读写总量，尝试分块复用、算子融合或消除临时数组。复测每次调用的实际读写字节。');
  if(m.memory_bound>1.1 || m.mte2_pct>60&&Math.max(m.mac_pct??0,m.vec_pct??0)<40&&(finite(m.mac_pct)||finite(m.vec_pct)))
    add('memory','搬运流水偏重',m.memory_bound>1.1?'搬运与计算之比为 '+fmt(m.memory_bound)+'。':'MTE2 流水占比 '+fmt(m.mte2_pct,1)+'%。','检查片上复用与连续搬运长度，尝试双缓冲重叠数据搬运与计算，复查流水空闲区间。');
  if(m.mem_pipe_pct>=75&&!(m.mem_pct>=75))add('memory','存储管线压力','存储子系统吞吐率 '+fmt(m.mem_pipe_pct,1)+'%，可能受缓存或管线限制。','结合 DRAM 带宽与 L1/L2 命中率检查受限层级，检查访存合并和对齐。');
  if(m.bank_conflicts>0)add('memory','共享内存冲突','平均每次调用报告 '+fmt(m.bank_conflicts,1)+' 次冲突。','调整共享内存布局或为行末增加填充，对照冲突量与总请求数。');
  if(m.balance_pct<80)add('parallel','负载不均','工作单元平均活跃时长仅为最长时长的 '+fmt(m.balance_pct,1)+'%。','按工作量而非等长区间切分任务。尝试动态分配，比较最慢分区耗时。');
  if(m.branch_pct<80)add('parallel','分支分化','分支效率为 '+fmt(m.branch_pct,1)+'%。','将执行相同分支的数据放到相邻线程，分离边界路径，复查分支效率。');
  if(m.stall_pct>=35||m.eligible_warps<1&&m.issue_pct<60)add('parallel','调度停顿',m.stall_pct>=35?'停顿周期比例 '+fmt(m.stall_pct,1)+'%。':'每调度器可发射 Warp 不足 1，发射活跃率偏低。','检查数据依赖、同步屏障和长延迟访存，尝试预取或增加独立指令。');
  if(m.compute_pct>=75)add('compute','计算吞吐较高','计算吞吐率为 '+fmt(m.compute_pct,1)+'%。','检查冗余计算和指令组合，在误差允许的前提下评估向量化或矩阵指令。');
  if(m.parallel_pct<70)add('parallel','并行扩展受限','并行效率为 '+fmt(m.parallel_pct,1)+'%。','对照单线程与多线程耗时，检查任务粒度、同步开销和共享带宽。');
  if(m.occupancy_pct<45)add('parallel','占用率偏低','实际占用率 '+fmt(m.occupancy_pct,1)+'%，单凭占用率不能判断执行效率。','核对寄存器用量、共享内存与工作组规模。改变分块后同时检查发射活跃率和耗时。');
  if(m.l2_pct<50)add('memory','L2 复用偏低','L2 命中率为 '+fmt(m.l2_pct,1)+'%。流式访问时低命中可能符合预期。','有重复读取时可缩小工作集或重排循环，检查显存实际流量。');
  if(m.wave_size>0&&m.workgroup_size>0&&m.workgroup_size%m.wave_size!==0)add('parallel','末尾 Wave 未满','工作组 '+fmt(m.workgroup_size,0)+' 线程，Wave 宽度 '+fmt(m.wave_size,0)+'。','测试 Wave 宽度整数倍的工作组，并检查尾部掩码和寄存器压力。');
  if(!items.length&&g.cv>0.2)add('timing','运行波动','单次耗时变异系数 '+fmt(g.cv*100,1)+'%。','排除初始化、频率变化或输入形状差异，预热后按相同规模重复测量。');
  if(!items.length){
    const rich=Object.keys(m).some(k=>k.endsWith('_pct')||k==='physical_gbs');
    add('neutral',rich?'未见明显异常':'仅有基础数据',rich?'已有指标未触发诊断阈值，仍可能有未采集的限制因素。':'目前无法判断计算、访存或并行瓶颈。',rich?'用同一输入比较不同实现，优先优化累计耗时占比高的内核。':'补充实际读写量、带宽、缓存命中率或调度指标，再分析原因。');
  }
  return items;
}
function roof(m,peakB=m.peak_gbs,peakF=m.peak_gflops){
  if(!(peakB>0&&peakF>0&&m.intensity>0&&m.gflops>0))return null;
  const limit=Math.min(peakF,m.intensity*peakB);
  return {limit,pct:m.gflops/limit*100,ridge:peakF/peakB,side:m.intensity<peakF/peakB?'带宽侧':'计算侧'};
}
function groupKey(row) {
  const parts=[row.vendor,row.device,row.name];
  if(row.vendor==='cambricon')parts.push(...mlu.geometry.map(k=>row.metrics[k]));
  return JSON.stringify(parts);
}
function analyze(rows) {
  if(!rows.length)throw Error('无可分析记录。');
  const groups=new Map();
  for (const x of rows){
    const key=groupKey(x);
    if(!groups.has(key))groups.set(key,{key,name:x.name,vendor:x.vendor,device:x.device,source:x.source,data:[],us:0,calls:0});
    const g=groups.get(key);
    g.data.push(x);g.us+=x.calls*x.us;g.calls+=x.calls;
    if(g.source!==x.source)g.source='';
  }
  const list=Array.from(groups.values()).sort((a,b)=>b.us-a.us);
  const us=sum(list,x=>x.us);
  if(!finite(us)||us<=0)throw Error('总耗时无效。');
  let cum=0;
  for(const [i,g] of list.entries()){
    g.avg=g.us/g.calls;g.rank=i+1;g.share=g.us/us*100;g.hot=cum<80;cum+=g.share;g.cumulative=cum;
    const m=g.m={},data=g.data;
    if(data.every(x=>x.calls===1)){
      const times=data.map(x=>x.us).sort((a,b)=>a-b);
      g.p95=times[Math.ceil(.95*times.length)-1];
      g.cv=Math.sqrt(sum(data,x=>(x.us-g.avg)**2)/data.length)/g.avg;
    }
    g.incomplete=[];
    for (const k of Object.keys(fields)){
      const valid=data.filter(x=>finite(x.metrics[k]));
      if(!valid.length)continue;
      if(valid.length!==data.length){g.incomplete.push(k);continue;}
      if(valid.every(x=>x.metrics[k]===valid[0].metrics[k])){m[k]=valid[0].metrics[k];continue;}
      if(k.startsWith('peak_')||['workers','grid_blocks','mp_count','workgroup_size','resident_blocks_limit','theoretical_occupancy_pct'].includes(k))continue;
      const byTime=k.endsWith('_pct')||k.endsWith('_gbs')||k==='memory_bound';
      m[k]=sum(valid,x=>x.metrics[k]*x.calls*(byTime?x.us:1))/(byTime?g.us:g.calls);
    }
    if(g.vendor==='cambricon')mlu.derive(m,g.avg);
    if(finite(m.read_bytes)&&finite(m.write_bytes))m.dram_bytes??=m.read_bytes+m.write_bytes;
    if(finite(m.logical_read_bytes)&&finite(m.logical_write_bytes))m.logical_bytes=m.logical_read_bytes+m.logical_write_bytes;
    if(finite(m.dram_bytes))m.physical_gbs=m.dram_bytes/g.avg/1000;
    else if(finite(m.bandwidth_gbs))m.physical_gbs=m.bandwidth_gbs;
    else if(finite(m.main_read_gbs)&&finite(m.main_write_gbs))m.physical_gbs=m.main_read_gbs+m.main_write_gbs;
    if(finite(m.logical_bytes))m.effective_gbs=m.logical_bytes/g.avg/1000;
    if(finite(m.physical_gbs)&&m.peak_gbs>0)m.mem_pct??=m.physical_gbs/m.peak_gbs*100;
    if(finite(m.flops)){
      m.gflops=m.flops/g.avg/1000;
      if(m.dram_bytes>0)m.intensity=m.flops/m.dram_bytes;
    }
    if(m.grid_blocks>0&&m.mp_count>0&&m.resident_blocks_limit>0)
      m.grid_fill_pct=100*Math.min(1,m.grid_blocks/(m.mp_count*m.resident_blocks_limit));
    if(m.single_block_us>0&&m.grid_blocks>0){
      m.block_speedup=m.single_block_us/g.avg;
      m.block_scaling_pct=100*m.block_speedup/m.grid_blocks;
    }
    if(m.serial_us>0&&m.workers>=1){
      m.speedup=m.serial_us/g.avg;
      m.parallel_pct??=100*m.speedup/m.workers;
    }
    const model = roof(m);
    if (model) g.roofline = model;
    g.findings=diagnose(g);
    delete g.data;
  }
  const top=list.filter(g=>g.hot);
  return {list,us,calls:sum(list,x=>x.calls),hotCount:top.length,hotShare:sum(top,x=>x.share)};
}
function compare(base,other) {
  // Automatic matching only for names that are unique in each selected dataset.
  function unique(profile){
    const out=new Map();
    for(const g of profile.list)out.set(g.name,out.has(g.name)?null:g);
    return out;
  }
  const a=unique(base), b=unique(other), result=[];
  for(const [name,left] of a){
    let right=b.get(name);
    if(!left||!right)continue;
    const row={name,left,right,speedup:left.avg/right.avg,delta:(right.avg/left.avg-1)*100};
    if(left.vendor==='cambricon'&&right.vendor==='cambricon'&&left.device===right.device&&
       left.m.mlu_visible_clusters>0&&left.m.mlu_visible_clusters===right.m.mlu_visible_clusters&&
       right.m.mlu_tasks>left.m.mlu_tasks){
      row.task_scaling_pct=100*row.speedup*left.m.mlu_tasks/right.m.mlu_tasks;
    }
    result.push(row);
  }
  return result;
}
function markdown(p,title) {
  const escape=x=>String(x).replace(/[\n\r]/g,' ').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\|/g,'&#124;').replace(/([\\\x60*\[\]])/g,'\\$1');
  const text=['# KernScope · '+escape(title),'',
    '累计 '+fmt(p.us/1000)+' ms，'+p.list.length+' 个内核，'+p.calls+' 次调用。占比分母为内核累计耗时，包含并发重叠。',
    '','|内核|平台 / 设备|次数|累计 ms|占比|平均 µs|诊断|','|---|---|---:|---:|---:|---:|---|'];
  for(const g of p.list)text.push('|'+[escape(g.name),vendors[g.vendor]+' / '+escape(g.device),g.calls,fmt(g.us/1000,4),fmt(g.share)+'%',fmt(g.avg,3),g.findings[0].title].join('|')+'|');
  if (p.comparison) {
    text.push('', '## 对比 · ' + escape(p.comparisonFile), '');
    if (!p.comparison.length) text.push('两组数据中没有可唯一匹配的同名内核。');
    else {
      text.push('|内核|基线均值 µs|对照均值 µs|耗时变化|加速比|', '|---|---:|---:|---:|---:|');
      for (const r of p.comparison) {
        text.push([ '', escape(r.kernel), fmt(r.base_us, 3), fmt(r.other_us, 3),
          fmt(r.change_pct) + '%', fmt(r.speedup) + '×', '' ].join('|'));
      }
      for(const r of p.comparison.filter(r=>finite(r.task_scaling_pct))){
        text.push('',escape(r.kernel)+' 的任务扩展效率为 '+fmt(r.task_scaling_pct)+'%（假设两次工作量相同）。');
      }
    }
  }
  for(const g of p.list){
    text.push('','## '+escape(g.name)+' · '+escape(g.device),'');
    if(g.source)text.push('位置 '+escape(g.source),'');
    if (finite(g.p95)) text.push('P95 ' + fmt(g.p95, 3) + ' µs，变异系数 ' + fmt(g.cv * 100) + '%。', '');
    if (g.roofline) {
      const {limit, pct, side} = g.roofline;
      text.push('Roofline 上限 ' + fmt(limit) + ' GFLOP/s，实测达到上限的 ' + fmt(pct) + '%（' +
        (pct > 100 ? '请核对峰值和流量' : side) + '）。', '');
    }
    for(const f of g.findings)text.push('- **'+f.title+'**　'+f.why+' '+f.advice);
    text.push('',Object.entries(g.m).map(([k,v])=>labels[k][0]+' '+fmt(v,3)+' '+labels[k][1]).join(' · '));
    if(g.incomplete.length)text.push('部分调用缺失，已排除 '+g.incomplete.join(', '));
  }
  return text.concat(['','诊断为启发式线索，需复测。有效带宽来自算法逻辑字节，显存带宽来自物理流量或显式带宽数据。占用率与并行效率分别统计。']).join('\n');
}
module.exports = {parse,parseCSV,analyze,attach,compare,roof,fmt,fields,labels,vendors,markdown,platform};
