import gc
import os
import sys
import threading
import time


def watch_stdin():
    # Closes this program when Lufas closes. It only looks at the input now and then:
    # on Windows, waiting in a read freezes every library that is loaded meanwhile.
    import _winapi
    import msvcrt
    pipe = msvcrt.get_osfhandle(0)
    while True:
        try:
            waiting = _winapi.PeekNamedPipe(pipe, 0)[0]
            if waiting:
                os.read(0, waiting)
        except OSError:
            os._exit(1)
        time.sleep(1)


def step(text):
    print('STEP ' + text, flush=True)


def done(kind, reason=None):
    print('DONE ' + kind + (' ' + reason if reason else ''), flush=True)


def main():
    import argparse
    parser = argparse.ArgumentParser(description='Make a 3D model from one picture.')
    parser.add_argument('--program', required=True)
    parser.add_argument('--image', required=True)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()

    threading.Thread(target=watch_stdin, daemon=True).start()

    folder = args.program
    vanilla = os.path.join(folder, 'Hunyuan3D-2-vanilla')
    plain = os.path.join(folder, 'Hunyuan3D-2')
    hy3d = vanilla if os.path.isdir(vanilla) else plain
    if os.path.isdir(hy3d):
        sys.path.insert(0, hy3d)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

    from PIL import Image

    step('Opening the picture')
    image = Image.open(args.image).convert('RGBA')
    if image.getchannel('A').getextrema()[0] == 255:  # nothing is see-through yet
        step('Cutting the object out of the background')
        from hy3dgen.rembg import BackgroundRemover
        image = BackgroundRemover()(image.convert('RGB'))
    if image.getchannel('A').getextrema()[1] == 0:
        print('ERROR No clear object was found in the picture.', flush=True)
        sys.exit(1)

    step('Building the shape')
    from hy3dgen.shapegen import (
        Hunyuan3DDiTFlowMatchingPipeline,
        FloaterRemover,
        DegenerateFaceRemover,
        FaceReducer,
    )
    pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(
        'tencent/Hunyuan3D-2',
        subfolder='hunyuan3d-dit-v2-0',
        use_safetensors=True,
        variant='fp16',
    )
    mesh = pipe(image=image)[0]
    mesh = FloaterRemover()(mesh)
    mesh = DegenerateFaceRemover()(mesh)
    mesh = FaceReducer()(mesh)

    step('Freeing memory')
    del pipe
    gc.collect()
    import torch
    torch.cuda.empty_cache()

    try:
        step('Painting the colours')
        from hy3dgen.texgen import Hunyuan3DPaintPipeline
        paint = Hunyuan3DPaintPipeline.from_pretrained(
            'tencent/Hunyuan3D-2',
            subfolder='hunyuan3d-paint-v2-0',
        )
        # Only the light remover may move between the card and normal memory.
        # The painter itself fails when its parts are split over both.
        paint.models['delight_model'].pipeline.enable_model_cpu_offload()
        mesh = paint(mesh, image=image)
        mesh.export(args.out)
        done('colours')
    except Exception as e:
        import traceback
        traceback.print_exc()  # goes to last-run.log
        mesh.export(args.out)
        short = isinstance(e, torch.cuda.OutOfMemoryError)
        done('plain', 'The graphics card ran out of memory. Close games and other programs, then try again.' if short
             else 'The colour step failed. The reason is in models3d\\last-run.log.')


if __name__ == '__main__':
    try:
        main()
    except SystemExit:
        raise
    except Exception as e:
        print('ERROR ' + str(e), flush=True)
        sys.exit(1)