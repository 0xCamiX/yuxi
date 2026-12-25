# The soft music of a proposal's video, all synthesised here (no third-party
# audio): felt piano, warm pad and low bass, no percussion. It follows the
# story of `timeline.ts`: minor and sparse for the building as it is, open to
# major when the proposal comes in and a last chord under the closing card.
#
#   python soft-music.py music.wav
#   ffmpeg -i music.wav -af "volume=3.1dB,alimiter=limit=0.84:level=false" -c:a aac -b:a 128k -ar 48000 -f adts soft-music.aac
import sys, wave, numpy as np
SR, D = 48000, 47.0; N = int(D * SR); rng = np.random.default_rng(7); BAR = 3.5; START = 1.4
f = lambda m: 440 * 2 ** ((m - 69) / 12)
piano, pads = np.zeros((2, N)), np.zeros((2, N))
def put(bus, sig, at, pan=0.0):
    i = int(max(at, 0) * SR); s = sig[: N - i]
    if len(s): bus[0, i:i + len(s)] += s * np.cos((pan + 1) * np.pi / 4); bus[1, i:i + len(s)] += s * np.sin((pan + 1) * np.pi / 4)
def key(m, v, d=4.5):
    """A felt piano note: few overtones, the high ones gone first; softer notes are darker."""
    x = np.arange(int(d * SR)) / SR; F = f(m); out = np.zeros(len(x)); low = (60 / m) ** 2
    for h, a in enumerate((1, .42, .17, .07, .03), 1):
        a *= (0.55 + 6 * v) ** (h - 1); out += a * np.exp(-x * (0.75 + 0.75 * h) / low) * np.sin(2 * np.pi * F * h * (1 + 0.0002 * h * h) * x + h)
    return v * out * np.minimum(1, x / .009) * np.minimum(1, (d - x) / .4)
def pad(ms, d, v):
    x = np.arange(int(d * SR)) / SR; e = np.sin(np.pi / 2 * np.clip(x / 1.5, 0, 1)) ** 2 * np.sin(np.pi / 2 * np.clip((d - x) / 1.6, 0, 1)) ** 2
    sides = []
    for side in (-1, 1):
        o = np.zeros(len(x))
        for m in ms:
            for det in (-.07, .04, .09): p = rng.random() * 6.28; F = f(m + det * side); o += np.sin(2 * np.pi * F * x + p) + .16 * np.sin(4 * np.pi * F * x + p) + .05 * np.sin(6 * np.pi * F * x)
        sides.append(v * e * o * (1 + .08 * np.sin(2 * np.pi * .19 * x + side)))
    return np.stack(sides)
def layer(ms, at, d, v):
    s = pad(ms, d, v); i = int(max(at, 0) * SR); n = min(s.shape[1], N - i); pads[:, i:i + n] += s[:, :n]
def low(m, at, d, v):
    x = np.arange(int(d * SR)) / SR; put(pads, v * np.exp(-x * .55) * np.minimum(1, x / .06) * np.minimum(1, (d - x) / .5) * (np.sin(2 * np.pi * f(m) * x) + .18 * np.sin(4 * np.pi * f(m) * x)), at)
# Chords: today is minor and sparse; the proposal opens to major.
A, F_, C, G, AM, FM = (57, 60, 64), (53, 57, 60), (60, 64, 67), (59, 62, 67), (57, 60, 64, 67), (53, 57, 60, 64)
bars = [(A, 45), (F_, 41), (A, 45), (F_, 41)] + [(C, 48), (G, 43), (AM, 45), (FM, 41)] * 2 + [(C + (74,), 36)]
layer((57, 64), 0, START + 1.6, .010)
for b, (ch, root) in enumerate(bars):
    at, last = START + b * BAR, b == len(bars) - 1
    jit = lambda: rng.normal(0, .009)
    if last:
        layer((48, 55, 60, 64, 67), at - .4, D - at + .4, .017); low(36, at, D - at, .11)
        for i, m in enumerate((48, 60, 64, 67, 74, 79)): put(piano, key(m, .10 - .006 * i, 4.6), at + i * .11, (m - 64) / 40)
        continue
    layer(ch, at - .5, BAR + 1.9, .011 if b < 4 else .013 + .001 * min(b - 4, 4))
    low(root, at, BAR + .4, .06 if b < 4 else .10)
    step = BAR / 8
    if b < 4:  # Today: a slow falling figure
        for i, (k, m) in enumerate(((0, ch[2] + 12), (3, ch[1] + 12), (5, ch[0] + 12))): put(piano, key(m, .075 - .01 * i), at + k * step + jit(), .15 - .15 * i)
    else:      # The proposal: a gentle arpeggio that rises
        notes = [ch[0], ch[1], ch[2], ch[0] + 12, ch[2], ch[1] + 12, ch[2], ch[0] + 12]
        for k, m in enumerate(notes): put(piano, key(m, (.066 if k % 2 else .082) * (1 if b < 8 else 1.08), 3.6), at + k * step + jit(), (m - 64) / 34)
        tune = {4: [(0, 76), (6, 74)], 5: [(0, 74), (5, 71)], 6: [(0, 72), (6, 76)], 7: [(0, 77), (4, 76), (6, 72)], 8: [(0, 79), (6, 76)], 9: [(0, 74), (5, 79)], 10: [(0, 76), (4, 79), (6, 81)], 11: [(0, 81), (4, 79), (6, 77)]}[b]
        for k, m in tune: put(piano, key(m, .098, 4.8), at + k * step + jit(), .12)
def smooth(x, k):
    c = np.cumsum(np.concatenate([np.zeros(k), x])); return (c[k:] - c[:-k]) / k
def hall(x, seconds=3.0):
    n = int(seconds * SR); t = np.arange(n) / SR; out = []
    for ch in x:
        ir = smooth(rng.standard_normal(n), 9) * np.exp(-t * 6.9 / seconds) * np.minimum(1, t / .025); ir /= np.sqrt(np.sum(ir ** 2))
        size = 1 << int(np.ceil(np.log2(len(ch) + n))); out.append(np.fft.irfft(np.fft.rfft(ch, size) * np.fft.rfft(ir, size), size)[: len(ch)])
    return np.stack(out)
mix = piano + .30 * hall(piano) + pads + .22 * hall(pads)
mix -= mix.mean(axis=1, keepdims=True)
t = np.arange(N) / SR
mix *= np.minimum(1, t / .6) * np.sin(np.pi / 2 * np.clip((D - t) / 3.0, 0, 1)) ** 2
mix *= .5 / np.abs(mix).max()
w = wave.open(sys.argv[1], 'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix.T * 32767).astype('<i2').tobytes()); w.close()
rms = lambda a, b: 20 * np.log10(np.sqrt(np.mean(mix[:, int(a * SR):int(b * SR)] ** 2)))
print('level by passage (dB):', {k: round(rms(*v), 1) for k, v in {'logo': (0, 4), 'hoy': (4, 15), 'propuesta': (15.4, 27), 'aire': (27, 37), 'resultado': (37, 43), 'cierre': (43.4, 46)}.items()})
s = np.abs(np.fft.rfft(mix.mean(axis=0))) ** 2; hz = np.fft.rfftfreq(N, 1 / SR); print('energy: <120 Hz %.0f%%, 120-1000 %.0f%%, 1-4 kHz %.1f%%, >4 kHz %.2f%%' % tuple(100 * s[(hz >= a) & (hz < b)].sum() / s.sum() for a, b in ((0, 120), (120, 1000), (1000, 4000), (4000, 24000))))
print('biggest jump between samples: %.4f of a %.2f peak; left/right likeness %.2f' % (np.abs(np.diff(mix)).max(), np.abs(mix).max(), np.corrcoef(mix)[0, 1]))
