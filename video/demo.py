"""Build the technical demonstration from the same recorded run as the trailer.

    python video/demo.py

Every product shot is a screenshot of the running application. Captions explain each step, so
the video works without sound.
"""

import json
import os
import subprocess
from html import escape
from pathlib import Path

from playwright.sync_api import sync_playwright
from render import WORK, soundtrack

FOOTAGE = WORK / "footage"
SIM = "Simulated telemetry from the included sample shop"
CODE = """from tracelens_sdk import TraceLens

lens = TraceLens(
    endpoint="http://localhost:8080",
    api_key=os.environ["TRACELENS_API_KEY"],
    service="payments",
    depends_on=["bank-gateway"],
)
lens.instrument(app)      # request metrics
lens.capture_logging()    # standard Python logging"""


def bullets(title: str, items: list[str]) -> str:
    return f"<h1>{escape(title)}</h1><ul>{''.join(f'<li>{escape(i)}</li>' for i in items)}</ul>"


# (chapter, caption, seconds, what to show). A list of names plays as a time-lapse.
def segments(meta: dict) -> list[tuple]:
    dash = [f"dash-{i:03d}" for i in range(len(meta["dash"]))]
    logs = [f"logs-{i:03d}" for i in range(24)]
    errors = [f"errlogs-{i:03d}" for i in range(24)]
    opened = round(meta["opened"])
    return [
        ("", "", 6, "<h1>TraceLens</h1><p>A technical demonstration of version 0.1.0</p>"),
        ("Introduction", "TraceLens monitors services, notices when one behaves unusually, and gathers the evidence.", 9, "services-calm"),
        ("Introduction", "Four small services run here. They really call each other. Their failures are switched on by hand.", 8, "logs-010"),
        ("The problem", "", 14, bullets("When a service fails, the evidence is in four places", ["Logs, in one tool", "Metrics, in another", "Dependencies, in a diagram that may be out of date", "The last similar incident, in someone's memory"])),
        ("Architecture", "Ingestion returns before any analysis, so a slow detector never slows your services.", 11, "architecture"),
        ("Architecture", "Workers detect, investigate and clean up. PostgreSQL is the only source of truth.", 10, "architecture"),
        ("Connect an application", "Create an API key in Settings. A key can send telemetry and cannot read anything.", 8, "settings"),
        ("Connect an application", "These lines go into a FastAPI service. Sending happens in a background thread.", 13, f"<h1>main.py</h1><pre>{escape(CODE)}</pre>"),
        ("Send telemetry", "Logs arrive within seconds. Secrets are removed before they are stored.", 12, logs * 2),
        ("Detect an anomaly", f"The payments database starts to refuse connections. This is {opened} seconds, speeded up.", 20, dash),
        ("Detect an anomaly", "The detector compares each service with its own normal range, not with a fixed limit.", 9, dash[-1]),
        ("Detect an anomaly", "Orders and gateway fail too, because they depend on payments. Inventory stays healthy.", 10, "services-fail"),
        ("Detect an anomaly", "The logs show the same story, three services deep.", 7, errors),
        ("Create an incident", f"The metrics stayed abnormal for over a minute, so one incident opened after {opened} seconds.", 9, "incidents"),
        ("Create an incident", "The investigation waits a little, so the evidence shows how the failure spreads.", 7, "incident-wait"),
        ("Investigate", "The evidence is put in order. Payments is named first: nothing it depends on is affected.", 13, "incident-0"),
        ("Investigate", "This run has no AI provider, so the report states facts and names no cause.", 10, "incident-0"),
        ("Check the evidence", "Every statement carries the ID of its evidence.", 6, "incident-1"),
        ("Check the evidence", "Selecting one shows its source: the exact log message, how often it appeared, and when.", 11, "incident-3"),
        ("With an AI provider", "", 17, bullets("What changes with an AI provider", ["The same numbered evidence is redacted again and sent", "The model proposes a cause and must cite the IDs", "Code rejects any citation that does not exist", "The result is shown as a hypothesis, with a confidence level", "Not measured with a live model yet"])),
        ("Recover", "The failure ends. TraceLens notes the recovery, and a person decides when it is resolved.", 9, "recovered"),
        ("Recover", "The timeline keeps every step. A confirmed cause is remembered for the next incident.", 9, "incident-timeline"),
        ("Known limits", "", 14, bullets("What it cannot do yet", ["Tested with a simulated shop, not in production", "No OpenTelemetry intake and no notifications", "Daily patterns are not modelled", "Mild, combined changes are often missed"])),
        ("Repository", "The code, the tests, the evaluation and its weak results are public under the MIT licence.", 10, "code"),
        ("", "", 8, "<h1>Break the sample shop.<br>See what it finds.</h1><p class=m>github.com/Shyamgit11/tracelens</p>"),
    ]  # fmt: skip


PAGE = """<!doctype html><style>
@font-face{font-family:G;src:url(file://%(w)s/geist.woff2);font-weight:100 900}
@font-face{font-family:I;src:url(file://%(w)s/inter.woff2);font-weight:100 900}
@font-face{font-family:M;src:url(file://%(w)s/mono.woff2)}
*{box-sizing:border-box}body{margin:0;width:1920px;height:1080px;background:#090b10;color:#f5f7fc;font:400 34px/1.45 I;overflow:hidden}
.shot{position:absolute;inset:0 0 120px;background:#090b10}.shot img{width:100%%;height:100%%;object-fit:%(fit)s;object-position:50%% 0}
.card{position:absolute;inset:0 0 %(foot)spx;padding:0 200px;display:flex;flex-direction:column;justify-content:center}
h1{font:500 84px/1.08 G;letter-spacing:-.03em;margin:0 0 40px;max-width:1400px}p{margin:0;color:#9aa4b5;font-size:42px}
ul{margin:0;padding:0;list-style:none}li{padding:18px 0;border-top:1px solid #252c3a;font-size:38px;max-width:1300px}
pre{font:400 32px/1.6 M;margin:0;color:#cdd5e4}.m{font-family:M;color:#8aa5ff;font-size:38px}
footer{position:absolute;left:0;right:0;bottom:0;height:120px;padding:0 60px;border-top:1px solid #252c3a;background:#10141d;display:flex;align-items:center;gap:48px}
footer b{font:500 28px G;color:#8aa5ff;white-space:nowrap;min-width:300px}footer span{font-size:32px;flex:1;line-height:1.25}footer i{font-style:normal;color:#9aa4b5;font-size:20px;width:230px;text-align:right;line-height:1.3}
</style>"""


def compose(page, chapter: str, caption: str, show: str, target: Path) -> None:
    card = show.startswith("<")
    foot = ""
    if chapter:
        note = "" if card or show in ("architecture", "code") else SIM
        foot = (
            f"<footer><b>{escape(chapter)}</b><span>{escape(caption)}</span><i>{note}</i></footer>"
        )
    style = PAGE % {
        "w": WORK,
        "foot": 120 if chapter else 0,
        "fit": "contain" if show in ("architecture", "code") else "cover",
    }
    source = next(
        (p for p in (FOOTAGE / f"{show}.jpg", WORK / f"{show}.png") if not card and p.exists()),
        None,
    )
    body = (
        f'<div class="card">{show}</div>'
        if card
        else f'<div class="shot"><img src="file://{source}"></div>'
    )
    html = WORK / "frame.html"
    html.write_text(style + body + foot)
    page.goto(f"file://{html}")
    page.evaluate("document.fonts.ready")
    page.screenshot(path=target, type="jpeg", quality=93)


def main() -> None:
    meta = json.loads((FOOTAGE / "meta.json").read_text())
    parts, frames = [], WORK / "frames"
    frames.mkdir(exist_ok=True)
    encode = [
        "-c:v",
        "libx264",
        "-crf",
        "20",
        "-preset",
        "medium",
        "-pix_fmt",
        "yuv420p",
        "-r",
        "30",
    ]
    total = 0
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
        page = browser.new_page(viewport={"width": 1920, "height": 1080})
        for n, (chapter, caption, seconds, show) in enumerate(segments(meta)):
            part = WORK / f"demo-{n:02d}.mp4"
            names = show if isinstance(show, list) else [show]
            unique = {}
            for name in names:
                if name not in unique:
                    unique[name] = frames / f"{n:02d}-{len(unique):03d}.jpg"
                    compose(page, chapter, caption, name, unique[name])
            fade = f"fade=t=in:d=0.3,fade=t=out:st={seconds - 0.3}:d=0.3"
            if len(names) == 1:
                source = ["-framerate", "30", "-i", unique[names[0]]]
                chain = f"format=yuv420p,loop=-1:1,trim=duration={seconds},{fade}"
            else:
                listing = frames / f"{n:02d}.txt"
                listing.write_text(
                    "".join(f"file '{unique[x]}'\nduration {seconds / len(names)}\n" for x in names)
                )
                source = ["-f", "concat", "-safe", "0", "-i", listing]
                chain = f"fps=30,format=yuv420p,trim=duration={seconds},{fade}"
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", *source, "-vf", chain, *encode, part],
                check=True,
            )
            parts.append(part)
            total += seconds
    listing = WORK / "demo.txt"
    listing.write_text("".join(f"file '{p}'\n" for p in parts))
    # The quiet middle section of the trailer's soundtrack, looped far under the captions.
    sound = WORK / "sound.wav"
    if not sound.exists():
        soundtrack(sound)
    audio = f"[1:a]atrim=30:41.3,asetpts=PTS-STARTPTS,aloop=-1:{48000 * 11},atrim=duration={total},volume=0.35,afade=t=in:d=3,afade=t=out:st={total - 4}:d=4[a]"
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listing, "-i", sound,
         "-filter_complex", audio, "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "128k",
         "-movflags", "+faststart", WORK / "demo.mp4"], check=True)  # fmt: skip
    print(WORK / "demo.mp4", f"{total // 60}:{total % 60:02d}")


if __name__ == "__main__":
    main()
