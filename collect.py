#!/usr/bin/env python3
"""Dispatch a local workload to the installed vendor CLI. Does not install SDKs."""
import argparse
import re
import shlex
import shutil
import subprocess
import sys
from pathlib import Path


MLU = ('mlu', 'cambricon')


def plan(mode, out, workload, pmu=False):
    if mode == 'ascend':
        return [['msprof','--application='+shlex.join(workload),'--output='+str(out/'prof')]]
    if mode in MLU:
        from mlu.cnperf import EVENTS
        record = ['cnperf-cli', 'record', '--device_task=kernel', '--device_task_mode=detail']
        if pmu:
            record.extend(['--pmu', '--replay_mode=none', '--events', ','.join(EVENTS)])
        report = 'mlu.cnperf-rep'
        commands = [record + ['-o', str(out / 'mlu')] + workload,
                    ['cnperf-cli', 'timechart', '--detail', '--name', 'cnperf', report]]
        if pmu:
            commands.append(['cnperf-cli', 'kernel', '--csv', '--detail', '-o', 'pmu', report])
        return commands
    commands = {
        'nvidia': ['ncu','--csv','--page','raw','--print-units','base','--log-file',str(out/'ncu.csv')],
        'mthreads': ['mcu','--csv','--page','details'],
        'metax': ['mcTracer'],
        'hygon': ['hipprof','--hip-trace'],
        'hygon-pmc': ['hipprof','--pmc','--pmc-type','3'],
    }
    return [commands[mode] + workload]


def check_cnperf_status(log):
    # CNPerf 6.7.5 returns 0 even if the profiled program failed.
    with log.open(errors='replace') as stream:
        for line in stream:
            match = re.match(r'^\[INFO\]\[TID \d+\]trace exited with status:\s*(-?\d+)', line)
            if match and int(match[1]):
                raise SystemExit(f'被测程序退出码 {match[1]}，详见 {log}')


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('platform',choices=['ascend','metax',*MLU,'hygon','hygon-pmc','mthreads','nvidia'])
    ap.add_argument('--pmu', action='store_true', help='采集 MLU Cluster、Core 和 LLC 计数器')
    ap.add_argument('--out',type=Path,default=Path('ks-capture'))
    ap.add_argument('--dry-run',action='store_true')
    if '--' not in sys.argv:
        ap.error('Use: python3 collect.py PLATFORM [--out DIR] [--dry-run] -- PROGRAM [ARGS]')
    split = sys.argv.index('--')
    args = ap.parse_args(sys.argv[1:split])
    if args.pmu and args.platform not in MLU:
        ap.error('--pmu 仅适用于 mlu / cambricon')
    workload = sys.argv[split+1:]
    if not workload:
        ap.error('missing workload after --')
    if '/' in workload[0]:
        workload[0]=str(Path(workload[0]).resolve())
    out=args.out.resolve()
    commands=plan(args.platform,out,workload,args.pmu)
    print('输出目录',out)
    for cmd in commands:
        print(shlex.join(cmd),flush=True)
    if args.dry_run:
        return
    if not shutil.which(commands[0][0]):
        ap.error('未找到 '+commands[0][0]+'，请先加载相应 SDK 环境。')
    out.mkdir(parents=True,exist_ok=False)
    for i,cmd in enumerate(commands):
        output='mcu.csv' if args.platform=='mthreads' else 'stdout-'+str(i)+'.log'
        recording_mlu = args.platform in MLU and i == 0
        with (out/output).open('xb') as stream:
            subprocess.run(cmd,cwd=None if recording_mlu else out,stdout=stream,check=True)
        if recording_mlu:
            check_cnperf_status(out / output)
    if args.platform in MLU:
        target = out / 'cnperf.json'
        if not target.is_file():
            ap.error(f'CNPerf 未导出 {target}，请检查 stdout-1.log')
        if args.pmu:
            from mlu.cnperf import convert
            target = out / 'mlu.csv'
            partial = out / 'mlu.csv.tmp'
            try:
                with partial.open('x', encoding='utf-8', newline='') as stream:
                    convert(out / 'pmu' / 'cnperf_kernel', stream)
                partial.rename(target)
            except (ValueError, OSError) as error:
                ap.error(f'{error}。仍可分析 {out / "cnperf.json"}')
        print('分析命令', shlex.join(['node', 'cli.js', str(target), '--platform', 'mlu']))
        return
    print('采集器已退出，原始输出保存在',out)
    for p in sorted(out.rglob('*')):
        if p.suffix.lower() in {'.csv','.json'}:
            print('候选文件',p.relative_to(out))


if __name__=='__main__':
    main()
