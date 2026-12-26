#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const K=require('./src/engine.js');
const args=process.argv.slice(2);
function help(){
  console.log(`KernScope · 离线分析 CLI (Node 18+)
node cli.js FILE [--platform auto|ascend|metax|cambricon|hygon|mthreads|nvidia|cpu]
    [--unit ns|us|ms|s] [--map mapping.json] [--category kernel]
    [--counters file.csv] [--vs another.csv] [--out DIRECTORY] [--top 20]
输出 Markdown、JSON、可重新导入的标准化记录和离线 HTML。输出目录必须为新目录。`);
}
function read(s){return fs.readFileSync(s,'utf8');}
function main(){
  if(!args.length||args.includes('--help'))return help();
  const file=args.shift(),opts={};
  while(args.length){
    const key=args.shift();
    if(!['--platform','--unit','--map','--category','--counters','--vs','--out','--top'].includes(key)||!args.length)throw Error('未知参数或缺失取值 '+key);
    opts[key.slice(2)]=args.shift();
  }
  if(opts.platform&&opts.platform!=='auto'&&!Object.hasOwn(K.vendors,opts.platform))throw Error('无效平台');
  const top=Number(opts.top||20);
  if(!Number.isInteger(top)||top<1)throw Error('top 应为正整数');
  const map=opts.map?JSON.parse(read(opts.map)):{};
  const load=(s,extra={})=>K.parse(read(s),{filename:path.basename(s),platform:opts.platform,unit:opts.unit,category:opts.category,map,...extra});
  const base=load(file);
  const summary=base.info;
  const reports=[];
  let title=path.basename(file);
  if(opts.counters){
    const counter=load(opts.counters,{countersOnly:true,platform:'auto'});
    const joined=K.attach(base.rows,counter.rows);
    base.rows=joined.rows;
    title+=' (+ '+path.basename(opts.counters)+')';
    console.error('已合并 '+joined.matched+' / '+joined.total+' 个内核的补充计数器。');
  }
  function normalized(rows){
    return rows.map(r=>({platform:r.vendor,device:r.device,kernel:r.name,duration_us:r.us,calls:r.calls,source:r.source,...r.metrics}));
  }
  const records=normalized(base.rows);
  reports.push({title,text:JSON.stringify(records),note:'已标准化 · '+base.rows.length+' 行 · 跳过 '+summary.skipped+' 行'});
  const p=K.analyze(base.rows);
  const result={title,info:summary,...p};
  let md=K.markdown(p,title);
  console.error('累计 '+K.fmt(p.us/1000,4)+' ms · '+p.list.length+' 个内核 · '+p.calls+' 次调用 · 忽略 '+summary.ignored+' 个 Trace 事件 · 跳过 '+summary.skipped+' 条 · 超范围 '+summary.invalid+' 个指标');
  console.log('share %   total ms    calls   mean us    platform  kernel');
  for(const g of p.list.slice(0,top)){
    console.log([K.fmt(g.share).padStart(7),K.fmt(g.us/1000,4).padStart(10),String(g.calls).padStart(8),K.fmt(g.avg,3).padStart(10),g.vendor.padStart(10),g.name.replace(/[\x00-\x1f\x7f]/g,' '),'·',g.findings[0].title].join(' '));
  }
  if(opts.vs){
    const other=load(opts.vs,{platform:'auto'}), name=path.basename(opts.vs);
    reports.push({title:name,text:JSON.stringify(normalized(other.rows))});
    result.comparison=K.compare(p,K.analyze(other.rows)).map(r=>({kernel:r.name,base_us:r.left.avg,other_us:r.right.avg,speedup:r.speedup,change_pct:r.delta}));
    md+='\n\n## 对比 · '+name.replace(/[<>\n\r]/g,' ')+'\n\n基线与对照的单次平均耗时之比，限唯一同名内核。\n';
    for(const r of result.comparison)md+='\n- '+r.kernel.replace(/[<>\n\r]/g,' ')+'　'+K.fmt(r.speedup)+'×';
  }
  if(!opts.out)return;
  const dir=path.resolve(opts.out);
  if(fs.existsSync(dir))throw Error('输出目录已存在，请改用新目录。');
  fs.mkdirSync(dir,{recursive:true});
  const save=(name,s)=>fs.writeFileSync(path.join(dir,name),s,{flag:'wx'});
  save('records.json',JSON.stringify(records));
  save('analysis.json',JSON.stringify(result,null,2));
  save('analysis.md',md);
  let html=read(path.join(__dirname,'src/index.html'));
  for(const [tag,f] of [['CSS','theme.css'],['ENGINE','engine.js'],['APP','app.js']])
    html=html.replace('/*'+tag+'*/',()=>read(path.join(__dirname,'src',f)));
  const data=JSON.stringify(reports).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
  save('report.html',html.replace('/*DATA*/',()=>data));
}
try{main();}catch(e){console.error('KernScope · '+e.message);process.exitCode=1;}
