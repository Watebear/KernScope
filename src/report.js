'use strict';

// Keep the full signal set in the appendix. The review tables focus on metrics
// that distinguish the memory path, task distribution and scaling.
const memory = [
  'stride_bytes', 'effective_gbs', 'physical_gbs', 'mem_pct', 'mem_pipe_pct',
  'l1_pct', 'l2_pct', 'bank_conflicts', 'mte2_pct', 'mte3_pct', 'memory_bound',
  'mlu_cluster_gbs', 'mlu_cluster_balance_pct', 'mlu_llc_hit_pct'
];
const parallel = [
  'grid_blocks', 'grid_fill_pct', 'block_scaling_pct', 'mlu_tasks',
  'mlu_alu_balance_pct', 'mlu_lt_balance_pct', 'workers', 'parallel_pct',
  'balance_pct', 'occupancy_pct', 'active_pct', 'issue_pct', 'stall_pct', 'branch_pct'
];

function escape(value) {
  return String(value).replace(/[\n\r]/g, ' ').replace(/&/g, '&amp;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\|/g, '&#124;')
    .replace(/([\\`*\[\]])/g, '\\$1');
}

function comparison({left, right, speedup, delta, task_scaling_pct}) {
  const metrics = {};
  if (left.vendor === right.vendor && left.device === right.device) {
    for (const key of [...memory, ...parallel]) {
      if (Number.isFinite(left.m[key]) && Number.isFinite(right.m[key])) {
        metrics[key] = {base: left.m[key], other: right.m[key]};
      }
    }
  }
  return {
    kernel: left.name, base_us: left.avg, other_us: right.avg,
    base_calls: left.calls, other_calls: right.calls,
    base_p95_us: left.p95, other_p95_us: right.p95,
    speedup, change_pct: delta, task_scaling_pct, metrics
  };
}

function markdown(p, title, {labels, vendors, fmt}) {
  const id = g => 'K' + String(g.rank).padStart(2, '0');
  const tag = g => '[' + id(g) + '](#' + id(g).toLowerCase() + ')';
  const short = g => escape(g.name.length > 48 ? g.name.split(/[<(]/)[0].slice(0, 48) + '…' : g.name);
  const pct = x => fmt(x) + '%';
  const value = (key, x) => fmt(x, key.endsWith('_pct') ? 2 : Number.isInteger(x) ? 0 : 3);
  const pairs = new Map((p.comparison || []).map(r => [r.kernel, r]));
  const out = ['# KernScope · 内核级性能分析报告', '', '**输入**　' + escape(title)];
  if (p.comparisonFile) out.push('', '**对照**　' + escape(p.comparisonFile));
  out.push('', '共 ' + p.calls + ' 次调用，分为 ' + p.list.length + ' 组，累计 ' +
    fmt(p.us / 1000, 4) + ' ms。前 ' + p.hotCount + ' 组覆盖 ' + pct(p.hotShare) +
    ' 的内核耗时。并发区间分别计时。');
  if (p.info) {
    out.push('', '数据检查　忽略 ' + p.info.ignored + ' 个非目标事件，跳过 ' +
      p.info.skipped + ' 条记录，排除 ' + p.info.invalid + ' 个无效指标。');
  }
  out.push('', '## 性能瓶颈和热点识别', '',
    '|编号|内核|次数|累计 ms|占比|均值 µs|P95 µs|诊断线索|',
    '|---|---|---:|---:|---:|---:|---:|---|');
  for (const g of p.list) {
    const signals = g.findings.map(f => f.title).join('、');
    out.push(['', tag(g), short(g), g.calls, fmt(g.us / 1000, 4), pct(g.share),
      fmt(g.avg, 3), fmt(g.p95, 3), signals, ''].join('|'));
  }
  out.push('', '按累计耗时降序排列，热点取累计占比首次达到 80% 的前缀。汇总数据不推算 P95。');

  function section(heading, kind, keys, missing) {
    const lines = [];
    const paired = p.list.some(g => keys.some(k => pairs.get(g.name)?.metrics?.[k]));
    for (const g of p.list) {
      for (const k of keys) {
        if (!Number.isFinite(g.m[k])) continue;
        const row = [tag(g), labels[k][0], labels[k][1], value(k, g.m[k])];
        if (paired) row.push(value(k, pairs.get(g.name)?.metrics?.[k]?.other));
        lines.push('|' + row.join('|') + '|');
      }
    }
    out.push('', '## ' + heading, '');
    if (lines.length) {
      out.push('|编号|指标|单位|' + (paired ? '基线|对照|' : '数值|'),
        '|---|---|---|---:|' + (paired ? '---:|' : ''), ...lines);
    } else out.push(missing);
    for (const g of p.list) {
      for (const f of g.findings.filter(f => f.kind === kind)) {
        out.push('', '- ' + tag(g) + ' **' + f.title + '**　' + f.why + f.advice);
      }
    }
  }

  section('内存访问优化', 'memory', memory,
    '缺少访存证据。可补充访问步长、成对的逻辑读写字节或硬件流量计数器。');
  if (p.list.some(g => Number.isFinite(g.m.effective_gbs))) {
    out.push('', '有效带宽按算法的逻辑读写量计算。物理显存带宽需要硬件流量或带宽数据。');
  }
  if (p.list.some(g => Number.isFinite(g.m.mlu_cluster_gbs))) {
    out.push('', 'Cluster 带宽按该层读写计数器计算，不能替代物理显存带宽。');
  }
  section('并行效率评估', 'parallel', parallel,
    '缺少并行指标。可补充同一工作量下的单单元耗时与并行单元数。');
  for (const r of pairs.values()) {
    if (Number.isFinite(r.task_scaling_pct)) {
      out.push('', escape(r.kernel) + ' 的任务扩展效率为 **' + pct(r.task_scaling_pct) +
        '**，按加速比 × 基线任务数 ÷ 对照任务数计算，要求工作量相同。');
    }
  }
  if (p.list.some(g => parallel.some(k => Number.isFinite(g.m[k])))) {
    out.push('', '扩展效率须用同工作量下的对照计时计算。网格覆盖率、周期均衡度和占用率均不能直接换算成扩展效率。');
  }
  if (p.comparison) {
    out.push('', '## 复测对比', '');
    if (!pairs.size) out.push('两组数据中没有可唯一匹配的同名内核。');
    else {
      out.push('|内核|次数（基线 / 对照）|基线均值 µs|对照均值 µs|P95 µs（基线 / 对照）|均值变化|加速比|',
        '|---|---:|---:|---:|---:|---:|---:|');
      for (const g of p.list) {
        const r = pairs.get(g.name);
        if (r) out.push(['', tag(g) + ' ' + short(g), r.base_calls + ' / ' + r.other_calls,
          fmt(r.base_us, 3), fmt(r.other_us, 3), fmt(r.base_p95_us, 3) + ' / ' + fmt(r.other_p95_us, 3),
          pct(r.change_pct), fmt(r.speedup) + '×', ''].join('|'));
      }
      out.push('', '只比较两组中可唯一匹配的同名内核。加速比按单次均值计算，需核对输入规模和精度。');
    }
  }

  out.push('', '## 内核明细');
  for (const g of p.list) {
    out.push('', '### ' + id(g), '', '**' + escape(g.name) + '**', '',
      vendors[g.vendor] + ' / ' + escape(g.device) + (g.source ? '　源码 ' + escape(g.source) : '') +
      (Number.isFinite(g.cv) ? '　耗时变异系数 ' + pct(g.cv * 100) : ''));
    if (g.roofline) {
      const {limit, pct: ratio, side} = g.roofline;
      out.push('', 'Roofline 上限 ' + fmt(limit) + ' GFLOP/s，实测达到上限的 ' +
        pct(ratio) + '（' + (ratio > 100 ? '请核对峰值和流量' : side) + '）。');
    }
    for (const f of g.findings.filter(f => !['parallel', 'memory'].includes(f.kind))) {
      out.push('', '- **' + f.title + '**　' + f.why + f.advice);
    }
    const extra = Object.keys(g.m).filter(k => !memory.includes(k) && !parallel.includes(k));
    if (extra.length) {
      out.push('', '|补充指标|数值|单位|', '|---|---:|---|');
      for (const k of extra) out.push('|' + labels[k][0] + '|' + value(k, g.m[k]) + '|' + labels[k][1] + '|');
    }
    if (g.incomplete.length) out.push('', '部分调用未采集，已排除 ' + g.incomplete.map(k => labels[k][0]).join('、') + '。');
  }
  return out.concat(['', '诊断基于指标阈值。瓶颈判断需通过控制变量复测。', '']).join('\n');
}

module.exports = {comparison, markdown};
