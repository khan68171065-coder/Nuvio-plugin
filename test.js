// Optional Node.js test harness for MovieBox Fast v1.5.2.
// Run from the repository root with: node test.js
// Nuvio does NOT load this file. It is only for local developer checks.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "manifest.json"), "utf8"));
if (!Array.isArray(manifest.scrapers) || manifest.scrapers.length !== 1) {
  throw new Error("Expected exactly one unified scraper");
}
const scraper = manifest.scrapers[0];
const code = fs.readFileSync(path.join(__dirname, scraper.filename), "utf8");

function loadPlugin(fetchFn) {
  const mod = { exports: {} };
  const sandbox = {
    module: mod, exports: mod.exports, fetch: fetchFn,
    console, Promise, RegExp, Array, Object, String, Number, Math, JSON, Error, Date,
    encodeURIComponent, parseInt, parseFloat, isNaN, setTimeout, clearTimeout
  };
  vm.runInNewContext(code, sandbox, { filename: scraper.filename });
  return mod.exports;
}
function assert(ok, message) {
  if (!ok) throw new Error(message);
}

(async () => {
  console.log(`Loaded ${manifest.name} v${manifest.version}`);

  // Audio guard unit test.
  const plugin = loadPlugin(async () => { throw new Error("Unexpected network request"); });
  const input = [
    { source:"VidRock Astra", url:"https://cdn.example/en.m3u8", fmt:"HLS", height:720, lang:"English", speedTag:"HLS", headers:{} },
    { source:"VidRock Astra", url:"https://cdn.example/hi.m3u8", fmt:"HLS", height:1080, lang:"Hindi", speedTag:"HLS", headers:{} },
    { source:"VidRock Astra", url:"https://cdn.example/orig.m3u8", fmt:"HLS", height:1080, lang:"Japanese Original Audio", speedTag:"HLS", headers:{} },
    { source:"VidRock Astra", url:"https://cdn.example/unknown.m3u8", fmt:"HLS", height:1080, lang:"Unknown", speedTag:"HLS", headers:{} },
    { source:"VidRock Astra", url:"https://cdn.example/ta.m3u8", fmt:"HLS", height:2160, lang:"Tamil Dubbed", speedTag:"HLS", headers:{} },
    { source:"VidRock Astra", url:"https://cdn.example/fr.m3u8", fmt:"HLS", height:2160, lang:"French", speedTag:"HLS", headers:{} }
  ];
  const out = plugin.formatStreams(input);
  const urls = out.map(s => s.url);
  assert(urls.length === 4, `Expected 4 retained streams, got ${urls.length}`);
  assert(!urls.includes("https://cdn.example/ta.m3u8"), "Tamil stream was not filtered");
  assert(!urls.includes("https://cdn.example/fr.m3u8"), "French stream was not filtered");
  assert(urls.includes("https://cdn.example/hi.m3u8"), "Hindi stream was filtered");
  assert(urls.includes("https://cdn.example/en.m3u8"), "English stream was filtered");
  assert(urls.includes("https://cdn.example/orig.m3u8"), "Original stream was filtered");
  assert(urls.includes("https://cdn.example/unknown.m3u8"), "Unknown stream was filtered");
  assert(/^1\.\s/.test(out[0].name), "Top result missing rank prefix");
  console.log("PASS audio guard and ranked output");

  // HLS alternate-audio implementation checks.
  assert(/function parseMasterAudioTracks\s*\(/.test(code), "Missing HLS alternate-audio parser");
  assert(/#EXT-X-MEDIA:/.test(code), "Missing EXT-X-MEDIA handling");
  assert(/parseMasterAudioTracks\s*\(\s*res\.text\s*\)/.test(code), "HLS parser is not wired to master playlist response");
  console.log("PASS HLS alternate-audio parser is present and connected");

  assert(scraper.filename === "providers/moviebox-fast.js", "Manifest scraper path mismatch");
  assert(fs.existsSync(path.join(__dirname, scraper.filename)), "Manifest target file missing");
  console.log("PASS manifest target");
  console.log("\nAll local checks passed.");
})().catch(err => {
  console.error("TEST FAILED:", err && err.stack ? err.stack : err);
  process.exit(1);
});
