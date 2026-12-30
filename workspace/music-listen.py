# Listens to a song that the user wants to go on with: its length, speed and key, and where to go on from.
# With "gap <seconds>": how long the finished song is almost silent soon after that moment.
import json, sys
import librosa
import numpy as np

NOTES = 'C C# D D# E F F# G G# A A# B'.split()
MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

if len(sys.argv) > 2 and sys.argv[2] == 'gap':
    y, rate = librosa.load(sys.argv[1], sr=22050, mono=True, offset=max(0, float(sys.argv[3]) - 10), duration=25)
    loud = librosa.feature.rms(y=y, frame_length=2205, hop_length=2205)[0] # 10 a second
    before, longest, now = float(np.median(loud[:90])), 0, 0
    for value in loud[95:]:
        now = now + 1 if value < before * 0.3 else 0
        longest = max(longest, now)
    print(json.dumps({'gap': longest / 10}))
    sys.exit()

y, rate = librosa.load(sys.argv[1], sr=22050, mono=True, duration=600)
seconds = len(y) / rate
speed, beats = librosa.beat.beat_track(y=y, sr=rate, units='time')
speed = float(np.atleast_1d(speed)[0]) or 120
notes = librosa.feature.chroma_cqt(y=librosa.effects.harmonic(y), sr=rate).mean(1)
key = max((np.corrcoef(np.roll(shape, i), notes)[0, 1], f'{NOTES[i]} {name}') for i in range(12) for shape, name in ((MAJOR, 'major'), (MINOR, 'minor')))[1]
# Many clips end with a long last note. After that the AI thinks that the song is over, so it goes on from the last beat.
last = float(beats[-1]) if len(beats) else seconds
keep = min(last, seconds - 0.4) if last > seconds * 0.6 else seconds - 0.4
print(json.dumps({'seconds': round(seconds, 1), 'bpm': round(speed), 'key': key, 'keep': int(keep * 5) / 5}))
