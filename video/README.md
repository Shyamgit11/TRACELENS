# The film

It shows the real application while the sample shop fails, with a spoken explanation.

1. `speak.py` turns `narration.json` into speech with Kokoro, an open model. The voice is generated, and the film says so.
2. `film.py` films the running application. It uses only simulated telemetry.
3. `render.py` adds the captions, mixes the voice with music that it synthesises itself, and writes the film and its subtitles. `--tall` makes the version for phones.

Work files go to `$VIDEO_WORK`, by default `/tmp/film`. To change one sentence, edit `narration.json`, run `speak.py`, and then `render.py --only NAME`.
