"""Writes the music and the sounds of the film: python music.py <music.wav>

Everything is calculated here, without samples or recordings of others. 120 beats a minute, the same times as film.js.
"""
import sys
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt

R = 44100; LENGTH = 64; N = R * LENGTH; BEAT = 0.5
rng = np.random.default_rng(7)
dry = np.zeros((N + R * 4, 2)); wet = np.zeros_like(dry); pumped = np.zeros_like(dry)
note = lambda n: 440 * 2 ** ((n - 69) / 12)
time = lambda seconds: np.arange(int(R * seconds)) / R

def low(x, f, order=2): return sosfilt(butter(order, f, fs=R, output='sos'), x, axis=0)
def high(x, f, order=2): return sosfilt(butter(order, f, 'high', fs=R, output='sos'), x, axis=0)
def band(x, a, b): return sosfilt(butter(2, (a, b), 'band', fs=R, output='sos'), x, axis=0)

def put(sound, at, gain=1.0, pan=0.0, room=0.0, bus=None):
    i = int(at * R); s = sound if sound.ndim == 2 else np.stack([sound * np.cos((pan + 1) * np.pi / 4), sound * np.sin((pan + 1) * np.pi / 4)], 1) * 1.2
    s = s[:len(dry) - i] * gain; (dry if bus is None else bus)[i:i + len(s)] += s; wet[i:i + len(s)] += s * room

def edges(x, a=0.004, r=0.02):
    n, m = int(a * R), int(r * R); x = x.copy(); x[:n] *= np.linspace(0, 1, n); x[-m:] *= np.linspace(1, 0, m); return x

def kick():
    t = time(0.42); return edges(np.sin(2 * np.pi * (46 * t + 105 / 34 * (1 - np.exp(-34 * t)))) * np.exp(-7.5 * t) + 0.25 * high(rng.normal(size=len(t)), 2500) * np.exp(-260 * t), 0.001)
def clap():
    t = time(0.3); e = sum(np.where(t >= d, np.exp(-(t - d) * k), 0) for d, k in ((0, 180), (0.012, 180), (0.024, 26))); return edges(band(rng.normal(size=len(t)), 900, 5200) * e, 0.001)
def hat(length=0.05): t = time(length + 0.05); return edges(high(rng.normal(size=len(t)), 7500, 4) * np.exp(-t / length * 3), 0.001)
def pluck(n, length=0.9, bright=1.0):
    t = time(length); f = note(n); x = np.sin(2 * np.pi * f * t + bright * 1.6 * np.exp(-9 * t) * np.sin(2 * np.pi * 2 * f * t)) + 0.35 * np.sin(2 * np.pi * 2 * f * t) * np.exp(-6 * t) + 0.12 * np.sin(2 * np.pi * 4.01 * f * t) * np.exp(-16 * t); return edges(x * np.exp(-4.6 * t), 0.003)
def pad(notes, length, cut=1500):
    t = time(length + 0.6); out = np.zeros((len(t), 2))
    for n in notes:
        for d, side in ((-0.07, 0), (0.06, 1), (0.0, 0), (0.02, 1)): p = note(n + d) * t + rng.random(); out[:, side] += 2 * (p % 1) - 1
    e = np.minimum(t / 0.35, 1) * np.clip((length + 0.6 - t) / 0.6, 0, 1); return low(out, cut, 4) * e[:, None] / len(notes)
def bass(n, length):
    t = time(length); f = note(n); x = np.sin(2 * np.pi * f * t) + 0.9 * low(2 * ((f * t) % 1) - 1, 1100); return edges(x * np.exp(-1.6 * t), 0.006, 0.04)
def whoosh(length=0.7, up=True):
    t = time(length); x = rng.normal(size=(len(t), 2)); p = t / length; bands = [band(x, a, a * 2.4) for a in (350, 1100, 3400)]; w = [np.clip(1 - abs(p * 2 - k), 0, 1) for k in ((0, 1, 2) if up else (2, 1, 0))]; return sum(b * v[:, None] for b, v in zip(bands, w)) * (np.sin(np.pi * p ** 1.6) ** 1.5)[:, None]
def impact(): t = time(2.4); return np.sin(2 * np.pi * (36 * t + 70 / 9 * (1 - np.exp(-9 * t)))) * np.exp(-2.3 * t) + 0.35 * low(rng.normal(size=len(t)), 900) * np.exp(-9 * t)
def click(f=2200, k=130): t = time(0.06); return edges(np.sin(2 * np.pi * f * t) * np.exp(-k * t), 0.001)

CHORDS = [([62, 66, 69, 73, 76], 38), ([59, 62, 66, 69, 73], 35), ([55, 59, 62, 66, 69], 43), ([57, 62, 64, 69, 71], 45)]
FULL = [(8, 15), (15, 27), (31, 38), (42, 57.25)]
on = lambda t, spans: any(a - 1e-6 <= t < b - 1e-6 for a, b in spans)

# Opening: one low note for each sentence, then the three meet
for i, n in enumerate((50, 57, 62)):
    put(impact(), i, 0.34, room=0.25); put(pluck(n + 12, 1.6), i, 0.34, (-0.4, 0, 0.4)[i], 0.5); put(click(900 + 300 * i, 60), i + 0.12, 0.3, room=0.4)
put(whoosh(1.05), 3.0, 0.42, room=0.3)
for hit in (4, 58): put(impact(), hit, 0.62, room=0.35); [put(pluck(n, 3, 0.7), hit + 0.015 * k, 0.2, k / 4 - 0.5, 0.6) for k, n in enumerate((38, 50, 57, 62, 66, 69, 74))]

for bar in range(2, 32):
    start = bar * 2; notes, root = CHORDS[bar % 4]
    if start < 62: put(pad(notes, 2, 1100 if start < 8 or 26 <= start < 30 or 38 <= start < 42 or start >= 58 else 2600), start, 0.34, room=0.35, bus=pumped)
    order = [0, 2, 4, 1, 3, 2, 4, 3]
    for step in range(8):
        t = start + step * 0.25
        if t < 4.5 or t > 61.6: continue
        if on(t, FULL) or step % 2 == 0: put(pluck(notes[order[step]] + 12, 0.7, 0.8), t, 0.19 if step % 4 else 0.26, 0.55 * (-1) ** step, 0.45); put(pluck(notes[order[step]] + 12, 0.6, 0.5), t + 0.375, 0.07, -0.7 * (-1) ** step, 0.5)
    for beat in range(4):
        t = start + beat * BEAT
        if on(t, FULL):
            put(kick(), t, 0.4); put(bass(root, 0.23), t + 0.25, 0.25); put(bass(root + (12 if beat == 3 else 0), 0.22), t, 0.14)
            if t >= 15:
                put(hat(), t + 0.25, 0.26, 0.25); put(hat(0.03), t + 0.125, 0.1, -0.3); put(hat(0.03), t + 0.375, 0.11, -0.3)
                if beat % 2: put(clap(), t, 0.42, room=0.18)
        elif 27 <= t < 31 or 38 <= t < 42:
            if beat % 2 == 0: put(bass(root, 0.9), t, 0.32)
            put(hat(0.03), t + 0.25, 0.08, 0.3)
        elif t >= 58 and beat == 0 and t < 62: put(bass(root if t > 58 else 38, 1.6), t, 0.3)

# Sounds that belong to what happens on the screen
for t, length in ((7.25, 0.8), (14.55, 0.6), (19.65, 0.6), (26.5, 0.6), (30.4, 0.6), (34.4, 0.6), (37.4, 0.6), (41.5, 0.6), (45.8, 0.6), (49.8, 0.6), (53.7, 0.6), (57.35, 0.65)): put(whoosh(length), t - 0.05, 0.24, room=0.2)
for t in (9.5, 11.0, 12.5): put(whoosh(0.5, False), t, 0.07); put(pluck(81, 0.6, 0.4), t + 0.75, 0.1, room=0.5)
for i in range(26): put(click(1500 + rng.random() * 900, 220), 20.92 + i * 1.86 / 26 + rng.random() * 0.02, 0.10 + 0.05 * rng.random(), rng.random() * 0.4 - 0.2, 0.1)
for t in (23, 28.3, 37.2, 43.5): put(click(1100, 90), t, 0.34, room=0.25)
for i, t in enumerate((25.0, 25.1)): put(pluck((81, 86)[i], 0.9, 0.4), t, 0.17, room=0.5)
for i, t in enumerate((39.5, 40.3, 41.1)): put(pluck(74 + (0, 4, 7)[i], 0.8, 0.4), t, 0.16, room=0.5)
for i, t in enumerate((44.6, 44.9, 45.2, 45.5)): put(pluck(74 + (0, 2, 4, 7)[i], 0.6, 0.4), t, 0.12, room=0.4)
for t in (15.5, 16.25, 17, 17.75, 18.5): put(low(rng.normal(size=int(R * 0.12)), 700) * np.exp(-40 * time(0.12)), t + 0.2, 0.35)

# The chords step back for a moment at every beat
duck = np.ones(len(dry))
for t in np.arange(8, 57.25, BEAT):
    if on(t, FULL): i = int(t * R); n = int(0.3 * R); duck[i:i + n] = np.minimum(duck[i:i + n], 0.35 + 0.65 * np.linspace(0, 1, n) ** 1.5)
dry += pumped * duck[:, None]
tail = time(2.2); room = np.stack([rng.normal(size=len(tail)) * np.exp(-tail * 3.1) for _ in range(2)], 1); room = high(low(room, 5200), 250); room /= np.sqrt((room ** 2).sum(0))
mix = dry + 0.5 * np.stack([fftconvolve(wet[:, c], room[:, c])[:len(dry)] for c in (0, 1)], 1)
mix = high(mix, 28)[:N]; mix *= np.minimum(1, (LENGTH - np.arange(N) / R) / 1.6)[:, None]
mix = np.tanh(mix * 1.15 / np.percentile(abs(mix), 99.7)) * 0.9
wavfile.write(sys.argv[1], R, (mix * 32767).astype(np.int16)); print('peak', abs(mix).max().round(3), 'rms', np.sqrt((mix ** 2).mean()).round(3))
