# Works on finished clips for video-maker.js, with the Python of ComfyUI, which has PyAV.
#   last <clip> <picture.png>   keeps the last picture of a clip, and prints its size
#   join <order.json>           {"out": file, "clips": [{"file": file, "follows": true when it starts with the last picture of the clip before,
#                               "start": seconds, "end": seconds}]}   start and end are only there to cut a clip
#   look <clip>                 prints the size, the length and whether there is sound
#   ready <order.json>          {"in": file, "out": file, "start": seconds, "count": pictures, "width": n, "height": n}   a part of any video,
#                               with 24 pictures a second, for the video AI to follow
import json
import sys
from fractions import Fraction

import av
import numpy as np

RATE = 48000
FADE = RATE // 50  # 20 ms, so no click is heard between two clips


def last(clip, picture):
    frame = None
    with av.open(clip) as source:
        for frame in source.decode(video=0):
            pass
    if frame is None:
        raise ValueError('there is no picture in this clip')
    frame.to_image().save(picture)
    print(json.dumps({'width': frame.width, 'height': frame.height}))


def sound_of(clip, start, length):
    """The sound as 2 rows of numbers, exactly as long as the pictures. Silence when there is none."""
    parts = []
    with av.open(clip) as source:
        if source.streams.audio:
            change = av.AudioResampler(format='fltp', layout='stereo', rate=RATE)
            for frame in source.decode(audio=0):
                parts += [part.to_ndarray() for part in change.resample(frame)]
                if frame.time and frame.time * RATE > start + length + RATE:  # enough of a long video
                    break
            parts += [part.to_ndarray() for part in change.resample(None)]
    sound = np.concatenate(parts, axis=1)[:, start:start + length] if parts else np.zeros((2, 0), np.float32)
    sound = np.nan_to_num(np.pad(sound, ((0, 0), (0, length - sound.shape[1])))).astype(np.float32)
    ramp = np.linspace(0, 1, min(FADE, length), dtype=np.float32)
    sound[:, :len(ramp)] *= ramp
    sound[:, length - len(ramp):] *= ramp[::-1]
    return sound


def join(order):
    clips = order['clips']
    size = rate = None
    for clip in clips:
        with av.open(clip['file']) as source:
            video = source.streams.video[0]
            if size and size != (video.width, video.height):
                raise ValueError('SHAPES')
            size, rate = (video.width, video.height), rate or video.average_rate
    with av.open(order['out'], 'w', options={'movflags': '+faststart'}) as film:
        pictures = film.add_stream('libx264', rate=rate, options={'crf': '17', 'preset': 'medium'})
        pictures.width, pictures.height = size
        pictures.pix_fmt = 'yuv420p'
        voice = film.add_stream('aac', rate=RATE, layout='stereo')
        voice.bit_rate = 192000
        count = heard = 0
        shorter = False
        for clip in clips:
            skip = round(clip['start'] * rate) if clip.get('start') else 1 if clip.get('follows') else 0
            stop = round(clip['end'] * rate) if clip.get('end') else None
            begin = count
            with av.open(clip['file']) as source:
                for number, frame in enumerate(source.decode(video=0)):
                    if number < skip:
                        continue
                    if stop is not None and number >= stop:
                        shorter = True
                        break
                    if not count:
                        for name in ('colorspace', 'color_range', 'color_primaries', 'color_trc'):
                            setattr(pictures.codec_context, name, getattr(source.streams.video[0].codec_context, name))
                    frame = frame.reformat(format='yuv420p')
                    frame.pts, frame.time_base = count, 1 / rate
                    frame.pict_type = 0
                    film.mux(pictures.encode(frame))
                    count += 1
            # Counted from the start of the film, so sound and picture do not drift apart.
            if count == begin:
                raise ValueError('there is no picture in this part')
            end = round(count / rate * RATE)
            sound = sound_of(clip['file'], round(skip / rate * RATE), end - heard)
            for at in range(0, sound.shape[1], 1024):
                part = av.AudioFrame.from_ndarray(np.ascontiguousarray(sound[:, at:at + 1024]), format='fltp', layout='stereo')
                part.sample_rate, part.pts, part.time_base = RATE, heard + at, Fraction(1, RATE)
                film.mux(voice.encode(part))
            heard = end
        film.mux(pictures.encode())
        film.mux(voice.encode())
    print(json.dumps({'seconds': float(count / rate), 'shorter': shorter}))


def upright(frame):
    """A phone often saves a tall video on its side, with a note to turn it."""
    turns = round((getattr(frame, 'rotation', 0) or 0) / 90) % 4
    return frame.reformat(format='rgb24') if not turns else av.VideoFrame.from_ndarray(np.ascontiguousarray(np.rot90(frame.to_ndarray(format='rgb24'), turns)), format='rgb24')


def look(clip):
    with av.open(clip) as source:
        if not source.streams.video:
            raise ValueError('there is no picture in this video')
        video = source.streams.video[0]
        length = float(video.duration * video.time_base) if video.duration else (source.duration or 0) / av.time_base
        frame = upright(next(source.decode(video=0)))
        print(json.dumps({'width': frame.width, 'height': frame.height, 'seconds': length, 'sound': bool(source.streams.audio)}))


def ready(order):
    count, start = order['count'], order['start']
    with av.open(order['out'], 'w') as film, av.open(order['in']) as source:
        pictures = film.add_stream('libx264', rate=24, options={'crf': '14', 'preset': 'medium'})
        pictures.width, pictures.height, pictures.pix_fmt = order['width'], order['height'], 'yuv420p'
        voice = film.add_stream('aac', rate=RATE, layout='stereo')
        voice.bit_rate = 256000
        done = 0

        def put(frame, until):
            nonlocal done
            if done >= until:
                return
            frame = upright(frame).reformat(width=order['width'], height=order['height'], format='yuv420p', interpolation='AREA')
            while done < until:
                frame.pts, frame.time_base = done, Fraction(1, 24)
                frame.pict_type = 0
                film.mux(pictures.encode(frame))
                done += 1

        if start > 1:
            source.seek(int(start * av.time_base))  # to the whole picture before it
        shown = None
        for frame in source.decode(video=0):
            if shown is not None:
                # The picture before this one is seen until this one comes.
                put(shown, min(count, int(np.ceil((frame.time - start) * 24 - 1e-6))))
                if done >= count:
                    break
            shown = frame
        if shown is None:
            raise ValueError('there is no picture in this part')
        put(shown, count)  # the last picture stays when the video ends earlier
        film.mux(pictures.encode())
        sound = sound_of(order['in'], round(start * RATE), round(count / 24 * RATE))
        for at in range(0, sound.shape[1], 1024):
            part = av.AudioFrame.from_ndarray(np.ascontiguousarray(sound[:, at:at + 1024]), format='fltp', layout='stereo')
            part.sample_rate, part.pts, part.time_base = RATE, at, Fraction(1, RATE)
            film.mux(voice.encode(part))
        film.mux(voice.encode())
    print(json.dumps({'count': done}))


if sys.argv[1] == 'last':
    last(sys.argv[2], sys.argv[3])
elif sys.argv[1] == 'look':
    look(sys.argv[2])
elif sys.argv[1] == 'ready':
    with open(sys.argv[2], encoding='utf-8') as file:
        ready(json.load(file))
else:
    with open(sys.argv[2], encoding='utf-8') as file:
        join(json.load(file))
