"""Analyze unnormalized 16-bit PCM clips. Requires NumPy."""
import csv
import json
import wave
from pathlib import Path
from statistics import median

import numpy as np

ROOT = Path(__file__).resolve().parents[1]


def analyze(path):
    with wave.open(str(path)) as wav:
        fs = wav.getframerate()
        if wav.getsampwidth() != 2 or wav.getnframes() != 3 * fs:
            raise ValueError(f"Expected a three-second 16-bit PCM file: {path}")
        pcm = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2")
        pcm = pcm.reshape(-1, wav.getnchannels()) / 32768
    hann = np.hanning(fs)
    frames = np.stack([pcm[i:i + fs] for i in range(0, len(pcm) - fs + 1, fs // 2)])
    power = (np.abs(np.fft.rfft(frames * hann[None, :, None], axis=1)) ** 2).mean(axis=(0, 2))
    freq = np.fft.rfftfreq(fs, 1 / fs)
    band = (freq >= 80) & (freq <= 6000)
    high = (freq >= 2000) & (freq <= 6000)
    return {
        "rms_dbfs": round(float(10 * np.log10(np.mean(pcm ** 2))), 2),
        "peak_hz": int(freq[band][np.argmax(power[band])]),
        "centroid_hz": round(float(np.average(freq[band], weights=power[band])), 1),
        "high_percent": round(float(100 * power[high].sum() / power[band].sum()), 1),
    }


def main():
    with (ROOT / "evidence/windows.csv").open(encoding="utf-8-sig", newline="") as manifest:
        results = []
        for row in csv.DictReader(manifest):
            readings = [float(row[f"meter_{i}_dB"]) for i in range(3)]
            results.append({**row, "meter_median_db": median(readings),
                            **analyze(ROOT / "dist/evidence" / row["clip"])})
    print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
