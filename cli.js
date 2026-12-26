#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const K = require('./src/engine.js');

function help() {
  console.log(`KernScope (Node.js 18+)
node cli.js FILE [--platform auto|ascend|metax|mlu|cambricon|hygon|mthreads|nvidia|cpu]
    [--unit ns|us|ms|s] [--map mapping.json] [--category kernel]
    [--counters file.csv] [--vs another.csv] [--out DIRECTORY] [--top 20]

MLU         传入 collect.py mlu 的输出目录、cnperf.json、mlu.csv 或 KernelStatistics.csv
--top       终端显示的内核数，默认 20
--vs        按内核名比较两组数据的单次平均耗时
--counters  用独立的计数器表补全基线指标
--out       新建目录，写入 analysis.md、analysis.json 和 records.json`);
}

function parseOptions(args) {
  const options = {};
  const flags = ['--platform', '--unit', '--map', '--category', '--counters', '--vs', '--out', '--top'];
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    if (!flags.includes(key) || i + 1 === args.length) throw Error('未知参数或缺失取值 ' + key);
    options[key.slice(2)] = args[i + 1];
  }
  if (options.platform && !['auto', 'mlu'].includes(options.platform) && !Object.hasOwn(K.vendors, options.platform)) {
    throw Error('无效平台');
  }
  options.top = Number(options.top ?? 20);
  if (!Number.isInteger(options.top) || options.top < 1) throw Error('top 应为正整数');
  return options;
}

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function profilePath(name) {
  if (!fs.statSync(name).isDirectory()) return name;
  for (const file of ['mlu.csv', 'cnperf.json']) {
    const candidate = path.join(name, file);
    if (fs.existsSync(candidate)) return candidate;
  }
  throw Error('MLU 采集目录中找不到 mlu.csv 或 cnperf.json。');
}

function displayName(name) {
  return name.replace(/[\x00-\x1f\x7f]/g, ' ');
}

function printSummary(result, top) {
  const {us, list, calls, info, comparison} = result;
  console.error(`累计 ${K.fmt(us / 1000, 4)} ms · ${list.length} 个内核 · ${calls} 次调用`);
  if (info.ignored || info.skipped || info.invalid) {
    console.error(`忽略 ${info.ignored} 个 Trace 事件 · 跳过 ${info.skipped} 条 · 超范围 ${info.invalid} 个指标`);
  }
  console.log('share %   total ms    calls   mean us    platform  kernel');
  for (const g of list.slice(0, top)) {
    const device = g.vendor === 'cambricon' ? 'mlu:' + displayName(g.device) : g.vendor;
    console.log([K.fmt(g.share).padStart(7), K.fmt(g.us / 1000, 4).padStart(10),
      String(g.calls).padStart(8), K.fmt(g.avg, 3).padStart(10), device.padStart(10),
      displayName(g.name), '·', g.findings[0].title].join(' '));
    if (g.vendor === 'cambricon') {
      const summary = ['mlu_tasks', 'mlu_cluster_gbs', 'mlu_cluster_balance_pct',
        'mlu_alu_balance_pct', 'mlu_lt_balance_pct', 'mlu_llc_hit_pct']
        .filter(k => Number.isFinite(g.m[k]))
        .map(k => K.labels[k][0] + ' ' + K.fmt(g.m[k], k === 'mlu_tasks' ? 0 : 2) + K.labels[k][1]);
      if (summary.length) console.log('  ' + summary.join(' · '));
    }
  }
  if (!comparison) return;
  if (!comparison.length) return console.log('两组数据中没有可唯一匹配的同名内核。');
  console.log('\n   base µs   other µs   speedup  kernel');
  for (const r of comparison.slice(0, top)) {
    console.log(K.fmt(r.base_us).padStart(10), K.fmt(r.other_us).padStart(10),
      (K.fmt(r.speedup) + '×').padStart(9), displayName(r.kernel));
    if (r.task_scaling_pct !== undefined) {
      console.log('  同工作量下的任务扩展效率 ' + K.fmt(r.task_scaling_pct) + '%');
    }
  }
}

function writeReports(directory, result, rows) {
  const dir = path.resolve(directory);
  if (fs.existsSync(dir)) throw Error('输出目录已存在，请改用新目录。');
  fs.mkdirSync(dir, {recursive: true});
  const save = (name, data) => fs.writeFileSync(path.join(dir, name), data, {flag: 'wx'});
  const records = rows.map(r => ({
    platform: r.vendor, device: r.device, kernel: r.name, duration_us: r.us,
    calls: r.calls, source: r.source, ...r.metrics
  }));
  save('records.json', JSON.stringify(records));
  save('analysis.json', JSON.stringify(result, null, 2));
  save('analysis.md', K.markdown(result, result.title));
}

function main(args) {
  if (!args.length || args.includes('--help')) return help();
  const [file, ...flags] = args;
  const opts = parseOptions(flags);
  const map = opts.map ? JSON.parse(read(opts.map)) : {};
  const load = (name, extra = {}) => {
    const input = profilePath(name);
    return K.parse(read(input), {
      filename: path.basename(input), platform: opts.platform, unit: opts.unit,
      category: opts.category, map, ...extra
    });
  };

  const base = load(file);
  let title = path.basename(file);
  if (opts.counters) {
    const counter = load(opts.counters, {countersOnly: true, platform: 'auto'});
    const joined = K.attach(base.rows, counter.rows);
    base.rows = joined.rows;
    title += ' (+ ' + path.basename(opts.counters) + ')';
    console.error(`已合并 ${joined.matched} / ${joined.total} 个内核的补充计数器。`);
  }
  const result = {title, info: base.info, ...K.analyze(base.rows)};
  if (opts.vs) {
    const other = load(opts.vs, {platform: 'auto'});
    result.comparisonFile = path.basename(opts.vs);
    result.comparison = K.compare(result, K.analyze(other.rows)).map(r => ({
      kernel: r.name, base_us: r.left.avg, other_us: r.right.avg,
      speedup: r.speedup, change_pct: r.delta, task_scaling_pct: r.task_scaling_pct
    }));
  }
  printSummary(result, opts.top);
  if (opts.out) writeReports(opts.out, result, base.rows);
}

try {
  main(process.argv.slice(2));
} catch (err) {
  console.error('KernScope · ' + err.message);
  process.exitCode = 1;
}
