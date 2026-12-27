'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const K=require('../src/engine');
const input=(filename,opts={})=>K.parse(fs.readFileSync(path.join(__dirname,'fixtures',filename),'utf8'),{filename,...opts});
const first=(filename,aux=null)=>{
  const rows=input(filename).rows;
  return K.analyze(aux?K.attach(rows,input(aux,{countersOnly:true}).rows).rows:rows).list[0];
};
test('昇腾：只计设备核，比例转百分数，时间单位 µs',()=>{
 const a=first('op_summary_demo.csv');
 assert.equal(a.vendor,'ascend');assert.equal(a.us,18.5);assert.equal(a.m.mte2_pct,74);assert.equal(a.findings[0].kind,'memory');
});
test('沐曦：Trace 过滤与独立计数器',()=>{
 const a=first('mcTracer_demo.json','mcProfiler_metrics.csv');
 assert.equal(a.vendor,'metax');assert.equal(a.us,24);assert.equal(a.m.l2_pct,42);assert.equal(a.m.issue_pct,18);
});
test('寒武纪：按内核合并带宽与负载',()=>{
 const a=first('cnperf_timechart.json','cnperf_pmu.csv');
 assert.equal(a.vendor,'cambricon');assert.equal(a.m.physical_gbs,30);assert.equal(a.findings[0].kind,'parallel');
});
test('海光：trace 时间与 PMC 指标',()=>{
 const a=first('hipprof_stats.csv','hipprof_pmc.csv');
 assert.equal(a.vendor,'hygon');assert.equal(a.calls,4);assert.equal(a.avg,10);assert.equal(a.m.wave_size,64);assert.equal(a.m.bank_conflicts,12);
});
test('摩尔线程：长表按 ID，耗时加权',()=>{
 const a=first('mcu_details.csv');assert.equal(a.vendor,'mthreads');assert.equal(a.avg,40);
 assert.equal(a.calls,2);assert.equal(a.m.compute_pct,83);assert.equal(a.m.l1_pct,57.25);
});
test('NVIDIA：多行单位表头、千分位和模板核名',()=>{
 const a=first('ncu_raw.csv');assert.equal(a.name,'dot<float, 8>');assert.equal(a.avg,20);assert.equal(a.m.physical_gbs,6);assert.equal(a.m.mem_pct,85);assert.equal(a.m.occupancy_pct,52);
});
test('Nsight Systems：分母与聚合，禁止伪造 P95 和硬件诊断',()=>{
 const a=K.analyze(input('nsys_summary.csv').rows);assert.equal(a.us,100);assert.equal(a.hotCount,1);assert.equal(a.list[0].p95,undefined);assert.equal(a.list[0].findings[0].kind,'neutral');
});
test('Roofline 使用实际字节，不使用逻辑带宽',()=>{
 const r=K.analyze(input('roofline.csv').rows);
 assert.equal(K.roof(r.list[0].m).limit,100);assert.equal(K.roof(r.list[1].m).pct,75);
 const g=K.analyze(K.parse('kernel,duration_ms,logical_read_bytes,logical_write_bytes,flops\na,1,1000000,0,10').rows).list[0];
 assert.equal(g.m.effective_gbs,1);assert.equal(g.m.physical_gbs,undefined);assert.equal(K.roof(g.m,1,1),null);
});
test('不以占用率冒充并行效率，拒绝缺失值',()=>{
 const a=K.analyze(K.parse('kernel,duration_ns,occupancy_pct,mem_pct\nx,1500,17,90\nx,500,25,').rows).list[0];
 assert.equal(a.m.occupancy_pct,19);assert.equal(a.m.parallel_pct,undefined);assert.equal(a.m.mem_pct,undefined);
 assert.deepEqual(a.incomplete,['mem_pct']);
});
test('处理 BOM、TSV、映射、单位与非法值',()=>{
 const a=K.parse('\uFEFF名字\t延时\t效率\na\t2\t112\nb\t-3\t90',{unit:'ms',map:{名字:'kernel',延时:'Duration',效率:'mem_pct'}});
 assert.equal(a.rows[0].us,2000);assert.equal(a.info.invalid,1);assert.equal(a.info.skipped,1);
 assert.throws(()=>K.parse('kernel,duration\na,3'),/单位/);assert.throws(()=>K.parse('kernel,duration_us\na,0'));
});
test('多设备不串核，重复计数器拒绝合并',()=>{
 const r=K.parse('kernel,device,duration_us\na,0,200\na,1,100').rows;
 assert.equal(K.analyze(r).list.length,2);assert.throws(()=>K.attach(r,[r[0]]));assert.throws(()=>K.attach([r[1]],[r[0]]));assert.throws(()=>K.attach([r[0]],r));
});
test('实测样本的并行效率、波动和运行对比',()=>{
 const a=K.analyze(input('../../examples/baseline.csv').rows),b=K.analyze(input('../../examples/tuned.csv').rows);
 assert.equal(a.calls,63);assert.equal(a.list.length,7);assert.ok(a.list[0].p95>=a.list[0].avg);
 assert.ok(Math.abs(a.list[0].m.parallel_pct-100*a.list[0].m.serial_us/a.list[0].avg/4)<1e-8);
 assert.equal(K.compare(a,b).length,7);assert.ok(K.markdown(a,'test').includes('matrix_transpose'));
});
test('自定义 Trace 类别与过滤',()=>{
 const arr=[{ph:'X',name:'A',cat:'mlu_task',dur:1},{ph:'X',name:'B',cat:'cpu_op',dur:90}];
 assert.equal(K.parse(JSON.stringify(arr),{category:'mlu_task'}).rows[0].us,1);
});
test('主存分向带宽保持独立；不把 AIC 和 AIV 直接相加',()=>{
 const m=K.analyze(K.parse('Op Name,Task Duration(us),aic_main_mem_read_bw(GB/s),aiv_main_mem_read_bw(GB/s)\nf,15,250,33').rows).list[0].m;
 assert.equal(m.aic_read_gbs,250);assert.equal(m.aiv_read_gbs,33);assert.equal(m.physical_gbs,undefined);
});
test('没有平台名时兼容原始计时与映射，保留 C++ 符号',()=>{
 const p=K.analyze(K.parse('Name,Duration (us)\n"foo<float, 4>",1').rows);
 assert.match(K.markdown(p,'t'),/foo&lt;float, 4&gt;/);
});
test('不把字节每秒错当成吞吐百分比',()=>{
 const m=K.analyze(K.parse('ID,Kernel Name,Metric Name,Metric Unit,Metric Value\n1,test,Duration,usecond,35\n1,test,Memory Throughput,Gbyte/second,56').rows).list[0].m;
 assert.equal(m.physical_gbs,56);assert.equal(m.mem_pipe_pct,undefined);
});
test('S5000 真机：重算全部 591 条 MUPTI 时间戳，无漏读',()=>{
  for(const i of [1,2,3]){
    const r=input('../../s5000/raw/run'+i+'/trace/activity.csv');
    assert.equal(r.rows.length,197);assert.equal(r.info.skipped,0);
    assert.equal(r.rows[0].metrics.workgroup_size,256);
    assert.equal(r.rows[0].metrics.grid_blocks,16384);
    assert.equal(r.rows[0].metrics.reg_count,undefined);
    assert.equal(r.rows[1].metrics.shared_bytes,4236);
    const table=K.parseCSV(fs.readFileSync(path.join(__dirname,'../s5000/raw/run'+i+'/trace/activity.csv'),'utf8'));
    for(const [j,row] of table.slice(1).entries()){
      assert.ok(Math.abs(r.rows[j].us-Number(BigInt(row[5])-BigInt(row[4]))/1000)<1e-8);
    }
  }
});
test('S5000 实测：每个内核各 63 次，不能误报真实硬件带宽与实测占用率',()=>{
  const ref=JSON.parse(fs.readFileSync(path.join(__dirname,'../s5000/profiles/summary.json')));
  assert.equal(ref.activity_records,591);assert.equal(ref.independent_samples,441);
  for(const key of Object.keys(ref.profiles)){
    const p=K.analyze(input('../../s5000/profiles/'+key+'.csv').rows);
    assert.equal(p.calls,315);assert.equal(p.list.length,5);
    for(const g of p.list){
      assert.equal(g.vendor,'mthreads');
      const r=ref.profiles[key][g.name];
      assert.ok(Math.abs(g.avg-r.mean_us)<1e-8);
      assert.ok(Math.abs(g.p95-r.p95_us)<1e-8);
      assert.ok(Math.abs(g.m.effective_gbs-r.effective_gbs)<1e-8);
      assert.equal(g.m.occupancy_pct,undefined);assert.equal(g.m.physical_gbs,undefined);
      assert.equal(K.roof(g.m,1600,30000),null);
    }
  }
});
test('S5000 实测：诊断命中两处改动，使用独立 Event 结果复核',()=>{
  for(const m of ['mupti','event']){
    const get=v=>K.analyze(input('../../s5000/profiles/'+m+'-'+v+'.csv').rows);
    const comparisons=K.compare(get('base'),get('tuned'));
    const grid=comparisons.find(c=>c.name==='grid_axpy'),trans=comparisons.find(c=>c.name==='matrix_transpose');
    assert.equal(grid.left.findings[0].title,'网格并行度不足');
    assert.equal(trans.left.findings[0].title,'大步长访存');
    assert.ok(Math.abs(grid.left.m.grid_fill_pct-100/12)<1e-9);
    assert.equal(grid.right.m.grid_fill_pct,100);
    assert.ok(grid.speedup>3&&trans.speedup>1.7);
    assert.ok(grid.left.m.block_scaling_pct>85&&grid.left.m.block_scaling_pct<100);
    assert.equal(comparisons.filter(c=>c.speedup===1).length,3);
  }
});
test('MLU timechart 按设备和启动维度分组，跳过提交和拷贝事件',()=>{
 const launch={pid:'MLU2 task[Async]',cat:'kernel',ph:'X',name:'dot',dur:2,
   args:{dimx:4,dimy:8,dimz:1,visible_cluster:'8/8 (0xff)'}};
 const events=[launch,{...launch,pid:'MLU0 task[Async]'},{...launch,args:{...launch.args,dimy:1}},
   {...launch,ph:'f'},{...launch,cat:'runtime'},{...launch,cat:'memcpy'}];
 const parsed=K.parse(JSON.stringify({traceEvents:events}));
 const stats=K.analyze(parsed.rows);
 assert.equal(stats.calls,3);
 assert.deepEqual(stats.list.map(g=>[g.vendor,g.device,g.m.mlu_tasks]),
   [['cambricon','2',32],['cambricon','0',32],['cambricon','2',4]]);
 assert.equal(stats.list[0].m.mlu_visible_clusters,8);
 assert.throws(()=>K.attach([parsed.rows[0]],[parsed.rows[2]]),/维度/);
 assert.equal(K.compare(stats,stats).length,0);
});
test('MLU 原生 KernelStatistics 总时间为纳秒，汇总行不重复统计',()=>{
 const csv='Ratio(%),Total,StdDev,Avg,Min,Max,Pct90,Occurrence,Name\n100,5000,0,2500,2500,2500,2500,2,"a<b,c>"\n100.00 %,5000,N/A,N/A,N/A,N/A,N/A,2,[total]';
 const stats=K.analyze(K.parse(csv,{filename:'KernelStatistics.csv'}).rows);
 assert.equal(stats.calls,2);assert.equal(stats.us,5);
 assert.equal(stats.list[0].avg,2.5);assert.equal(stats.list[0].vendor,'cambricon');
 assert.equal(stats.list[0].p95,undefined);
});
test('MLU LLC 以请求量加权，缺失或零次访问不计算命中率',()=>{
 const header='kernel,duration_us,mlu_llc_hits,mlu_llc_misses\n';
 const parse=rows=>K.analyze(K.parse(header+rows,{platform:'mlu'}).rows).list[0];
 const g=parse('a,1,10,0\na,1,0,90');
 assert.equal(g.m.mlu_llc_hit_pct,10);
 assert.ok(g.findings.some(f=>f.title.includes('LLC')));
 assert.equal(parse('a,1,0,0').m.mlu_llc_hit_pct,undefined);
 assert.equal(parse('a,1,1,2\na,2,0,').m.mlu_llc_hit_pct,undefined);
});
test('MLU590 实测：任务扩展和 PMU 使用独立采集',()=>{
 const profile=name=>K.analyze(input('../../mlu/profiles/'+name).rows);
 const a=profile('tasks-4.json'), b=profile('tasks-32.json');
 const [comparison]=K.compare(a,b);
 assert.equal(a.calls,10);assert.equal(b.calls,10);
 assert.equal(comparison.speedup.toFixed(2),'6.19');
 assert.equal(comparison.task_scaling_pct.toFixed(2),'77.32');
 assert.equal(a.list[0].m.mlu_alu_cycles,undefined);
 const baseline=profile('pmu-4.csv').list[0], tuned=profile('pmu-32.csv').list[0];
 assert.equal(baseline.m.mlu_cluster_balance_pct,12.5);
 assert.equal(baseline.findings[0].kind,'parallel');
 assert.equal(tuned.m.mlu_cluster_gbs.toFixed(2),'970.28');
 assert.equal(tuned.m.mlu_cluster_balance_pct,100);
 assert.equal(tuned.m.mlu_alu_balance_pct.toFixed(3),'99.999');
 assert.equal(tuned.m.physical_gbs,undefined);
});

test('报告区分可比较指标与跨设备耗时，并保留两侧 P95',()=>{
 const {comparison}=require('../src/report');
 const load=(device,duration,stride)=>K.analyze(K.parse(JSON.stringify([
   {platform:'mthreads',device,kernel:'x|y',duration_us:duration,stride_bytes:stride}
 ])).rows);
 const base=load(0,3,256), other=load(0,2,4);
 const [same]=K.compare(base,other).map(comparison);
 assert.deepEqual(same.metrics.stride_bytes,{base:256,other:4});
 assert.deepEqual([same.base_p95_us,same.other_p95_us],[3,2]);
 const [cross]=K.compare(base,load(1,2,4)).map(comparison);
 assert.deepEqual(cross.metrics,{});
 const md=K.markdown({...base,comparison:[same],comparisonFile:'tuned'},'run');
 assert.match(md,/x&#124;y/);
 assert.match(md,/访问步长\|B\|256\|4/);
 assert.match(md,/3\.000 \/ 2\.000/);
});
test('汇总表只报告已有证据，缺少访存和并行数据时明确留空',()=>{
 const profile=K.analyze(input('nsys_summary.csv').rows);
 const md=K.markdown(profile,'summary');
 assert.match(md,/缺少访存证据/);
 assert.match(md,/缺少并行指标/);
 assert.match(md,/\|foo\|4\|0\.0800\|80\.00%\|20\.000\|—\|/);
 assert.doesNotMatch(md,/实际占用率/);
});
