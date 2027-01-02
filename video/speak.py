"""Speak narration.json with Kokoro, an open text-to-speech model (Apache 2.0).

    pip install kokoro-onnx soundfile
    python video/speak.py kokoro-v1.0.onnx voices-v1.0.bin

The voice is generated. The film says so on its last card.
"""

import json
import os
import sys
from pathlib import Path

import numpy as np
import soundfile
from kokoro_onnx import Kokoro

out = Path(os.environ.get("VIDEO_WORK", "/tmp/film")) / "vo"
out.mkdir(parents=True, exist_ok=True)
kokoro = Kokoro(sys.argv[1], sys.argv[2])
for name, text in json.loads((Path(__file__).parent / "narration.json").read_text()):
    spoken = text.replace("TraceLens", "Trace Lens")
    sound, rate = kokoro.create(spoken, voice="bm_george", speed=1.0, lang="en-gb")
    soundfile.write(out / f"{name}.wav", np.trim_zeros(sound), rate)
