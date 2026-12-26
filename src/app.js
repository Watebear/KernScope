'use strict';
const $=s=>document.querySelector(s), fmt=KS.fmt, valid=Number.isFinite;
const esc=x=>String(x??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
const paths={
 upload:'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6',download:'M12 3v13m-5-5 5 5 5-5M4 14v6h16v-6',
 search:'M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 5 6',
 time:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2',
 layers:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
 target:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0m-5 0a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
 pulse:'M2 12h5l3-9 4 18 3-9h5',bolt:'M13 2 4 14h7l-1 8 10-13h-8z',close:'M5 5l14 14M19 5 5 19',
 right:'M8 5l7 7-7 7',plus:'M12 4v16M4 12h16'
};
const icon=(name,size=16)=>'<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>';
for(const x of document.querySelectorAll('[data-icon]'))x.innerHTML=icon(x.dataset.icon);
const pages=['热点分析','运行对比','Roofline','接入指南'];
const initial=JSON.parse($('#data').textContent);
const runs=initial.map(x=>({...x,...KS.parse(x.text,x.options||{})}));
let state={run:0,device:'',page:0,selected:0,tab:0,sort:'us',desc:true,query:'',hot:false,other:1,limit:100};
let profile,allRows,run,timeout;
function notify(msg){$('#toast').textContent=msg;clearTimeout(timeout);timeout=setTimeout(()=>$('#toast').textContent='',3800);}
function options(items,value){return items.map(([k,v])=>'<option value="'+esc(k)+'" '+(String(k)===String(value)?'selected':'')+'>'+esc(v)+'</option>').join('');}
function button(act,text,cl='',ic=''){return '<button class="'+cl+'" data-action="'+act+'">'+(ic?icon(ic):'')+text+'</button>';}
function dl(name,value,type='text/plain;charset=utf-8'){
  let url=URL.createObjectURL(new Blob([value],{type})),a=document.createElement('a');
  a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
const tag=(s,cl='')=>'<span class="tag '+cl+'">'+esc(s)+'</span>';
const metric=(s,v)=>'<div class="metric"><span>'+esc(s)+'</span><strong>'+esc(v)+'</strong></div>';
const deviceKey=r=>r.vendor+' · '+r.device;
const runOptions=()=>runs.map((r,i)=>[i,r.title]);
function resetRun(i){
  Object.assign(state,{run:i,other:i===0?1:0,device:'',selected:0,tab:0,query:'',hot:false,limit:100,sort:'us',desc:true});
}
function render(){
  run=runs[state.run];
  allRows=run.rows.filter(r=>!state.device||deviceKey(r)===state.device);
  profile=KS.analyze(allRows);
  $('#nav').innerHTML=pages.map((s,i)=>button('page'+i,s,state.page===i?'active':'')).join('');
  const vendors=[...new Set(allRows.map(r=>KS.vendors[r.vendor]))].join(' / ');
  const devices=Array.from(new Map(run.rows.map(r=>[deviceKey(r),KS.vendors[r.vendor]+' · '+r.device])));
  const deviceSelect=devices.length>1?'<select id="device" aria-label="设备">'+options([['','全部设备'],...devices],state.device)+'</select>':'';
  let warnings=[];
  if(run.info.skipped)warnings.push('跳过 '+run.info.skipped+' 条无效记录');
  if(run.info.noUnit)warnings.push('有 '+run.info.noUnit+' 条耗时缺少单位');
  if(run.info.invalid)warnings.push('忽略 '+run.info.invalid+' 个超范围指标');
  if(run.info.ignored)warnings.push('过滤 '+run.info.ignored+' 个非目标 Trace 事件');
  if(run.joined)warnings.push('已补充同名内核的计数器；未覆盖原始耗时');
  $('#context').innerHTML='<div class="title"><div><div class="row"><h1>'+['内核性能总览','运行对比','Roofline 分析','接入指南'][state.page]+'</h1>'+
    (state.page===3?'':tag(vendors,'set')+tag(run.series?'S5000 实机验证':run.sample?'实测示例':'本地报告','ok'))+'</div><div class="sub">'+
    (state.page===3?'选择平台，导出可读的内核数据。':esc(run.note||run.title))+'</div></div><div class="actions">'+
    (state.page===3?button('template','下载 CSV 模板','','download'):
      '<select id="run" aria-label="当前数据集">'+options(runOptions(),state.run)+'</select>'+deviceSelect+button('export','导出报告','','download'))+
    '</div></div>'+(warnings.length&&state.page!==3?'<div class="banner">'+esc(warnings.join(' · '))+'</div>':'');
  [overview,comparison,roofline,guide][state.page]();
}
function overview(){
  const p=profile;
  const kpi=(ic,label,value,unit,desc)=>'<div class="kpi"><div>'+icon(ic,17)+label+'</div><div class="big">'+value+'<em>'+unit+'</em></div><small>'+desc+'</small></div>';
  let px=p.list.filter(g=>g.findings[0].kind!=='neutral');
  const par=p.list.filter(g=>valid(g.m.parallel_pct));
  const total=par.reduce((s,g)=>s+g.us,0);
  let value=par.reduce((s,g)=>s+g.us*g.m.parallel_pct,0)/total;
  $('#content').innerHTML='<div class="summary panel">'+
    kpi('time','内核累计耗时',fmt(p.us/1000,p.us<100?4:2),'ms','含并发重叠时间')+
    kpi('layers','内核数量',p.list.length,'个',fmt(p.calls,0)+' 次调用')+
    kpi('target','热点耗时占比',fmt(p.hotShare,1),'%','前 '+p.hotCount+' 个内核累计')+
    (par.length?kpi('pulse','加权并行效率',fmt(value,1),'%', '按耗时加权 · 覆盖 '+par.length+' 个内核'):kpi('pulse','待排查内核',px.length,'个','依据已采集的指标'))+'</div>'+
    '<div class="layout"><section class="panel master"><div class="masterhead"><div class="row"><h2>内核热点</h2>'+button('hot','仅看热点',state.hot?'tag ok':'tag')+'</div>'+
    '<label class="search">'+icon('search')+'<input type="search" id="query" placeholder="搜索内核" aria-label="搜索内核" value="'+esc(state.query)+'"></label></div><div id="table"></div></section><aside class="panel" id="detail"></aside></div>';
  tableView();detail();
}
function tableView(){
  let list=profile.list.filter(g=>(!state.hot||g.hot)&&g.name.toLowerCase().includes(state.query.toLowerCase()));
  list.sort((a,b)=>(state.desc?1:-1)*(b[state.sort]-a[state.sort]));
  const th=(k,v,cl='')=>'<th class="'+cl+'">'+button('sort-'+k,v+(state.sort===k?state.desc?' ↓':' ↑':''),state.sort===k?'active':'')+'</th>';
  let t='<div class="scroll"><table><thead><tr><th>内核名称</th>'+th('calls','调用','opt')+th('us','累计 ms')+th('avg','均值 µs')+th('share','耗时占比')+'</tr></thead><tbody>';
  const many=new Set(profile.list.map(deviceKey)).size>1;
  t+=list.slice(0,state.limit).map(g=>'<tr data-key="'+(g.rank-1)+'" class="'+(g.hot?'highlight ':'')+(g.rank-1===state.selected?'sel':'')+'"><td><div class="row" style="flex-wrap:nowrap;gap:7px"><span class="rk">'+String(g.rank).padStart(2,'0')+'</span><div><button class="kernel" title="'+esc(g.name)+'">'+esc(g.name)+'</button>'+(many?'<small>'+esc(deviceKey(g))+'</small>':'')+
    '</div></div></td><td class="opt">'+fmt(g.calls,0)+'</td><td>'+fmt(g.us/1000,g.us<10?4:2)+'</td><td>'+fmt(g.avg,g.avg<1?3:1)+'</td><td><div class="share"><div class="track"><i style="width:'+Math.max(g.share,1)+'%"></i></div><em>'+fmt(g.share,1)+'%</em></div></td></tr>').join('');
  t+='</tbody></table></div>'+(list.length?'':'<div class="empty">没有匹配的内核</div>')+(list.length>state.limit?button('more','载入更多','plain'):'')+
    '<div class="legend"><span><i></i>累计至 80% 的热点</span><span class="rest"><i></i>其他内核</span><small class="note">共 '+list.length+' 个内核</small></div>';
  $('#table').innerHTML=t;
  if(list.length&&!list.some(g=>g.rank===state.selected+1)){state.selected=list[0].rank-1;tableView();detail();}
}
const sets=[
  ['effective_gbs','physical_gbs','grid_blocks','parallel_pct','occupancy_pct','compute_pct','balance_pct'],
  ['read_bytes','write_bytes','main_read_gbs','main_write_gbs','aic_read_gbs','aic_write_gbs','aiv_read_gbs','aiv_write_gbs','dram_bytes','physical_gbs','peak_gbs','mem_pct','mem_pipe_pct','l1_pct','l2_pct','bank_conflicts','mte2_pct','mte3_pct','memory_bound','logical_read_bytes','logical_write_bytes','logical_bytes','stride_bytes','effective_gbs'],
  ['grid_blocks','mp_count','resident_blocks_limit','grid_fill_pct','single_block_us','block_speedup','block_scaling_pct','theoretical_occupancy_pct','parallel_pct','speedup','workers','serial_us','balance_pct','occupancy_pct','active_pct','eligible_warps','issue_pct','stall_pct','branch_pct','compute_pct','mac_pct','vec_pct','wave_size','workgroup_size','vgpr','sgpr','reg_count','shared_bytes']
];
function metrics(g,idx){
  let out='';
  for (const k of sets[idx]||Object.keys(g.m)){
    const v=g.m[k];if(!valid(v))continue;
    let [label,unit]=KS.labels[k];
    const digits=unit==='B'||(Number.isInteger(v)&&unit!=='%')?0:v!==0&&v<.01?5:2;
    out+=metric(label,fmt(v,digits)+' '+unit);
  }
  return out;
}
function detail(){
  const g=profile.list[state.selected]||profile.list[0],m=g.m,tab=state.tab;
  let ds='<div class="detail-title"><div class="between"><span class="eyebrow">内核详情　/　#'+String(g.rank).padStart(2,'0')+'</span>'+tag(g.findings[0].title,g.findings[0].kind)+'</div><div class="mono">'+esc(g.name)+'</div>'+
    '<small class="break">'+esc(KS.vendors[g.vendor])+' · '+esc(g.device==='CPU'?m.workers?m.workers+' 线程':'CPU':g.device)+'　 /　'+fmt(g.calls,0)+' 次调用　 /　占比 '+fmt(g.share,1)+'%</small></div>'+
    '<div class="tabs">'+['瓶颈诊断','访存分析','并行效率','全部指标'].map((v,i)=>button('tab'+i,v,tab===i?'active':'')).join('')+'</div><div class="inner">';
  const evidence=f=>'<div class="evidence '+f.kind+'"><h3>'+icon('bolt')+' '+f.title+'</h3>'+esc(f.why)+'<div class="tip"><b>建议　</b>'+esc(f.advice)+'</div></div>';
  if(tab===0){
    ds+=g.findings.map(evidence).join('');
    if(g.calls>1&&valid(g.cv)){
      const times=allRows.filter(r=>r.name===g.name&&r.device===g.device&&r.vendor===g.vendor).map(x=>x.us);
      let bins=[],step=Math.ceil(times.length/48);
      for(let i=0;i<times.length;i+=step)bins.push(Math.max(...times.slice(i,i+step)));
      let max=Math.max(...bins);
      ds+='<div class="between"><h3>调用耗时</h3><small>P95　'+fmt(g.p95,1)+' µs</small></div><div class="spark">'+bins.map((v,i)=>'<div class="'+(v===max?'peak':'')+'" style="height:'+100*v/max+'%" title="第 '+(i*step+1)+' 次起 · '+fmt(v,2)+' µs"></div>').join('')+'</div>'+
        '<div class="between"><small>'+(step===1?'按记录顺序':'每 '+step+' 次取最大值')+'</small><small>均值 '+fmt(g.avg,1)+' µs</small></div>';
    }
  } else ds+=g.findings.filter(f=>tab===1&&f.kind==='memory'||tab===2&&f.kind==='parallel').map(evidence).join('');
  if(tab===3)ds+=metric('累计耗时',fmt(g.us/1000,4)+' ms')+metric('单次均值',fmt(g.avg,3)+' µs')+(valid(g.cv)?metric('变异系数',fmt(g.cv*100)+' %'):'');
  const items=metrics(g,tab);
  ds+=items||(tab!==3?'<p class="note">没有采集到此类指标。可导入同名内核的补充计数器表。</p>':'');
  if(tab===1||tab===0&&valid(m.effective_gbs))ds+='<p class="note">有效带宽按算法读写量估算，可能包含缓存复用。显存带宽使用设备流量或实测带宽。</p>';
  if(tab===2&&valid(m.grid_fill_pct))ds+='<p class="note">网格覆盖率 = 启动块数 ÷ 全卡理论驻留块数，最高 100%。这项估算不能代替实测占用率。'+(valid(m.block_scaling_pct)?'线程块扩展效率 = 单块参考时间 ÷（当前时间 × 块数）。达到带宽上限后，该效率可能随块数增加而下降。':'')+'</p>';
  else if(tab===2)ds+='<p class="note">固定问题规模时，并行效率 = 单单元耗时 ÷（并行耗时 × 并行单元数）。占用率、流水占比与负载均衡度分别展示。</p>';
  if(tab===3&&g.incomplete.length)ds+='<p class="note">部分样本缺失，未统计 '+esc(g.incomplete.join('、'))+'</p>';
  if(g.source)ds+='<div class="note mono break">'+esc(g.source)+'</div>';
  if(!run.sample)ds+=button('attach','补充计数器','plain','plus');
  $('#detail').innerHTML=ds+'</div>';
}
function comparison(){
  const targets=runOptions().filter(([i])=>i!==state.run&&Boolean(run.sample)===Boolean(runs[i].sample)&&run.series===runs[i].series);
  if(!targets.length){$('#content').innerHTML='<div class="panel empty">请再导入一次运行结果。<br>'+button('import','导入对照组','plain','upload')+'</div>';return;}
  if(!targets.some(([i])=>i===state.other))state.other=targets[0][0];
  const other=KS.analyze(runs[state.other].rows);
  const rows=KS.compare(profile,other);
  const faster=rows.filter(x=>x.speedup>1).length;
  let out='<div class="panel compare"><div class="masterhead"><div><h2>按单次平均耗时比较</h2><div class="sub">当前数据集为基线 · '+rows.length+' 个同名内核 · '+faster+' 个耗时下降</div></div><label>对照组　<select id="other">'+options(targets,state.other)+'</select></label></div>';
  out+='<div class="scroll"><table><thead><tr><th>内核名称</th><th>基线 µs</th><th>对照 µs</th><th>耗时变化</th><th>加速比</th><th>调用次数（基线 / 对照）</th></tr></thead><tbody>';
  for(const r of rows)out+='<tr><td><span class="kernel" title="'+esc(r.name)+'">'+esc(r.name)+'</span></td><td>'+fmt(r.left.avg)+'</td><td>'+fmt(r.right.avg)+'</td><td class="'+(r.delta<0?'positive':'negative')+'">'+(r.delta>0?'+':'')+fmt(r.delta,1)+'%</td><td>'+fmt(r.speedup)+'×</td><td>'+r.left.calls+' / '+r.right.calls+'</td></tr>';
  $('#content').innerHTML=out+'</tbody></table></div><div class="inner sub">仅匹配两组中各自唯一的同名内核。基线有 '+(profile.list.length-rows.length)+' 个未匹配，对照组有 '+(other.list.length-rows.length)+' 个未匹配。加速比为基线均值除以对照均值。'+(run.series?'本次只改动 grid_axpy 和 matrix_transpose。其余三行复用相同的对照样本。':'请确保输入、精度与采集方式一致。')+'</div></div>';
}
function roofline(){
  let peak=(k)=>{const vals=new Set(profile.list.map(g=>g.m[k]).filter(valid));return vals.size===1?[...vals][0]:'';};
  $('#content').innerHTML='<div class="panel"><div class="masterhead"><h2>计算与显存带宽上限</h2><div class="row model"><label>算力 GFLOP/s<input type="number" min="0" id="pf" placeholder="必填" value="'+peak('peak_gflops')+'"></label><label>带宽 GB/s<input type="number" min="0" id="pb" placeholder="必填" value="'+peak('peak_gbs')+'"></label>'+button('plot','绘制','primary')+'</div></div><div id="roofbody"></div><div class="inner sub">算术强度 = FLOP ÷ 实际显存读写字节。理论上限取峰值算力与“带宽 × 算术强度”中的较小值。仅用同一设备和精度的上限，超限时请复核口径。</div></div>';
  plot();
}
function plot(){
  const f=Number($('#pf').value),b=Number($('#pb').value),box=$('#roofbody');
  const points=profile.list.filter(g=>g.m.intensity>0&&g.m.gflops>0);
  const empty=text=>box.innerHTML='<div class="empty">'+text+'</div>';
  if(new Set(profile.list.map(deviceKey)).size>1)return empty('请先在上方选择单个设备。');
  if(!points.length)return empty('当前数据缺少正的浮点运算量或实际显存字节数。<br>请提供 flops 与 dram_bytes。算法逻辑流量不参与硬件 Roofline。');
  if(!(b>0&&f>0&&valid(f/b)))return empty('输入相同计算精度下的峰值算力和显存带宽。');
  const xvals=points.map(g=>Math.log10(g.m.intensity)).concat(Math.log10(f/b));
  const minX=Math.floor(xvals.reduce((a,b)=>Math.min(a,b)))-1,maxX=Math.ceil(xvals.reduce((a,b)=>Math.max(a,b)))+1;
  const yvals=points.map(g=>Math.log10(g.m.gflops)).concat(Math.log10(f),minX+Math.log10(b));
  const minY=Math.floor(yvals.reduce((a,b)=>Math.min(a,b))),maxY=Math.ceil(yvals.reduce((a,b)=>Math.max(a,b)))+.25;
  if(![minX,maxX,minY,maxY].every(valid))return empty('数值范围异常，请检查输入。');
  const px=v=>105+(Math.log10(v)-minX)/(maxX-minX)*810,py=v=>345-(Math.log10(v)-minY)/(maxY-minY)*308;
  let svg='<svg viewBox="0 0 960 408" id="plot" role="img" aria-label="双对数 Roofline 图，横轴算术强度，纵轴计算性能"><g fill="#576b7d" font-size="12"><text x="40" y="20">GFLOP/s</text><text x="455" y="398">FLOP/B</text>';
  const line=(x,y,X,Y)=>'<path d="M'+x+' '+y+'L'+X+' '+Y+'" stroke="#e1e8f0"/>';
  for(let i=minX;i<=maxX;i+=Math.max(1,Math.ceil((maxX-minX)/10))){let x=px(10**i);svg+=line(x,35,x,345)+'<text x="'+x+'" y="369" text-anchor="middle">1e'+i+'</text>';}
  for(let i=minY;i<=maxY;i+=Math.max(1,Math.ceil((maxY-minY)/8))){let y=py(10**i);svg+=line(105,y,915,y)+'<text x="92" y="'+(y+4)+'" text-anchor="end">1e'+i+'</text>';}
  svg+='</g><path d="M105 '+py(b*10**minX)+'L'+px(f/b)+' '+py(f)+'H915" stroke="#142d4a" stroke-width="3.5" fill="none"/>';
  let body='';
  for(const g of points){
    const m=g.m,r=KS.roof(m,b,f);
    svg+='<circle cx="'+px(m.intensity)+'" cy="'+py(m.gflops)+'" r="6" fill="'+(r.pct>100?'#ce7929':'#059f8c')+'" stroke="white"><title>'+esc(g.name)+' · '+fmt(r.pct)+'%</title></circle>';
    body+='<tr><td>'+esc(g.name)+'</td><td>'+fmt(m.intensity,3)+'</td><td>'+fmt(m.gflops)+'</td><td>'+fmt(r.limit)+'</td><td>'+fmt(r.pct,1)+'%</td><td>'+(r.pct>100?'复核输入':r.side)+'</td></tr>';
  }
  box.innerHTML=svg+'</svg><div class="scroll"><table><thead><tr><th>内核 · '+points.length+' / '+profile.list.length+'</th><th>FLOP/B</th><th>GFLOP/s</th><th>上限 GFLOP/s</th><th>达成率</th><th>模型区间</th></tr></thead><tbody>'+body+'</tbody></table></div>';
}
const guides=[
 ['华为昇腾','msprof / msOpProf','msprof --application="./app" --output=./prof','导入 op_summary_*.csv。时间为 Task Duration(us)，包括任务调度开销。msOpProf 各核独立文件请先聚合，勿直接累加并发核耗时。'],
 ['沐曦','mcTracer / mcProfiler','mcTracer ./app','导入符合 Chrome Trace 结构的 tracer_out JSON。对 mcProfiler 分组计数器，先导出每个内核一行的表，再按指标口径映射。'],
 ['寒武纪','CNPerf / CNPerf-GUI','cnperf-cli record ./app\ncnperf-cli timechart','从 timechart 的 X 事件中选取设备内核类别。按所装版本指定日志路径。PMU 报告整理为逐内核表后补充。'],
 ['海光','hipprof','hipprof --hip-trace ./app\nhipprof --pmc --pmc-type 3 ./app','优先导入内核统计 CSV。硬件计数器可整理为同名补充表。不要选择 API 汇总表。'],
 ['摩尔线程','MUPTI / Moore Perf Compute','bash /path/to/KernScope/s5000/run.sh\n# 使用已安装 MCU 时可另行导出\nmcu --csv --page details ./app > mcu.csv','S5000 实测采用 MUPTI 设备端时间戳，可在空目录运行随包脚本。MCU 兼容带 Kernel Name、Metric Name、Metric Unit、Metric Value 的长表或宽表。具体指标依设备与工具版本而异。'],
 ['NVIDIA','Nsight Compute / Systems','ncu --csv --page raw ./app > ncu.csv\nnsys stats --report cuda_gpu_kern_sum --format csv run.nsys-rep > time.csv','先用 Systems 汇总表确认热点，再单独分析 NCU 指标。硬件重放、过滤范围都会影响时间统计。']
];
function guide(){
  $('#content').innerHTML='<section class="guide"><div class="panel"><h2>导入工作流</h2><p>每个文件为一次独立运行。推荐 UTF-8 CSV 或 JSON 记录数组。一行代表一次调用，汇总行的 duration_us 和字节数均取单次均值，calls 是次数。</p><p>按平台、设备、内核名分组。Trace 默认仅识别内核类 X 事件，dur 使用微秒。其他类别可在导入时指定。格式不兼容时请使用字段映射或转换为模板。</p>'+button('import','导入数据','primary','upload')+'</div>'+
  '<div class="panel"><h2>如何解读结果</h2><p>累计耗时包含重叠，不能当作端到端时长。热点为覆盖至少 80% 累计耗时的最少内核。各百分比按耗时加权，缺少样本时不填零。</p><p>建议是排查线索。请通过同工作量复测确认。只有时间线时，无法推断缓存和调度瓶颈。S5000 数据来自 MUPTI 内核活动和 MUSA Event 实测，带宽由算法字节数计算。</p></div>'+
    guides.map(([v,t,c,h])=>'<div class="panel"><h2>'+v+'　'+tag(t,'set')+'</h2><pre>'+esc(c)+'</pre><p>'+h+'</p></div>').join('')+
    '</section><div class="panel inner" style="margin-top:16px"><h2>通用字段</h2><p class="sub">必需 kernel 和 duration_us，支持 duration_ns、duration_ms、total_time_ns 等。可选 platform、device、calls、source。下表为每次调用的可选度量，百分比按 0–100 输入。</p><details><summary>查看全部可用字段</summary><div class="scroll"><table><tbody>'+Object.entries(KS.fields).map(([k,[label,u]])=>'<tr><td class="mono">'+k+'</td><td>'+label+'</td><td>'+u+'</td></tr>').join('')+'</tbody></table></div></details></div>';
}
const modal=$('#modal');
function show(title,body){
  modal.innerHTML='<div class="between"><h2>'+title+'</h2>'+button('close','关闭','plain','close')+'</div>'+body+'<p id="error" role="alert"></p>';
  modal.showModal();
}
function importer(side=false){
  show(side?'补充内核计数器':'导入性能数据','<p class="sub">'+(side?'仅导入同一任务、设备和输入规格的表，每个内核名唯一。按名称补齐指标，不覆盖已有值或原始耗时。':'每个文件独立分析，在本地处理。支持 UTF-8 CSV、TSV、JSON 与 Chrome Trace，建议每份小于 50 MB。')+'</p>'+
    '<form id="importer"><label>选择文件<input type="file" id="files" accept=".csv,.tsv,.txt,.json" required '+(side?'':'multiple')+'></label>'+
    '<div class="choice"><label>硬件平台<select id="platform">'+options([['auto','自动识别'],...Object.entries(KS.vendors)],'auto')+'</select></label>'+
    '<label>无单位耗时列<select id="unit">'+options([['','不猜测'],['ns','纳秒 ns'],['us','微秒 µs'],['ms','毫秒 ms'],['s','秒 s']],'')+'</select></label></div>'+
    '<details><summary>字段映射与 Trace 过滤</summary><label>原始列名 → 通用字段（JSON，不换算单位）<textarea id="mapping" placeholder=\'{"函数":"kernel","耗时(ns)":"duration_ns","利用率":"active_pct"}\'></textarea></label><label>Trace 事件类别 cat（精确匹配）<input type="text" id="category" placeholder="默认为设备内核类别"></label></details>'+
    '<div class="actions"><button type="button" class="plain" data-action="template">下载模板</button><button class="primary" type="submit">开始分析</button></div></form>');
  $('#importer').onsubmit=async e=>{
    e.preventDefault();const submit=e.target.querySelector('button[type=submit]');submit.disabled=true;
    try{
      const map=JSON.parse($('#mapping').value.trim()||'{}');
      if(!map||typeof map!=='object'||Array.isArray(map))throw Error('字段映射需要 JSON 对象。');
      const next=[];
      for(const file of $('#files').files){
        const opts={platform:$('#platform').value,unit:$('#unit').value,map,category:$('#category').value.trim(),filename:file.name,countersOnly:side};
        let parsed=KS.parse(await file.text(),opts);
        if(side){
          const joined=KS.attach(run.rows,parsed.rows);
          next.push({...run,title:run.title+' + 指标',rows:joined.rows,joined:true,note:'补充表 '+file.name+' · 匹配 '+joined.matched+' / '+joined.total+' 个内核'});
        } else next.push({...parsed,title:file.name,note:'本地文件 · '+parsed.rows.length+' 条有效记录'});
      }
      let index=runs.length,previous=state.run;runs.push(...next);resetRun(index);state.other=next.length>1?index+1:previous;state.page=0;
      modal.close();render();notify('已导入 '+next.length+' 份报告');
    }catch(err){$('#error').textContent=err.message;submit.disabled=false;}
  };
}
function exportMenu(){
  show('导出当前分析','<p class="sub">使用上方设备范围，保留全部内核。JSON 包含逐内核度量、耗时和诊断证据。</p><div class="actions">'+button('md','Markdown 报告','','download')+button('json','JSON 结果','','download')+(state.page===1&&runs[state.other]&&Boolean(run.sample)===Boolean(runs[state.other].sample)?button('diff','对比 CSV','','download'):'')+'</div>');
}
function exportFile(a){
  const title=run.title+' · '+(run.note||'')+(run.joined?' · 补充计数器':'');
  if(a==='md')dl('KernScope.md',KS.markdown(profile,title));
  if(a==='json')dl('KernScope.json',JSON.stringify({title,info:run.info,...profile},null,2),'application/json');
  if(a==='diff'){
    const lines=KS.compare(profile,KS.analyze(runs[state.other].rows)).map(r=>['"'+r.name.replace(/^[\s]*[=+@-]/,v=>"'"+v).replace(/"/g,'""')+'"',r.left.avg,r.right.avg,r.delta,r.speedup].join(','));
    dl('comparison.csv','\uFEFFkernel,baseline_us,other_us,change_pct,speedup\n'+lines.join('\n'),'text/csv');
  }
  modal.close();
}
document.addEventListener('click',e=>{
 const tr=e.target.closest('[data-key]');
 if(tr){state.selected=Number(tr.dataset.key);state.tab=0;document.querySelectorAll('tr.sel').forEach(r=>r.classList.remove('sel'));tr.classList.add('sel');detail();if(innerWidth<960)$('#detail').scrollIntoView({behavior:'smooth',block:'start'});return;}
 const a=e.target.closest('[data-action]')?.dataset.action;
 if(!a)return;
 if(a.startsWith('page')){state.page=+a.slice(-1);render();}
 else if(a.startsWith('tab')){state.tab=+a.slice(-1);detail();}
 else if(a.startsWith('sort-')){const key=a.slice(5);state.desc=key!==state.sort||!state.desc;state.sort=key;tableView();}
 else if(a==='hot'){state.hot=!state.hot;overview();}
 else if(a==='more'){state.limit+=200;tableView();}
 else if(a==='import'||a==='attach')importer(a==='attach');
 else if(a==='close')modal.close();
 else if(a==='export')exportMenu();
 else if(a==='plot')plot();
 else if(a==='template')dl('kernscope-template.csv','platform,device,kernel,duration_us,calls,source,'+Object.keys(KS.fields).join(',')+'\n','text/csv');
 else if(['md','json','diff'].includes(a))exportFile(a);
});
document.addEventListener('change',e=>{
 const {id,value}=e.target;
 if(id==='run'){resetRun(+value);render();}
 if(id==='device'){Object.assign(state,{device:value,selected:0,tab:0,query:''});render();}
 if(id==='other'){state.other=+value;comparison();}
});
document.addEventListener('input',e=>{if(e.target.id==='query'){state.query=e.target.value;state.limit=100;tableView();if(!$('#table tr[data-key]'))$('#detail').innerHTML='<div class="empty">没有匹配的内核</div>';else detail();}});
render();
