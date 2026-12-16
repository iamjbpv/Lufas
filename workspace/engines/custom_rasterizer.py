import torch

import raster


def rasterize(pos, tri, resolution, clamp_depth=None, use_depth_prior=0):
    height, width = resolution
    findices, barycentric = raster.rasterize(
        pos[0].detach().cpu().numpy(), tri.cpu().numpy(), width, height
    )
    findices = torch.from_numpy(findices).to(pos.device)
    barycentric = torch.from_numpy(barycentric).to(pos.device)
    return findices, barycentric


def interpolate(col, findices, barycentric, tri):
    f = findices.long() - 1
    f = torch.where(f < 0, torch.zeros_like(f), f)
    corner_idx = tri[f]
    corner_vals = col[0][corner_idx]
    result = (barycentric.unsqueeze(-1) * corner_vals).sum(dim=2)
    return result.unsqueeze(0)