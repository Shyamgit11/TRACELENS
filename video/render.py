"""Film trailer.html frame by frame and add the soundtrack.

    python video/render.py [--tall] [--stills]

Needs Playwright with Chromium, ffmpeg, NumPy, and the screenshots from a recorded run in
video/footage. The soundtrack is synthesised here, so it needs no licence.
"""

import argparse
import functools
import http.server
import os
import subprocess
import threading
import wave
from pathlib import Path

import numpy as np
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WORK = Path(os.environ.get("VIDEO_WORK", "/tmp/video"))
FPS, SECONDS, RATE = 30, 60, 48_000


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args: object) -> None:
        pass


def soundtrack(path: Path) -> None:
    n = SECONDS * RATE
    t = np.arange(n) / RATE
    mix = np.zeros((2, n))
    rng = np.random.default_rng(4)

    def add(sound: np.ndarray, start: float, gain: float, pan: float = 0) -> None:
        i = int(start * RATE)
        sound = sound[: max(0, n - i)]
        mix[0, i : i + len(sound)] += sound * gain * (1 - max(0, pan))
        mix[1, i : i + len(sound)] += sound * gain * (1 + min(0, pan))

    def env(length: float, attack: float, release: float) -> np.ndarray:
        x = np.arange(int(length * RATE)) / RATE
        return np.clip(x / attack, 0, 1) * np.clip((length - x) / release, 0, 1)

    def tone(f: float, length: float, attack: float, release: float) -> np.ndarray:
        x = np.arange(int(length * RATE)) / RATE
        wave_ = sum(np.sin(2 * np.pi * f * k * x + k) / k**2.2 for k in (1, 2, 3, 4))
        return wave_ * env(length, attack, release)

    def pluck(f: float, decay: float = 0.5) -> np.ndarray:
        x = np.arange(int(1.6 * RATE)) / RATE
        return (np.sin(2 * np.pi * f * x) + 0.3 * np.sin(4 * np.pi * f * x)) * np.exp(
            -x / decay * 3
        )

    def hit(low: float = 48, decay: float = 0.35) -> np.ndarray:
        x = np.arange(int(1.4 * RATE)) / RATE
        return np.sin(2 * np.pi * (low * x + 30 * (1 - np.exp(-x * 18)) / 18)) * np.exp(-x / decay)

    def tick(decay: float = 0.012) -> np.ndarray:
        x = np.arange(int(0.08 * RATE)) / RATE
        return np.diff(rng.normal(size=len(x) + 1)) * np.exp(-x / decay)

    # The problem: a low hum, a tick for each log line, and a drop at the first error.
    hum = (np.sin(2 * np.pi * 55 * t) + 0.5 * np.sin(2 * np.pi * 55.4 * t)) * np.clip(t / 2, 0, 1)
    mix += hum * np.clip((9.2 - t) / 1.4, 0, 1) * 0.10
    for i in range(12):
        add(tick(), 0.4 + i * 0.5 if i < 5 else 3.1 + (i - 5) * 0.16, 0.10, pan=(-1) ** i * 0.4)
    add(hit(36, 0.9), 3.1, 0.8)
    # The introduction: one clear note, then chords every four bars at 90 beats per minute.
    add(pluck(440, 1.6), 9.7, 0.22)
    beat = 60 / 90
    chords = [
        (110, 164.8, 220, 277.2),
        (92.5, 138.6, 220, 277.2),
        (73.4, 146.8, 220, 293.7),
        (82.4, 164.8, 207.7, 246.9),
    ]
    for i, start in enumerate(np.arange(9.6, 54, beat * 8)):
        quiet = 0.55 if 29 <= start < 42 else 1
        for j, f in enumerate(chords[i % 4]):
            add(tone(f, beat * 9, 1.2, 1.6), start, 0.045 * quiet, pan=(j - 1.5) * 0.35)
    for i, start in enumerate(np.arange(16, 52, beat / 2)):
        quiet = 29 <= start < 42
        notes = (440, 554.4, 659.3, 554.4, 880, 659.3, 554.4, 659.3)
        if not quiet or i % 4 == 0:
            add(
                pluck(notes[i % 8] * (0.5 if quiet else 1), 0.35),
                start,
                0.035,
                pan=0.5 if i % 2 else -0.5,
            )
        if not quiet:
            add(tick(0.006), start, 0.028 if i % 2 else 0.05, pan=0.2)
            if i % 4 == 0:
                add(hit(), start, 0.32)
    for start in (16, 19.25, 22.5, 25.75):
        add(hit(42, 0.5), start, 0.45)
    add(tick(0.02), 34.1, 0.35)
    add(pluck(880, 0.7), 34.15, 0.12)
    # The reveal: one low, clean closing note.
    add(hit(38, 1.1), 52.3, 0.7)
    for f, g in ((110, 0.10), (164.8, 0.07), (220, 0.07), (440, 0.03)):
        add(tone(f, 7.4, 0.05, 6), 52.4, g)
    mix *= np.clip((SECONDS - t) / 1.0, 0, 1)
    mix = np.tanh(mix * 1.25)
    mix *= 0.7 / np.abs(mix).max()
    with wave.open(str(path), "wb") as f:
        f.setnchannels(2)
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes((mix.T * 32767).astype("<i2").tobytes())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tall", action="store_true")
    parser.add_argument("--stills", action="store_true", help="only save a few frames to check")
    args = parser.parse_args()
    size = {"width": 1080, "height": 1920} if args.tall else {"width": 1920, "height": 1080}
    name = "trailer-9x16" if args.tall else "trailer-16x9"
    handler = functools.partial(QuietHandler, directory=WORK)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
        page = browser.new_page(viewport=size)
        page.goto(
            f"http://127.0.0.1:{server.server_port}/trailer.html{'?tall' if args.tall else ''}"
        )
        page.wait_for_function("window.ready", timeout=60_000)

        def frame(t: float) -> bytes:
            page.evaluate("t => window.draw(t)", t)
            return page.screenshot(type="jpeg", quality=92)

        if args.stills:
            for t in (3.6, 6, 8.5, 11, 14, 18.5, 21.5, 24, 28, 33.5, 36.8, 40, 47, 57):
                (WORK / f"still-{name}-{t:04.1f}.jpg").write_bytes(frame(t))
            return
        temporary, final = WORK / f"{name}.part.mp4", WORK / f"{name}.mp4"
        sound = WORK / "sound.wav"
        soundtrack(sound)
        encoder = subprocess.Popen(
            ["ffmpeg", "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", str(FPS), "-c:v", "mjpeg",
             "-i", "-", "-i", sound, "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p",
             "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", temporary],
            stdin=subprocess.PIPE)  # fmt: skip
        assert encoder.stdin
        for i in range(FPS * SECONDS):
            encoder.stdin.write(frame(i / FPS))
        encoder.stdin.close()
        if encoder.wait() == 0:
            temporary.rename(final)
            print(final)


if __name__ == "__main__":
    main()
