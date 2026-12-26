"""Package the offline application. Only Python's standard library is used."""
import json
from pathlib import Path
root = Path(__file__).resolve().parent
def s5000_reports(directory=None):
    prefix = Path(directory) if directory else root/'s5000/profiles'
    return [dict(title=f'S5000 · {label} · {variant}',
                 note=f'MTT S5000 #0 · {kind} · FP32 · 4096 × 4096 · 3 轮 × 21 次',
                 text=(prefix/f'{key}-{mode}.csv').read_text(),sample=True,series=key)
            for key,label,kind in [('mupti','MUPTI','MUPTI 内核时间'),('event','Event','MUSA Event 独立计时')]
            for mode,variant in [('base','基线'),('tuned','优化后')]]

def build(target=None, reports=None):
    reports = reports or s5000_reports() + [
        dict(title='HPC 基准 · 原始实现', note='CPU 实测 · ARM64 · 4 线程 · 2048 × 2048 · 每个内核重复 9 次',sample=True,text=(root/'examples/baseline.csv').read_text()),
        dict(title='HPC 基准 · 分块优化', note='CPU 实测 · ARM64 · 4 线程 · 分块转置、列分块归约与三角分区调整',sample=True,text=(root/'examples/tuned.csv').read_text())]
    html=(root/'src/index.html').read_text()
    for tag,path in [('CSS','theme.css'),('ENGINE','engine.js'),('APP','app.js')]:
        html=html.replace('/*'+tag+'*/',(root/'src'/path).read_text())
    data=json.dumps(reports,ensure_ascii=False).replace('<','\\u003c').replace('>','\\u003e').replace('&','\\u0026')
    (Path(target) if target else root/'KernScope.html').write_text(html.replace('/*DATA*/',data),encoding='utf8')
if __name__=='__main__':
    build()
