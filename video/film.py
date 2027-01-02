"""Film the running application for the trailer.

    python video/film.py          # Needs scripts/dev.sh, `npm run dev`, and speak.py first

Time inside the page is stepped frame by frame, so the 3D scene is smooth however slowly it is
drawn. Telemetry keeps arriving in real time, which is why the film says that time is shortened.
This breaks the sample shop's payments database for a few minutes and repairs it at the end.
"""

import math
import os
import re
import subprocess
import sys
import time
import wave
from collections.abc import Callable
from pathlib import Path

from playwright.sync_api import Locator, Page, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WORK = Path(os.environ.get("VIDEO_WORK", "/tmp/film"))
SITE = os.environ.get("BASE_URL", "http://localhost:5173")
FPS, EXTRA = 30, 0.6
Each = Callable[[float], None]

CLOCK = """(() => {
  const raf = requestAnimationFrame.bind(window), cancel = cancelAnimationFrame.bind(window)
  const now = performance.now.bind(performance)
  let filming = false, t = 0, id = 1e7
  const queue = new Map()
  const run = (f) => { const all = [...queue.values()]; queue.clear(); all.forEach(f) }
  window.requestAnimationFrame = (cb) => { if (!filming) return raf(cb); queue.set(++id, cb); return id }
  window.cancelAnimationFrame = (i) => { queue.delete(i) || cancel(i) }
  performance.now = () => (filming ? t : now())
  window.__film = () => { t = now(); filming = true }
  window.__live = () => { filming = false; run((cb) => raf(cb)) }
  window.__step = (ms) => { t += ms; run((cb) => cb(t)) }
})()"""

SETUP = (ROOT / "video/setup.html").read_text()
COMMANDS = [
    "git clone https://github.com/Shyamgit11/TRACELENS.git",
    "cd TRACELENS",
    "scripts/setup-env.sh",
    "docker compose --profile demo up --build",
]


def simulate(*args: str) -> None:
    subprocess.run([sys.executable, ROOT / "examples/shop/simulate.py", *args], check=True)


def centre(item: Locator) -> tuple[float, float]:
    box = item.bounding_box()
    assert box
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def glide(page: Page, a: tuple[float, float], b: tuple[float, float], k: float) -> None:
    k = max(0, min(1, k))
    k = k * k * (3 - 2 * k)
    page.mouse.move(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k)


def shoot(page: Page, name: str, each: Each | None = None) -> None:
    with wave.open(str(WORK / "vo" / f"{name}.wav")) as w:
        frames = int((w.getnframes() / w.getframerate() + EXTRA) * FPS)
    part, done = WORK / "shots" / f"{name}.part.mp4", WORK / "shots" / f"{name}.mp4"
    encoder = subprocess.Popen(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", str(FPS),
         "-c:v", "mjpeg", "-i", "-", "-vf", "scale=1920:1080,format=yuv420p", "-c:v", "libx264",
         "-crf", "15", "-preset", "veryfast", str(part)],
        stdin=subprocess.PIPE,
    )  # fmt: skip
    assert encoder.stdin
    page.evaluate("__film()")
    for i in range(frames):
        if each:
            each(i / frames)
        page.evaluate("__step(1000 / 30)")
        encoder.stdin.write(page.screenshot(type="jpeg", quality=93))
    encoder.stdin.close()
    encoder.wait()
    part.rename(done)
    page.evaluate("__live()")
    page.mouse.up()
    print(name, frames, "frames", flush=True)


def orbit(page: Page, speed: float, x: float = 1200, y: float = 650) -> Each:
    """Turn the map as a person would, by dragging it."""
    page.mouse.move(x, y)
    page.mouse.down()
    at = [x]

    def each(_: float) -> None:
        at[0] -= speed
        page.mouse.move(at[0], y)

    return each


def once(action: Callable[[], None]) -> Callable[[bool], None]:
    done: list[bool] = []

    def maybe(ready: bool) -> None:
        if ready and not done:
            done.append(True)
            action()

    return maybe


def main() -> None:
    (WORK / "shots").mkdir(parents=True, exist_ok=True)
    found = re.search(r"Password: (\S+)", (ROOT / ".run/demo.txt").read_text())
    assert found
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=os.environ.get("CHROMIUM") or None,
            args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
                  "--ignore-gpu-blocklist"],
        )  # fmt: skip
        page = browser.new_page(viewport={"width": 1600, "height": 900}, device_scale_factor=1.2)
        page.add_init_script(CLOCK)
        page.goto(f"{SITE}/login")
        page.fill("[name=email]", "demo@tracelens.dev")
        page.fill("[name=password]", found[1])
        page.click("button[type=submit]")
        page.wait_for_selector("nav", state="attached")

        def show(path: str, seconds: float = 7) -> None:
            page.goto(SITE + path)
            page.wait_for_timeout(seconds * 1000)

        show("/infrastructure")
        shoot(page, "name", orbit(page, 1.6))
        shoot(page, "read", orbit(page, 1.0))
        simulate("start", "payments", "database", "--seconds", "1500")
        try:
            failure(page, show)
        finally:
            simulate("stop")
        setup(page)


def failure(page: Page, show: Callable[..., None]) -> None:
    shoot(page, "fail", orbit(page, 0.9))
    show("/telemetry")
    shoot(page, "problem")
    show("/incidents")
    incident = page.locator("a[href^='/incidents/']", has_text="payments").first
    started = time.time()
    while time.time() - started < 300 and not incident.is_visible():
        page.wait_for_timeout(2000)
    address = incident.get_attribute("href") or ""
    show("/")
    shoot(page, "detect", orbit(page, 0.7, 800, 420))
    show(address)
    page.get_by_text("What happened, in order").wait_for(timeout=120_000)
    shoot(page, "gather")

    cite = centre(page.get_by_role("button", name=re.compile("^Show evidence L1$")).first)
    source = page.locator('section[aria-label^="Source of"] summary').first
    opened, expanded = once(lambda: page.mouse.click(*cite)), once(lambda: source.click())

    def click(k: float) -> None:
        glide(page, (cite[0] - 220, cite[1] + 160), cite, k / 0.28)
        opened(k > 0.32)
        if k > 0.62:
            page.wait_for_timeout(1)
            expanded(True)

    shoot(page, "source", click)

    show("/investigator")
    stops = [(900.0, 700.0)] + [
        centre(page.get_by_role("button", name=re.compile(f"^Show evidence {i}:"))) for i in ("L1", "M1")
    ] + [centre(page.get_by_text("payments", exact=True).last)]  # fmt: skip

    def follow(k: float) -> None:
        at = min(2, math.floor(k * 3))
        glide(page, stops[at], stops[at + 1], (k * 3 - at) / 0.45)

    shoot(page, "ai", follow)

    show("/history")
    page.get_by_label("Describe a problem").click()
    text = iter("database connections refused")
    count = [0]

    def type_slowly(k: float) -> None:
        count[0] += 1
        if k > 0.12 and count[0] % 3 == 0 and (letter := next(text, None)):
            page.keyboard.type(letter)

    shoot(page, "memory", type_slowly)


def setup(page: Page) -> None:
    """The commands from the README, then the limits from the README."""
    page.goto(f"{SITE}/login")
    page.evaluate("(html) => { document.body.innerHTML = html }", SETUP)
    page.wait_for_timeout(1500)
    total = sum(map(len, COMMANDS))

    def each(k: float) -> None:
        left, lines = int(min(1, k / 0.42) * total), []
        for command in COMMANDS:
            if left > 0:
                lines.append(f"<i>$</i> {command[:left]}")
            left -= len(command)
        page.evaluate(
            """([text, k]) => {
              const part = (a, b) => Math.max(0, Math.min(1, (k - a) / (b - a)))
              const commands = document.getElementById('commands')
              commands.innerHTML = text
              commands.style.opacity = 1 - part(0.5, 0.56)
              document.getElementById('limits').style.opacity = part(0.56, 0.62)
              document.querySelectorAll('li').forEach((li, i) => { li.style.opacity = part(0.6 + i * 0.05, 0.65 + i * 0.05) })
            }""",
            ["\n".join(lines), k],
        )

    shoot(page, "open", each)


if __name__ == "__main__":
    main()
