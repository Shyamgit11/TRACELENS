# Videos

The trailer and the demonstration are drawn from screenshots of one real run of the sample shop.

- `trailer.html` paints the trailer as a function of time. `render.py` films it and synthesises the soundtrack.
- `demo.py` builds the technical demonstration.

Both read `$VIDEO_WORK` (default `/tmp/video`), which must hold the fonts, `recording.json`, `code.txt`, `commits.txt` and a `footage` folder. The footage is not in the repository because of its size. After a change of name or address, edit `REPO` in `trailer.html` and the last segment in `demo.py`.
