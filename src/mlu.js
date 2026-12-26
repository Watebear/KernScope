'use strict';

const fields = {
  mlu_dim_x: ['Dim X', '个'], mlu_dim_y: ['Dim Y', '个'], mlu_dim_z: ['Dim Z', '个'],
  mlu_visible_clusters: ['可见 Cluster', '个'],
  mlu_cluster_read_bytes: ['Cluster 读取', 'B'],
  mlu_cluster_write_bytes: ['Cluster 写入', 'B'],
  mlu_cluster_balance_pct: ['Cluster 流量均衡度', '%'],
  mlu_alu_cycles: ['Core ALU 总周期', 'cycles'],
  mlu_alu_balance_pct: ['Core ALU 周期均衡度', '%'],
  mlu_lt_cycles: ['Core LT 总周期', 'cycles'],
  mlu_lt_balance_pct: ['Core LT 周期均衡度', '%'],
  mlu_llc_hits: ['LLC 命中', '次'], mlu_llc_misses: ['LLC 未命中', '次']
};
const labels = {
  mlu_tasks: ['启动任务数', '个'],
  mlu_cluster_gbs: ['Cluster 读写带宽', 'GB/s'],
  mlu_llc_hit_pct: ['LLC 命中率', '%']
};
const geometry = ['mlu_dim_x', 'mlu_dim_y', 'mlu_dim_z', 'mlu_visible_clusters'];

function traceFields(ev) {
  const device = /^MLU(\d+)\s+task\b/i.exec(ev.pid)?.[1];
  if (device === undefined && !/^mlu[ _]kernel$/i.test(ev.cat)) return {};
  const args = ev.args || {};
  const result = {platform: 'cambricon'};
  if (device !== undefined) result.device = device;
  for (const axis of ['x', 'y', 'z']) result['mlu_dim_' + axis] = args['dim' + axis];
  result.mlu_visible_clusters = /^(\d+)\//.exec(args.visible_cluster)?.[1];
  return result;
}

function derive(m, avg) {
  if (m.mlu_dim_x > 0 && m.mlu_dim_y > 0 && m.mlu_dim_z > 0) {
    m.mlu_tasks = m.mlu_dim_x * m.mlu_dim_y * m.mlu_dim_z;
  }
  const requests = m.mlu_llc_hits + m.mlu_llc_misses;
  if (requests > 0) m.mlu_llc_hit_pct = 100 * m.mlu_llc_hits / requests;
  const bytes = m.mlu_cluster_read_bytes + m.mlu_cluster_write_bytes;
  if (Number.isFinite(bytes)) m.mlu_cluster_gbs = bytes / avg / 1000;
}

function diagnose(m, add, fmt) {
  for (const [key, label] of [['mlu_alu_balance_pct', 'ALU'], ['mlu_lt_balance_pct', 'LT']]) {
    if (m[key] < 80) {
      add('parallel', 'Core ' + label + ' 周期分布不均',
        '各 Core 的 ' + label + ' 周期均值为最大值的 ' + fmt(m[key], 1) + '%。',
        '核对任务数与分块大小，增加独立任务后复测耗时。部分 Core 可能承担不同工作。');
    }
  }
  if (m.mlu_cluster_balance_pct < 80) {
    add('memory', 'Cluster 读写分布不均',
      '可见 Cluster 的流量均值为最大值的 ' + fmt(m.mlu_cluster_balance_pct, 1) + '%。',
      '检查数据分片是否集中在少数 Cluster，按连续维度重新分块后比较带宽和耗时。');
  }
  if (m.mlu_llc_hit_pct < 50) {
    add('memory', 'LLC 命中率偏低', 'LLC 命中率为 ' + fmt(m.mlu_llc_hit_pct, 1) + '%。',
      '先确认数据是否会重复读取。若存在复用，尝试分块并在 NRAM 或 SRAM 保留中间结果。');
  }
}

module.exports = {fields, labels, geometry, traceFields, derive, diagnose};
