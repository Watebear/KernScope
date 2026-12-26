#!/usr/bin/env python3
"""Dispatch a local workload to the installed vendor CLI. Does not install SDKs."""
import argparse
import shlex
import shutil
import subprocess
import sys
from pathlib import Path


def plan(mode, out, workload):
    if mode == 'ascend':
        return [['msprof','--application='+shlex.join(workload),'--output='+str(out/'prof')]]
    commands = {
        'nvidia': ['ncu','--csv','--page','raw','--print-units','base','--log-file',str(out/'ncu.csv')],
        'mthreads': ['mcu','--csv','--page','details'],
        'metax': ['mcTracer'],
        'cambricon': ['cnperf-cli','record'],
        'hygon': ['hipprof','--hip-trace'],
        'hygon-pmc': ['hipprof','--pmc','--pmc-type','3'],
    }
    result = [commands[mode] + workload]
    if mode == 'cambricon':
        result.append(['cnperf-cli','timechart'])
    return result


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('platform',choices=['ascend','metax','cambricon','hygon','hygon-pmc','mthreads','nvidia'])
    ap.add_argument('--out',type=Path,default=Path('ks-capture'))
    ap.add_argument('--dry-run',action='store_true')
    if '--' not in sys.argv:
        ap.error('Use: python3 collect.py PLATFORM [--out DIR] [--dry-run] -- PROGRAM [ARGS]')
    split = sys.argv.index('--')
    args = ap.parse_args(sys.argv[1:split])
    workload = sys.argv[split+1:]
    if not workload:
        ap.error('missing workload after --')
    if '/' in workload[0]:
        workload[0]=str(Path(workload[0]).resolve())
    out=args.out.resolve()
    commands=plan(args.platform,out,workload)
    print('工作目录',out)
    for cmd in commands:
        print(shlex.join(cmd),flush=True)
    if args.dry_run:
        return
    if not shutil.which(commands[0][0]):
        ap.error('未找到 '+commands[0][0]+'，请先加载相应 SDK 环境。')
    out.mkdir(parents=True,exist_ok=False)
    for i,cmd in enumerate(commands):
        output='mcu.csv' if args.platform=='mthreads' else 'stdout-'+str(i)+'.log'
        with (out/output).open('xb') as stream:
            subprocess.run(cmd,cwd=out,stdout=stream,check=True)
    print('采集器已退出，原始输出保存在',out)
    for p in sorted(out.rglob('*')):
        if p.suffix.lower() in {'.csv','.json'}:
            print('候选文件',p.relative_to(out))


if __name__=='__main__':
    main()
