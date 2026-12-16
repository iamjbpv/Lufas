import numpy as np

MAXINT = 2147483647
CHUNK_PIXELS = 4_000_000


def rasterize(pos, tri, width, height):
    pos = np.asarray(pos, dtype=np.float64)
    tri = np.asarray(tri, dtype=np.int64)
    findices = np.zeros((height, width), dtype=np.int32)
    barycentric = np.zeros((height, width, 3), dtype=np.float32)
    if width < 1 or height < 1 or tri.size == 0:
        return findices, barycentric

    x = pos[:, 0]; y = pos[:, 1]; z = pos[:, 2]; w = pos[:, 3]
    sx = (x / w * 0.5 + 0.5) * (width - 1) + 0.5
    sy = (0.5 + 0.5 * y / w) * (height - 1) + 0.5
    depth = z / w * 0.49999 + 0.5

    ia = tri[:, 0]; ib = tri[:, 1]; ic = tri[:, 2]
    ax = sx[ia]; ay = sy[ia]
    bx = sx[ib]; by = sy[ib]
    cx = sx[ic]; cy = sy[ic]
    area = (cx - ax) * (by - ay) - (bx - ax) * (cy - ay)

    minx = np.minimum(np.minimum(ax, bx), cx)
    maxx = np.maximum(np.maximum(ax, bx), cx)
    miny = np.minimum(np.minimum(ay, by), cy)
    maxy = np.maximum(np.maximum(ay, by), cy)
    x0 = np.clip(np.floor(minx), 0, width - 1).astype(np.int64)
    y0 = np.clip(np.floor(miny), 0, height - 1).astype(np.int64)
    bw = np.clip(np.minimum(np.floor(maxx), width - 1) - x0 + 1, 0, None).astype(np.int64)
    bh = np.clip(np.minimum(np.floor(maxy), height - 1) - y0 + 1, 0, None).astype(np.int64)
    counts = np.where((area != 0) & (bw > 0) & (bh > 0), bw * bh, 0).astype(np.int64)

    sentinel = np.int64(1) << 62
    best = np.full(height * width, sentinel, dtype=np.int64)
    total = int(counts.sum())
    if total == 0:
        return findices, barycentric

    cum = np.cumsum(counts)
    bounds = np.append(np.searchsorted(cum, np.arange(0, total, CHUNK_PIXELS)), tri.shape[0])

    for lo, hi in zip(bounds[:-1], bounds[1:]):
        t = np.arange(lo, hi)
        cn = counts[t]
        per = np.repeat(t, cn)
        starts = np.repeat(np.concatenate(([0], np.cumsum(cn)))[:-1], cn)
        local = np.arange(int(cn.sum())) - starts
        bw_p = np.repeat(bw[t], cn)
        px = np.repeat(x0[t], cn) + local % bw_p
        py = np.repeat(y0[t], cn) + local // bw_p

        a_i = ia[per]; b_i = ib[per]; c_i = ic[per]
        axp = sx[a_i]; ayp = sy[a_i]
        bxp = sx[b_i]; byp = sy[b_i]
        cxp = sx[c_i]; cyp = sy[c_i]
        dap = depth[a_i]; dbp = depth[b_i]; dcp = depth[c_i]

        ar = (cxp - axp) * (byp - ayp) - (bxp - axp) * (cyp - ayp)
        pfx = px + 0.5; pfy = py + 0.5
        beta = ((cxp - axp) * (pfy - ayp) - (pfx - axp) * (cyp - ayp)) / ar
        gamma = ((pfx - axp) * (byp - ayp) - (bxp - axp) * (pfy - ayp)) / ar
        alpha = 1.0 - beta - gamma
        ok = (alpha >= 0) & (alpha <= 1) & (beta >= 0) & (beta <= 1) & (gamma >= 0) & (gamma <= 1)
        d = alpha * dap + beta * dbp + gamma * dcp
        ok &= d >= 0
        token = (d * 262144).astype(np.int64) * MAXINT + (per + 1)
        np.minimum.at(best, py * width + px, np.where(ok, token, sentinel))

    filled = best < sentinel
    flat = np.where(filled, best % MAXINT, 0).astype(np.int32)
    findices = flat.reshape(height, width)

    fy, fx = np.nonzero(filled.reshape(height, width))
    if fy.size:
        t = flat[filled].astype(np.int64) - 1
        a_i = tri[t, 0]; b_i = tri[t, 1]; c_i = tri[t, 2]
        axp = sx[a_i]; ayp = sy[a_i]
        bxp = sx[b_i]; byp = sy[b_i]
        cxp = sx[c_i]; cyp = sy[c_i]
        ar = (cxp - axp) * (byp - ayp) - (bxp - axp) * (cyp - ayp)
        pfx = fx + 0.5; pfy = fy + 0.5
        beta = ((cxp - axp) * (pfy - ayp) - (pfx - axp) * (cyp - ayp)) / ar
        gamma = ((pfx - axp) * (byp - ayp) - (bxp - axp) * (pfy - ayp)) / ar
        alpha = 1.0 - beta - gamma
        alpha = alpha / pos[a_i, 3]
        beta = beta / pos[b_i, 3]
        gamma = gamma / pos[c_i, 3]
        s = alpha + beta + gamma
        inv = np.zeros_like(s)
        np.divide(1.0, s, out=inv, where=s != 0)
        barycentric[fy, fx, 0] = alpha * inv
        barycentric[fy, fx, 1] = beta * inv
        barycentric[fy, fx, 2] = gamma * inv

    return findices, barycentric