# Rewrites a GGUF: the F16 projection weights become Q8_0, everything else is copied byte for byte.
import sys; sys.path.insert(0, r'C:\Strata\terminal\current\third_party\strata-gguf-py')
import numpy as np, gguf
from gguf import quants
Q = gguf.GGMLQuantizationType
src, out = sys.argv[1:3]
r = gguf.GGUFReader(src)
w = gguf.GGUFWriter(out, arch='qwen4exp'); w.data_alignment = r.alignment
for key, f in r.fields.items():
    if key.startswith('GGUF.') or key == 'general.architecture': continue
    t = gguf.GGUFValueType(f.types[0]); sub = gguf.GGUFValueType(f.types[1]) if len(f.types) > 1 else None
    w.add_key_value(key, f.contents(), t, sub)
done = 0; worst = 0.0
plan = []
for t in r.tensors:
    conv = t.tensor_type == Q.F16 and int(t.shape[0]) % 32 == 0 and len(t.shape) == 2
    plan.append((t, conv))
for t, conv in plan:
    if conv:
        x = np.asarray(t.data).reshape(int(t.shape[1]), int(t.shape[0])).astype(np.float32)
        y = quants.quantize(x, Q.Q8_0)
        back = quants.dequantize(y, Q.Q8_0)
        worst = max(worst, float(np.linalg.norm(back - x) / np.linalg.norm(x))); done += 1
        w.add_tensor(t.name, y, raw_dtype=Q.Q8_0)
    else:
        w.add_tensor(t.name, t.data, raw_dtype=t.tensor_type)
w.write_header_to_file(); w.write_kv_data_to_file(); w.write_tensors_to_file(); w.close()
print('converted', done, 'of', len(plan), 'largest relative error %.4f%%' % (worst * 100))
# check the new file against the old one
a = {t.name: t for t in r.tensors}; n = gguf.GGUFReader(out); bad = 0
for t in n.tensors:
    o = a.pop(t.name)
    if [int(i) for i in t.shape] != [int(i) for i in o.shape]: bad += 1; print('shape', t.name)
    elif t.tensor_type == o.tensor_type and not np.array_equal(np.asarray(t.data), np.asarray(o.data)): bad += 1; print('bytes', t.name)
print('missing', len(a), 'bad', bad, 'keys', len(r.fields), len(n.fields))
