#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const K = require('./src/engine.js');

function help() {
  console.log(`KernScope (Node.js 18+)
node cli.js FILE [--platform auto|ascend|metax|cambricon|hygon|mthreads|nvidia|cpu]
    [--unit ns|us|ms|s] [--map mapping.json] [--category kernel]
    [--counters file.csv] [--vs another.csv] [--out DIRECTORY] [--top 20]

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
  if (options.platform && options.platform !== 'auto' && !Object.hasOwn(K.vendors, options.platform)) {
    throw Error('无效平台');
  }
  options.top = Number(options.top ?? 20);
  if (!Number.isInteger(options.top) || options.top < 1) throw Error('top 应为正整数');
  return options;
}

function read(file) {
  return fs.readFileSync(file, 'utf8');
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
    console.log([K.fmt(g.share).padStart(7), K.fmt(g.us / 1000, 4).padStart(10),
      String(g.calls).padStart(8), K.fmt(g.avg, 3).padStart(10), g.vendor.padStart(10),
      displayName(g.name), '·', g.findings[0].title].join(' '));
  }
  if (!comparison) return;
  if (!comparison.length) return console.log('两组数据中没有可唯一匹配的同名内核。');
  console.log('\n   base µs   other µs   speedup  kernel');
  for (const r of comparison.slice(0, top)) {
    console.log(K.fmt(r.base_us).padStart(10), K.fmt(r.other_us).padStart(10),
      (K.fmt(r.speedup) + '×').padStart(9), displayName(r.kernel));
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
  const load = (name, extra = {}) => K.parse(read(name), {
    filename: path.basename(name), platform: opts.platform, unit: opts.unit,
    category: opts.category, map, ...extra
  });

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
      speedup: r.speedup, change_pct: r.delta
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
