#!/usr/bin/env python3
"""
Procedural cinema SFX layer for LoreBook trailer v3 (Antigravity).
Synthesizes subtle, musical, zero-license-risk UI & cinematic sound effects
aligned to v1-muse's exact musical energy hits (4.5s, 11.0s, 21.5s, 29.5s -> 30.0s).
"""
import sys
import wave
import numpy as np
from scipy.signal import butter, filtfilt

SR = 48000
DUR = 36.0
N = int(SR * DUR)

rng = np.random.default_rng(42)
L = np.zeros(N, dtype=np.float64)
R = np.zeros(N, dtype=np.float64)


def add_stereo(t0: float, sig_l: np.ndarray, sig_r: np.ndarray | None = None, gain: float = 1.0):
    if sig_r is None:
        sig_r = sig_l
    i0 = int(round(t0 * SR))
    if i0 >= N:
        return
    n = min(len(sig_l), N - i0)
    if n <= 0:
        return
    L[i0:i0 + n] += sig_l[:n] * gain
    R[i0:i0 + n] += sig_r[:n] * gain


def lp(sig: np.ndarray, cutoff: float, order: int = 2) -> np.ndarray:
    b, a = butter(order, min(cutoff / (SR / 2), 0.98), btype="low")
    return filtfilt(b, a, sig)


def bp(sig: np.ndarray, lo: float, hi: float, order: int = 2) -> np.ndarray:
    b, a = butter(order, [max(lo / (SR / 2), 0.001), min(hi / (SR / 2), 0.98)], btype="band")
    return filtfilt(b, a, sig)


def keystroke(t0: float, pan: float = 0.0, gain: float = 0.055):
    """Soft mechanical laptop key tap."""
    dur = 0.032
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    noise = bp(rng.standard_normal(len(t)), 1400, 4800)
    body = np.sin(2 * np.pi * (190 + rng.uniform(-25, 25)) * t) * np.exp(-t * 140)
    sig = (noise * np.exp(-t * 210) * 0.7 + body * 0.4)
    g_l = gain * np.sqrt(0.5 * (1.0 - pan))
    g_r = gain * np.sqrt(0.5 * (1.0 + pan))
    add_stereo(t0, sig * g_l, sig * g_r, 1.0)


def muted_thud(t0: float, freq: float = 135.0, pan: float = 0.0, gain: float = 0.14):
    """Cold 'no memory' soft UI rejection thump."""
    dur = 0.22
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    f = freq * np.exp(-t * 3.5)
    sig = np.sin(2 * np.pi * f * t) * np.exp(-t * 18.0) * np.minimum(1.0, t / 0.006)
    g_l = gain * np.sqrt(0.5 * (1.0 - pan))
    g_r = gain * np.sqrt(0.5 * (1.0 + pan))
    add_stereo(t0, sig * g_l, sig * g_r, 1.0)


def sub_riser(t_start: float, dur: float, f0: float = 42.0, f1: float = 115.0, gain: float = 0.18):
    """Smooth cinematic sub + airy tension swell."""
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = (t / dur) ** 2.6 * np.exp(-np.maximum(0, (t - (dur - 0.03)) / 0.015))
    phase = 2 * np.pi * (f0 * t + 0.5 * (f1 - f0) * (t ** 2) / dur)
    sub = np.sin(phase) * env
    air = bp(rng.standard_normal(len(t)), 400, 2800) * (env ** 1.4) * 0.25
    add_stereo(t_start, (sub + air) * gain, (sub - air * 0.6) * gain, 1.0)


def impact_bloom(t0: float, freq: float = 55.0, gain: float = 0.24):
    """Warm sub-bass cinematic impact (never harsh)."""
    dur = 1.35
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    f = freq + 65.0 * np.exp(-t * 14.0)
    phase = 2 * np.pi * np.cumsum(f) / SR
    sub = np.sin(phase) * np.exp(-t * 3.1) * np.minimum(1.0, t / 0.008)
    click = lp(rng.standard_normal(len(t)), 900) * np.exp(-t * 45.0) * 0.35
    add_stereo(t0, (sub + click) * gain, (sub + click * 0.9) * gain, 1.0)


def glass_chime(t0: float, freqs: list[float], dur: float = 1.4, gain: float = 0.085, spread: float = 0.35):
    """Luminous crystalline bell chord with gentle stereo shimmer."""
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    sig_l = np.zeros_like(t)
    sig_r = np.zeros_like(t)
    for idx, f in enumerate(freqs):
        delay = idx * 0.038
        td = np.maximum(0.0, t - delay)
        mask = (t >= delay).astype(np.float64)
        env = mask * np.minimum(1.0, td / 0.014) * np.exp(-td * (2.6 + idx * 0.35))
        tone = (
            np.sin(2 * np.pi * f * td) * 0.72
            + np.sin(2 * np.pi * (f * 2.0) * td) * 0.20 * np.exp(-td * 4.5)
            + np.sin(2 * np.pi * (f * 3.005) * td) * 0.08 * np.exp(-td * 7.0)
        ) * env
        pan = -spread + (2 * spread * idx / max(1, len(freqs) - 1))
        sig_l += tone * np.sqrt(0.5 * (1.0 - pan))
        sig_r += tone * np.sqrt(0.5 * (1.0 + pan))
    add_stereo(t0, sig_l, sig_r, gain)


def air_whoosh(t0: float, dur: float = 0.75, gain: float = 0.11):
    """Silky filtered air transition sweep."""
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    env = np.sin(np.pi * t / dur) ** 1.8
    raw_l = bp(rng.standard_normal(len(t)), 280, 1800)
    raw_r = bp(rng.standard_normal(len(t)), 320, 2100)
    add_stereo(t0, raw_l * env * gain, raw_r * env * gain, 1.0)


def ui_click(t0: float, bright: bool = True, gain: float = 0.12):
    """Crisp Apple-like tactile glass UI click."""
    dur = 0.065
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    f1 = 1320.0 if bright else 640.0
    f2 = 2640.0 if bright else 420.0
    sig = (
        np.sin(2 * np.pi * f1 * t) * np.exp(-t * 95.0) * 0.7
        + np.sin(2 * np.pi * f2 * t) * np.exp(-t * 140.0) * 0.35
    ) * np.minimum(1.0, t / 0.002)
    add_stereo(t0, sig, sig, gain)


# === SCENE 1: AMNESIA (0.0s -> 4.5s) ===
for i in range(18):
    keystroke(0.32 + i * 0.065 + rng.uniform(-0.01, 0.01), pan=rng.uniform(-0.25, 0.25), gain=0.05)

# Triple amnesia replies (Claude, ChatGPT, Muse)
muted_thud(1.75, 145, pan=-0.45, gain=0.14)
muted_thud(2.05, 128, pan=0.0, gain=0.15)
muted_thud(2.35, 112, pan=0.45, gain=0.16)

# Sub-riser slamming into 4.5s musical hit
sub_riser(3.15, 1.35, f0=38, f1=110, gain=0.20)
impact_bloom(4.48, freq=52, gain=0.24)

# === SCENE 2: WISP WAKE (4.5s -> 8.5s) ===
glass_chime(4.62, [587.33, 880.00, 1174.66, 1479.98], dur=1.9, gain=0.075, spread=0.45)

# === SCENE 3: GATHERING MEMORIES (8.5s -> 11.0s) ===
air_whoosh(8.25, dur=0.55, gain=0.08)
glass_chime(8.95, [659.25, 987.77], dur=0.85, gain=0.055, spread=0.5)
glass_chime(9.55, [739.99, 1108.73], dur=0.85, gain=0.060, spread=0.5)
glass_chime(10.15, [880.00, 1318.51], dur=0.95, gain=0.068, spread=0.5)
air_whoosh(10.45, dur=0.65, gain=0.12)

# === SCENE 4: WORKSPACE (11.0s -> 17.0s) ===
impact_bloom(10.98, freq=58, gain=0.19)
glass_chime(11.15, [440.0, 659.25, 880.0], dur=1.4, gain=0.065)
# Cursor clicks 'The Studio Year' -> provenance drawer slides open
ui_click(13.05, bright=True, gain=0.13)
glass_chime(13.10, [783.99, 1174.66], dur=0.95, gain=0.055, spread=0.3)

# === SCENE 5: MCP ARC (17.0s -> 21.5s) ===
air_whoosh(16.70, dur=0.70, gain=0.11)
# Sequential AI nodes lighting up along the arc
for idx, f in enumerate([587.33, 659.25, 783.99, 987.77]):
    glass_chime(18.1 + idx * 0.55, [f, f * 1.5], dur=0.9, gain=0.055, spread=0.4)
sub_riser(19.95, 1.55, f0=44, f1=128, gain=0.19)

# === SCENE 6: LIVE MULTI-AI PAYOFF (21.5s -> 27.0s) ===
impact_bloom(21.48, freq=50, gain=0.25)
# LoreBook MCP tool chime
glass_chime(22.45, [523.25, 783.99, 1046.50, 1318.51], dur=1.5, gain=0.08, spread=0.4)
# Switching tabs: Claude -> ChatGPT -> Muse -> Any MCP AI
ui_click(24.65, bright=True, gain=0.11)
ui_click(25.25, bright=True, gain=0.11)
ui_click(25.85, bright=True, gain=0.12)

# === SCENE 7: TRUST & CONTROL UI (27.0s -> 30.2s) ===
air_whoosh(26.75, dur=0.55, gain=0.09)
# Approve pending memory
ui_click(27.85, bright=True, gain=0.15)
glass_chime(27.88, [659.25, 987.77, 1318.51], dur=1.0, gain=0.075, spread=0.25)
# Revoke app in 1 tap
ui_click(28.80, bright=False, gain=0.15)
muted_thud(28.82, 165, pan=0.2, gain=0.09)

# === SCENE 8: WISP WINK -> END CARD (30.2s -> 36.0s) ===
impact_bloom(30.05, freq=55, gain=0.20)
air_whoosh(31.25, dur=0.75, gain=0.10)
glass_chime(31.65, [293.66, 440.00, 587.33, 880.00, 1174.66], dur=3.4, gain=0.09, spread=0.55)

# Soft safety limiter & write 16-bit stereo WAV
stereo = np.stack([L, R], axis=1)
peak = np.max(np.abs(stereo))
if peak > 0.92:
    stereo = stereo * (0.92 / peak)
pcm = np.int16(np.clip(stereo, -1.0, 1.0) * 32767)

out_path = sys.argv[1] if len(sys.argv) > 1 else "/tmp/v3_sfx.wav"
with wave.open(out_path, "wb") as wf:
    wf.setnchannels(2)
    wf.setsampwidth(2)
    wf.setframerate(SR)
    wf.writeframes(pcm.tobytes())

print(f"wrote {out_path} ({DUR}s, peak={peak:.3f})")
