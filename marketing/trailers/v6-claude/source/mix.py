#!/usr/bin/env python3
"""mix.py <workDir> <audioDir> <out.wav>  Voices, score and small synthesized sounds, placed from timeline.js."""
import json, subprocess, sys, os
import numpy as np
from scipy.ndimage import uniform_filter1d
from scipy.signal import butter, sosfilt
W, A, OUT = sys.argv[1:4]
H = os.path.dirname(os.path.abspath(__file__)); SR = 48000
T = json.loads(subprocess.check_output(['node', '-e', "console.log(JSON.stringify(require(process.argv[1])))", H + '/timeline.js']))
N = int(T['total'] * SR); rng = np.random.default_rng(7)
def load(n):
    raw = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', f'{A}/{n}', '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'])
    return np.frombuffer(raw, np.float32).reshape(-1, 2).astype(float)
def flt(x, f, kind): return sosfilt(butter(2, f, kind, fs=SR, output='sos'), x, axis=0)
def put(bus, at, x, g=1.0):
    i = int(at * SR); x = x if x.ndim == 2 else np.stack([x, x], 1); n = min(len(x), N - i); bus[i:i + n] += x[:n] * g
def fade(x, a=.03, b=.08):
    n, m = int(a * SR), int(b * SR); x = x.copy(); x[:n] *= np.linspace(0, 1, n)[:, None]; x[-m:] *= np.linspace(1, 0, m)[:, None]; return x
voice = np.zeros((N, 2))
for who in ('her', 'wisp'):
    src = flt(load(who + '.mp3'), 80, 'high'); src = src.mean(1, keepdims=True).repeat(2, 1)
    loud = np.sqrt(np.mean(src[np.abs(src).max(1) > .02] ** 2)); src *= .13 / loud
    for l in T[who]: put(voice, l['at'], fade(src[int(l['from'] * SR):int(l['to'] * SR)]))
# a touch of room on the voices
wet = np.zeros_like(voice)
for d, g in ((.023, .10), (.041, .07), (.067, .05)): k = int(d * SR); wet[k:] += voice[:-k] * g
voice += flt(wet, 3500, 'low')
env = np.abs(voice).max(1); k = int(.25 * SR); env = uniform_filter1d(env, k); duck = 1 - .62 * np.clip(env / .05, 0, 1)
music = np.zeros((N, 2)); put(music, T['musicAt'], load('score.mp3')); music *= .13 / np.sqrt(np.mean(music[music.any(1)] ** 2))
t = np.arange(N) / SR; music *= duck[:, None] * np.interp(t, [0, 42.4, 42.8, 68, 69.4], [.5, .5, .72, .72, 0])[:, None]
fx = np.zeros((N, 2))
room = flt(rng.standard_normal((N, 2)), [180, 1800], 'band'); put(fx, 0, room, .010); fx *= np.interp(t, [0, .8, 22, 30, 69.5], [0, 1, 1, .25, .15])[:, None]
for at in json.load(open(W + '/keys.json')):
    n = int(.03 * SR); u = np.arange(n) / SR; put(fx, at, flt(rng.standard_normal(n), [1300, 4200], 'band') * np.exp(-u * 210), .045 * rng.uniform(.6, 1))
def chime(at, fs, g, d=2.0):
    u = np.arange(int(d * SR)) / SR
    for i, f in enumerate(fs): put(fx, at + i * .07, np.sin(2 * np.pi * f * u) * np.exp(-u * 3) * np.minimum(1, u / .01), g)
def whoosh(at, d, g):
    n = int(d * SR); u = np.linspace(0, 1, n); put(fx, at, flt(rng.standard_normal((n, 2)), [500, 3800], 'band') * (np.sin(np.pi * u) ** 2)[:, None], g)
chime(1.0, [440, 659.3], .03, 3); whoosh(16.9, .6, .05); chime(17.8, [659.3, 880, 1318.5], .028); whoosh(42.8, .6, .10); chime(44.9, [880, 1318.5], .035)
whoosh(45.9, 1.1, .06); chime(47.7, [587.3, 880, 1174.7], .025); whoosh(53.9, .9, .05); chime(58.6, [523.3, 784, 1046.5], .025); chime(64.45, [440, 659.3, 880, 1318.5], .03, 3.5)
mix = voice + music + fx
def db(x): return 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9)
talk = env > .03
print('voice over music while someone speaks: %.1f dB' % (db(voice[talk]) - db(music[talk])))
raw = mix.astype(np.float32).tobytes(); src = ['ffmpeg', '-hide_banner', '-nostats', '-y', '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-i', '-']
log = subprocess.run(src + ['-af', 'ebur128', '-f', 'null', '-'], input=raw, capture_output=True, check=True).stderr.decode()
loud = float(log.rsplit('I:', 1)[1].split()[0]); print('loudness before gain', loud)
subprocess.run(src + ['-af', f'volume={-16 - loud}dB,alimiter=limit=0.84:level=false', '-ar', str(SR), OUT], input=raw, check=True, capture_output=True)
