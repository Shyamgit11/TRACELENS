"""Build the trailer from the filmed shots and the spoken explanation.

    python video/render.py [--tall] [--still SECONDS ...]

Reads $VIDEO_WORK (default /tmp/film): shots/*.mp4 from film.py and vo/*.wav from speak.py.
The music is synthesised here, so it needs no licence.
"""

import argparse
import base64
import json
import os
import subprocess
import wave
from pathlib import Path

import numpy as np
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
WORK = Path(os.environ.get("VIDEO_WORK", "/tmp/film"))
FPS, RATE, GAP, LEAD, HOLD = 30, 48_000, 0.6, 0.15, 3.0
FAILURE = "Simulated failure in the sample shop. Time is shortened."

# For each shot: a note, then the camera as (centre x, centre y, zoom) at the start and the end,
# and the left edge of the crop used in the tall version, as a share of the free width.
SHOTS = {
    "problem": (FAILURE, (0.0, 0.0, 1.45), (0.0, 0.12, 1.3), 0.0),
    "name": ("", (0.55, 0.5, 1.0), (0.55, 0.5, 1.06), 0.62),
    "read": ("", (0.6, 0.45, 1.06), (0.6, 0.45, 1.16), 0.62),
    "fail": (FAILURE, (0.6, 0.5, 1.0), (0.6, 0.5, 1.1), 0.62),
    "detect": (FAILURE, (0.5, 0.5, 1.0), (0.5, 0.5, 1.06), 0.5),
    "gather": (FAILURE, (0.0, 0.0, 1.0), (0.35, 0.25, 1.25), 0.3),
    "source": (FAILURE, (0.7, 0.4, 1.12), (0.85, 0.4, 1.3), 0.45),
    "ai": (
        "Shown here: the evidence report, with no AI model connected.",
        (0.5, 0.4, 1.0),
        (0.5, 0.35, 1.1),
        0.45,
    ),
    "memory": ("Sample data", (0.2, 0.1, 1.05), (0.25, 0.1, 1.2), 0.08),
    "open": ("", (0.4, 0.2, 1.0), (0.4, 0.25, 1.12), 0.37),
    "end": ("", (0.55, 0.5, 1.15), (0.55, 0.5, 1.3), 0.62),
}
# The tall version shows a narrow part of the picture, so these shots stand almost still in it.
TALL_ZOOM = {
    "source": (1.0, 1.03),
    "memory": (1.0, 1.05),
    "open": (1.0, 1.0),
    "gather": (1.0, 1.08),
}


def length(path: Path) -> float:
    with wave.open(str(path)) as w:
        return w.getnframes() / w.getframerate()


def timeline() -> list[dict]:
    at, out = 0.0, []
    for name, text in json.loads((HERE / "narration.json").read_text()):
        voice = length(WORK / "vo" / f"{name}.wav")
        frames = round((voice + (HOLD if name == "end" else GAP)) * FPS)
        out.append({"name": name, "text": text, "at": at, "voice": voice, "frames": frames})
        at += frames / FPS
    return out


def captions(segment: dict) -> list[tuple[float, float, str]]:
    """Whole sentences, joined while they are short. Time is shared out by length, and each change
    is then moved to the nearest pause in the voice."""
    parts: list[str] = []
    for sentence in segment["text"].replace(". ", ".|").split("|"):
        if parts and len(parts[-1]) < 40 and len(parts[-1]) + len(sentence) < 64:
            parts[-1] += " " + sentence
        else:
            parts.append(sentence)
    weight = [len(p) + 9 * p.count(".") for p in parts]
    quiet = pauses(WORK / "vo" / f"{segment['name']}.wav")
    times = [0.0]
    for i in range(1, len(parts)):
        guess = segment["voice"] * sum(weight[:i]) / sum(weight)
        later = [q for q in quiet if q > times[-1] + 0.4]
        times.append(min(later, key=lambda q: abs(q - guess), default=guess))
    times.append(segment["voice"])
    return [
        (LEAD + a, LEAD + b, part) for a, b, part in zip(times[:-1], times[1:], parts, strict=True)
    ]


def pauses(path: Path) -> list[float]:
    """The middle of every silence of at least 0.15 seconds."""
    with wave.open(str(path)) as w:
        raw = np.frombuffer(w.readframes(w.getnframes()), np.int16) / 32768
        step = w.getframerate() // 100
    level = np.abs(raw[: len(raw) // step * step]).reshape(-1, step).max(axis=1)
    edges = np.flatnonzero(np.diff(np.concatenate([[0], level < 0.015, [0]]).astype(int)))
    return [(a + b) / 200 for a, b in zip(edges[::2], edges[1::2], strict=True) if b - a >= 15]


CSS = """
@font-face{font-family:G;src:url(data:font/woff2;base64,%s) format('woff2');font-weight:100 900}
*{margin:0;box-sizing:border-box}html,body{background:transparent}
body{width:%dpx;height:%dpx;position:relative;overflow:hidden;font-family:G;color:#eef4fc}
.cap{position:absolute;text-wrap:balance}.note{position:absolute;color:#9aabc0}
.wide .shade{position:absolute;inset:auto 0 0 0;height:330px;background:linear-gradient(transparent,#07090dd9 45%%,#07090d)}
.wide .cap{left:200px;right:200px;bottom:64px;text-align:center;font-size:42px;line-height:1.28;font-weight:500}
.wide .note{left:0;right:0;bottom:24px;text-align:center;font-size:20px}
.tall .cap{left:72px;right:72px;top:1420px;font-size:60px;line-height:1.2;font-weight:500;letter-spacing:-.01em}
.tall .note{left:72px;right:72px;top:1312px;font-size:28px}
.tall .brand{position:absolute;left:72px;top:96px;width:330px}
.end{position:absolute;inset:0;background:#07090dcc;display:grid;place-content:center;justify-items:center;text-align:center}
.end img{width:min(620px,70%%)}.end b{font-size:60px;font-weight:500;margin-top:30px;letter-spacing:-.02em;text-wrap:balance}
.end i{font-style:normal;color:#55e5ff;font-size:32px;margin-top:34px}.end u{text-decoration:none;color:#9aabc0;font-size:24px;margin-top:14px}
"""


def draw(segments: list[dict], tall: bool, out: Path) -> None:
    w, h = (1080, 1920) if tall else (1920, 1080)
    font = base64.b64encode(
        (
            HERE.parent
            / "frontend/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"
        ).read_bytes()
    ).decode()
    logo = base64.b64encode((HERE / "wordmark.svg").read_bytes()).decode()
    image = f'<img src="data:image/svg+xml;base64,{logo}"'
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM") or None)
        page = browser.new_page(viewport={"width": w, "height": h})
        for s in segments:
            note = SHOTS[s["name"]][0]
            for i, (_, _, text) in enumerate(captions(s)):
                body = f'<div class="shade"></div><p class="cap">{text}</p>'
                if s["name"] == "end":
                    body = f'<div class="end">{image}><b>See the failure.<br>Find the evidence.</b>'
                    body += "<i>github.com/Shyamgit11/TRACELENS</i>"
                    body += (
                        "<u>Open source, MIT licence. Early release. AI-generated voice.</u></div>"
                    )
                elif note:
                    body += f'<p class="note">{note}</p>'
                if tall and s["name"] != "end":
                    body += f'{image} class="brand">'
                page.set_content(
                    f'<style>{CSS % (font, w, h)}</style><body class="{"tall" if tall else "wide"}">{body}'
                )
                page.evaluate("document.fonts.ready")
                page.screenshot(path=out / f"{s['name']}-{i}.png", omit_background=True)
        browser.close()


def build(segment: dict, tall: bool, out: Path) -> Path:
    name, frames = segment["name"], segment["frames"]
    _, a, b, crop = SHOTS[name]
    source = WORK / "shots" / f"{'name' if name == 'end' else name}.mp4"
    k = f"(1-cos(PI*min(1,n/{frames})))/2"
    mix = [f"({a[i]}+({b[i]}-{a[i]})*{k})" for i in range(3)]
    if tall:
        if name in TALL_ZOOM:
            first, last = TALL_ZOOM[name]
            mix[2] = f"({first}+{last - first}*{k})"
        # A window in the middle of the frame, cut from the part of the picture that matters.
        view = f"scale=w='2*trunc(1920*{mix[2]}/2)':h=-2:eval=frame,crop=1080:1060:'(iw-1080)*{crop}':'(ih-1060)*{mix[1]}'"
        view += ",pad=1080:1920:0:220:0x07090d"
    else:
        view = f"scale=w='2*trunc(1920*{mix[2]}/2)':h=-2:eval=frame,crop=1920:1080:'(iw-1920)*{mix[0]}':'(ih-1080)*{mix[1]}'"
    caps = captions(segment)
    inputs = ["-i", str(source)]
    chain = f"[0]tpad=stop=-1:stop_mode=clone,{view}[v0];"
    for i, (start, end, _) in enumerate(caps):
        inputs += ["-i", str(out / f"{name}-{i}.png")]
        last = frames / FPS if i == len(caps) - 1 else end
        first = 0 if i == 0 else start
        chain += (
            f"[v{i}][{i + 1}]overlay=enable='between(t,{first:.3f},{last - 0.001:.3f})'[v{i + 1}];"
        )
    fade = f"fade=t=in:d=0.2:color=0x07090d,fade=t=out:st={frames / FPS - 0.2:.3f}:d=0.2:color=0x07090d"
    if name == "end":
        fade = f"fade=t=in:d=0.5:color=0x07090d,fade=t=out:st={frames / FPS - 0.8:.3f}:d=0.8:color=0x07090d"
    chain += f"[v{len(caps)}]{fade},format=yuv420p[v]"
    part, done = out / f"{name}.part.mp4", out / f"{name}.mp4"
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", *inputs, "-filter_complex", chain, "-map", "[v]",
         "-frames:v", str(frames), "-r", str(FPS), "-c:v", "libx264", "-crf", "19",
         "-preset", "fast", "-g", "60", str(part)],
        check=True,
    )  # fmt: skip
    part.rename(done)
    return done


def soundtrack(segments: list[dict], path: Path) -> None:
    total = segments[-1]["at"] + segments[-1]["frames"] / FPS
    n = int(total * RATE)
    voice, music = np.zeros(n), np.zeros((2, n))
    start = {s["name"]: s["at"] for s in segments}
    for s in segments:
        with wave.open(str(WORK / "vo" / f"{s['name']}.wav")) as w:
            raw = np.frombuffer(w.readframes(w.getnframes()), np.int16) / 32768
            x = np.arange(int(len(raw) * RATE / w.getframerate())) * w.getframerate() / RATE
        sound = np.interp(x, np.arange(len(raw)), raw)
        i = int((s["at"] + LEAD) * RATE)
        voice[i : i + len(sound)] += sound[: n - i]

    def add(sound: np.ndarray, at: float, gain: float, pan: float = 0) -> None:
        i = int(at * RATE)
        sound = sound[: max(0, n - i)]
        music[0, i : i + len(sound)] += sound * gain * (1 - max(0, pan))
        music[1, i : i + len(sound)] += sound * gain * (1 + min(0, pan))

    def pad(f: float, seconds: float) -> np.ndarray:
        x = np.arange(int(seconds * RATE)) / RATE
        sound = sum(np.sin(2 * np.pi * f * k * x + k) / k**2.4 for k in (1, 2, 3))
        return sound * np.clip(x / 1.6, 0, 1) * np.clip((seconds - x) / 1.8, 0, 1)

    def pluck(f: float) -> np.ndarray:
        x = np.arange(int(1.6 * RATE)) / RATE
        return (np.sin(2 * np.pi * f * x) + 0.3 * np.sin(4 * np.pi * f * x)) * np.exp(-x * 5)

    def hit() -> np.ndarray:
        x = np.arange(int(2 * RATE)) / RATE
        return np.sin(2 * np.pi * (40 * x + 30 * (1 - np.exp(-x * 18)) / 18)) * np.exp(-x / 0.6)

    calm = [
        (110, 164.8, 220, 277.2),
        (92.5, 138.6, 220, 277.2),
        (73.4, 146.8, 220, 293.7),
        (82.4, 164.8, 207.7, 246.9),
    ]
    dark = [(110, 164.8, 220, 261.6), (87.3, 130.8, 220, 261.6)]
    tense = [(0, start["name"]), (start["fail"], start["gather"])]
    for i, at in enumerate(np.arange(0, total - 3, 5.0)):
        chords = dark if any(a <= at < b for a, b in tense) else calm
        for j, f in enumerate(chords[i % len(chords)]):
            add(pad(f, 6.8), at, 0.05, (j - 1.5) * 0.35)
    notes = (440, 554.4, 659.3, 554.4, 880, 659.3, 554.4, 659.3)
    for i, at in enumerate(np.arange(start["name"], total - 3, 0.3125)):
        if not any(a <= at < b for a, b in tense):
            add(pluck(notes[i % 8]), at, 0.035, 0.4 * (-1) ** i)
    for name in ("name", "fail", "end"):
        add(hit(), start[name], 0.4)
    # The music steps back while someone is speaking.
    loud = np.convolve(np.abs(voice), np.ones(4800) / 4800, "same")[:: RATE // 100]
    loud = np.convolve(loud > 0.01, np.ones(40) / 40, "same")
    duck = 1 - 0.45 * np.interp(np.arange(n), np.arange(len(loud)) * (RATE // 100), loud)
    out = voice * 0.95 + music * duck * 0.62
    out *= np.clip((total - np.arange(n) / RATE) / 1.5, 0, 1)
    out = np.tanh(out * 0.95) / max(1, np.abs(out).max())
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((out.T * 32000).astype(np.int16).tobytes())


def subtitles(segments: list[dict], path: Path) -> None:
    clock = lambda t: f"{int(t // 60):02}:{t % 60:06.3f}"  # noqa: E731
    lines = ["WEBVTT", ""]
    for s in segments:
        for a, b, text in captions(s):
            lines += [f"{clock(s['at'] + a)} --> {clock(s['at'] + b)}", text, ""]
    path.write_text("\n".join(lines))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tall", action="store_true")
    parser.add_argument("--only", nargs="*", help="draw these segments again and keep the others")
    args = parser.parse_args()
    out = WORK / ("build-tall" if args.tall else "build")
    out.mkdir(parents=True, exist_ok=True)
    segments = timeline()
    chosen = [s for s in segments if not args.only or s["name"] in args.only]
    draw(chosen, args.tall, out)
    for s in chosen:
        build(s, args.tall, out)
    soundtrack(segments, out / "sound.wav")
    subtitles(segments, WORK / "trailer.vtt")
    (out / "list.txt").write_text("".join(f"file '{out / s['name']}.mp4'\n" for s in segments))
    final = WORK / f"trailer-{'9x16' if args.tall else '16x9'}.mp4"
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(out / "list.txt"),
         "-i", str(out / "sound.wav"), "-c:v", "copy", "-af", "loudnorm=I=-15:TP=-1.5:LRA=9", "-ar", "48000",
         "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(final)],
        check=True,
    )  # fmt: skip
    print(final, round(segments[-1]["at"] + segments[-1]["frames"] / FPS, 1), "seconds")


if __name__ == "__main__":
    main()
