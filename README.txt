MovieBox Fast v1.5.2 — complete replacement

Files:
- manifest.json
- providers/moviebox-fast.js
- test.js (optional developer test harness)
- README.txt

Replace the repository files at the same paths and commit to main.
Nuvio install/update URL:
https://raw.githubusercontent.com/khan68171065-coder/Nuvio-plugin/main/manifest.json

Important:
- Nuvio loads manifest.json and providers/moviebox-fast.js.
- Nuvio does NOT load test.js. It is only a Node.js developer test harness.
- The addon keeps English, Hindi, original and unknown language streams when metadata is available, filters other tagged languages, and handles HLS alternate-audio master playlists when provided by the upstream source.
- A Hindi dub can only be offered if the upstream provider supplies that source or rendition.

Optional local check: run `node test.js` from the repository root.
