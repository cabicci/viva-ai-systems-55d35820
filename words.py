"""Word timings for the animation. Needs no key."""
import glob, json, wave
import numpy as np
def load(f):
    w = wave.open(f); a = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    n = int(len(a) * 16000 / w.getframerate()); return np.interp(np.arange(n) * w.getframerate() / 16000, np.arange(len(a)), a).astype(np.float32)
from faster_whisper import WhisperModel
m = WhisperModel('medium', device='cpu', compute_type='int8', cpu_threads=4); o = {}
for f in sorted(glob.glob('out/*.wav')):
    s, _ = m.transcribe(load(f), language='ar', beam_size=5, word_timestamps=True, condition_on_previous_text=False)
    o[f[4:-4]] = [[w.word.strip(), round(w.start, 2), round(w.end, 2), round(w.probability, 2)] for x in s for w in x.words]
json.dump(o, open('out/words.json', 'w'), ensure_ascii=False, indent=0)
