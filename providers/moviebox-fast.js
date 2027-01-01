// MovieBox Fast v1.5.1 — Ultra-fast unified single-section Nuvio plugin (English-first, 2-hop waterfall)
// Universal ES5 + Promise chains: compatible with NuvioMobile QuickJS, NuvioTV timerless QuickJS,
// NuvioTVSmart (LG webOS 5+/6+, Samsung Tizen 5.5 Node 4.4.3 / 6+), and NuvioDesktop.
//   Step 1: VidRock API (Astra + Lyra only; Nova skipped) -> parse ALL variants from Astra's <1KB master.m3u8
//           (1080p / 720p / 480p / 360p) + Lyra backup CDN -> 4+ streams in 2 total HTTP calls!
//   Step 2 (miss only): Vidora Prism JSON only (prefer direct MP4, verify max 1 HLS).
//   Step 3 (miss only): MovySX /seed + miami shard (seattle fallback only if miami empty).
// Sort fix: ASCII rank prefix ("1. ⚡ ...", "2. ...") keeps #1 strictly at the TOP under NuvioMobile's UTF-16 sort.
// Speed fix: precomputed AES-256 S-box + key schedule + loop-free MixColumns (zero runtime key expansion).

var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36";

// VidRock endpoints (Astra + Lyra only; Nova skipped due to PNG/WebP header wrapper + Referer 403)
var VIDROCK_SITE = "https://vidrock.net";

// Vidora Prism endpoint (Step 2 fallback only)
var VIDORA_SITE = "https://vidora.ac";
var VIDORA_STREAM = "https://stream.hls.lol";

// MovySX endpoints (Step 3 fallback only: miami -> seattle)
var MOVY_API = "https://api.wecollege.net";
var MOVY_REFERER = "https://www.movy.sx/";
var MOVY_ORIGIN = "https://www.movy.sx";
var MOVY_SHARDS = ["miami", "seattle"];

// Tight per-hop budgets (applied when timers exist; OkHttp enforces native timeout on timerless NuvioTV)
var VIDROCK_API_MS = 2500;
var PLAYLIST_MS = 2000;
var VIDORA_MS = 2800;
var MOVY_MS = 2200;
var MAX_RESULTS = 8;

// Disabled dead fallbacks: Vidora serves atlantic.bz block slates; MovySX times out upstream.
var ENABLE_VIDORA = false;
var ENABLE_MOVYSX = false;

// Audio guard: keep English/Hindi dubs and original/unknown audio; drop other dubbed-language variants.
var ENGLISH_AUDIO_ONLY = true;

var BANNED_AUDIO_TOKENS = {
  hindi: 1, hin: 1, tamil: 1, tam: 1, telugu: 1, tel: 1,
  malayalam: 1, mal: 1, kannada: 1, kan: 1, bengali: 1, ben: 1,
  punjabi: 1, pan: 1, marathi: 1, mar: 1, gujarati: 1, guj: 1, urdu: 1, urd: 1,
  french: 1, fre: 1, fra: 1, vf: 1, vff: 1, truefrench: 1,
  german: 1, ger: 1, deu: 1, deutsch: 1,
  spanish: 1, spa: 1, espanol: 1, latino: 1, castellano: 1,
  italian: 1, ita: 1, italiano: 1,
  portuguese: 1, por: 1, dublado: 1,
  russian: 1, rus: 1, turkish: 1, tur: 1, arabic: 1, ara: 1,
  polish: 1, pol: 1, dutch: 1, dut: 1, nld: 1,
  indonesian: 1, ind: 1, vietnamese: 1, vie: 1, thai: 1, tha: 1,
};
var BANNED_AUDIO_PHRASES = [
  " tamil dub ", " tamil dubbed ",
  " telugu dub ", " telugu dubbed ",
  " french dub ", " german dub ", " spanish dub "
];
var ENGLISH_AUDIO_TOKENS = { en: 1, eng: 1, english: 1, hindi: 1, hin: 1 };
var ENGLISH_AUDIO_PHRASES = [" eng dub ", " english dub ", " english audio ", " hindi dub ", " hindi dubbed ", " hindi audio "];
var ORIGINAL_AUDIO_PHRASES = [" original ", " original audio ", " original language ", " original track ", " multi audio original "];

function classifyEnglishGuardStream(s) {
  var fields = [
    s && s.lang,
    s && s.language,
    s && s.name,
    s && s.title,
    s && s.description,
    s && s.filename,
    s && s.quality,
    s && s.source
  ];
  var padded = " ";
  var hasBanned = false;
  var hasEnglish = false;
  for (var f = 0; f < fields.length; f++) {
    var raw = String(fields[f] || "").toLowerCase();
    if (!raw) continue;
    var tok = "";
    for (var i = 0; i <= raw.length; i++) {
      var code = i < raw.length ? raw.charCodeAt(i) : 32;
      var isAlphaNum = (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
      if (isAlphaNum) {
        tok += raw.charAt(i);
      } else if (tok) {
        if (BANNED_AUDIO_TOKENS[tok]) hasBanned = true;
        if (ENGLISH_AUDIO_TOKENS[tok]) hasEnglish = true;
        padded += tok + " ";
        tok = "";
      }
    }
  }
  // Hindi is intentionally allowed; other explicitly tagged dubbed languages are not.
  // Check disallowed tags before English so mixed labels cannot bypass the guard.
  var hasHindi = /\b(hindi|hin)\b/.test(padded);
  if (hasBanned && !hasHindi) return "banned";
  for (var op = 0; op < ORIGINAL_AUDIO_PHRASES.length; op++) {
    if (padded.indexOf(ORIGINAL_AUDIO_PHRASES[op]) !== -1) return "original";
  }
  for (var ep = 0; ep < ENGLISH_AUDIO_PHRASES.length; ep++) {
    if (padded.indexOf(ENGLISH_AUDIO_PHRASES[ep]) !== -1) return "english";
  }
  if (hasEnglish || hasHindi) return "english_or_hindi";
  for (var bp = 0; bp < BANNED_AUDIO_PHRASES.length; bp++) {
    if (padded.indexOf(BANNED_AUDIO_PHRASES[bp]) !== -1) return "banned";
  }
  return "unknown";
}

// Pure ES5 O(n) filter: keeps English/Hindi, original and unknown audio; removes other tagged languages.
function applyEnglishAudioGuard(list) {
  if (!ENGLISH_AUDIO_ONLY || !list || !list.length) return list || [];
  try {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (classifyEnglishGuardStream(s) !== "banned") out.push(s);
    }
    return out;
  } catch (e) {
    return list;
  }
}

// Placeholder HLS guard
var PLACEHOLDER_MAX_SEGMENTS = 24;
var PLACEHOLDER_MAX_SECONDS = 180;
var MIN_MEDIA_PLAYLIST_BYTES = 1024;

// mvm1 cipher constants
var CIPHER_SLOTS = 61;
var CIPHER_MS = 2654435769;
var CIPHER_ACC_XOR = 2779096485;
var B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// NuvioTV's Android QuickJS runtime omits setTimeout/clearTimeout; guard every timer call.
var HAS_TIMERS = typeof setTimeout === "function" && typeof clearTimeout === "function";

function nowMs() {
  return Date.now ? Date.now() : new Date().getTime();
}

function withTimeout(promise, ms) {
  if (!HAS_TIMERS) return promise;
  return new Promise(function (resolve, reject) {
    var done = false;
    var timer = setTimeout(function () {
      if (!done) {
        done = true;
        reject(new Error("timeout"));
      }
    }, ms);
    promise.then(
      function (v) {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(v);
        }
      },
      function (e) {
        if (!done) {
          done = true;
          clearTimeout(timer);
          reject(e);
        }
      }
    );
  });
}

function getHost(url) {
  var m = String(url || "").match(/^https?:\/\/([^/:?#]+)/i);
  return m ? m[1].toLowerCase() : "";
}

function isSafeHttpsUrl(url) {
  if (!/^https:\/\//i.test(url)) return false;
  var h = getHost(url);
  if (!h || h === "localhost" || /\.local$/.test(h)) return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return false;
  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(h)) return false;
  return true;
}

function isHlsLolHost(url) {
  var h = getHost(url);
  return h === "hls.lol" || /\.hls\.lol$/.test(h);
}

function containsPlaceholderMarker(text) {
  var low = String(text || "").toLowerCase();
  return (
    low.indexOf("stand-in") !== -1 ||
    low.indexOf("stand_in") !== -1 ||
    low.indexOf("standin") !== -1 ||
    low.indexOf("placeholder") !== -1
  );
}

function firstHlsVariant(master) {
  var lines = String(master || "").split(/\r?\n/);
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].trim().indexOf("#EXT-X-STREAM-INF") === 0) {
      for (var j = i + 1; j < lines.length; j++) {
        var cand = lines[j].trim();
        if (cand && cand.charAt(0) !== "#") return cand;
      }
    }
  }
  return null;
}

function resolveUrl(base, rel) {
  var r = String(rel || "").trim();
  if (!r) return "";
  if (/^https?:\/\//i.test(r)) return r;
  if (r.indexOf("//") === 0) {
    var proto = String(base || "").match(/^(https?:)/i);
    return (proto ? proto[1] : "https:") + r;
  }
  var originM = String(base || "").match(/^(https?:\/\/[^/?#]+)/i);
  if (!originM) return r;
  var origin = originM[1];
  if (r.charAt(0) === "/") return origin + r;
  var noHash = String(base || "").split("#")[0].split("?")[0];
  var slash = noHash.lastIndexOf("/");
  var dir = slash >= origin.length ? noHash.slice(0, slash + 1) : origin + "/";
  return dir + r;
}

function parseMasterAudioTracks(master) {
  var lines = String(master || "").split(/\r?\n/);
  var tracks = [];
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line.indexOf("#EXT-X-MEDIA:") !== 0 || !/TYPE=AUDIO/i.test(line)) continue;
    function attr(name) {
      var re = new RegExp("(?:^|,)\\s*" + name + "=\\\"([^\\\"]*)\\\"", "i");
      var m = line.substring(line.indexOf(":") + 1).match(re);
      if (m) return m[1];
      re = new RegExp("(?:^|,)\\s*" + name + "=([^,]*)", "i");
      m = line.substring(line.indexOf(":") + 1).match(re);
      return m ? String(m[1]).trim() : "";
    }
    var lang = attr("LANGUAGE") || attr("ASSOC-LANGUAGE") || "Unknown";
    var name = attr("NAME") || lang;
    tracks.push({ language: lang, name: name, groupId: attr("GROUP-ID"), uri: attr("URI") });
  }
  return tracks;
}

function parseMasterVariants(master, baseUrl) {
  var lines = String(master || "").split(/\r?\n/);
  var variants = [];
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line.indexOf("#EXT-X-STREAM-INF") !== 0) continue;
    var bwM = line.match(/BANDWIDTH=(\d+)/);
    var resM = line.match(/RESOLUTION=(\d+)x(\d+)/);
    var bw = bwM ? parseInt(bwM[1], 10) : 0;
    var w = resM ? parseInt(resM[1], 10) : 0;
    var h = resM ? parseInt(resM[2], 10) : 0;
    var uri = "";
    for (var j = i + 1; j < lines.length; j++) {
      var cand = lines[j].trim();
      if (cand && cand.charAt(0) !== "#") {
        uri = cand;
        break;
      }
    }
    if (!uri) continue;
    var absUrl = resolveUrl(baseUrl, uri);
    if (!isSafeHttpsUrl(absUrl)) continue;
    var height = heightFromDims(w, h, absUrl);
    variants.push({ bw: bw, w: w, h: h, height: height, url: absUrl });
  }
  // Highest resolution first, then highest bandwidth
  variants.sort(function (a, b) {
    if (b.height !== a.height) return b.height - a.height;
    return b.bw - a.bw;
  });
  // Keep best variant per distinct resolution tier
  var seenH = {};
  var out = [];
  for (var k = 0; k < variants.length; k++) {
    if (seenH[variants[k].height]) continue;
    seenH[variants[k].height] = true;
    out.push(variants[k]);
  }
  return out;
}

function heightFromDims(w, h, url) {
  if (w >= 3200 || h >= 1800) return 2160;
  if (w >= 2400 || h >= 1300) return 1440;
  if (w >= 1600 || h >= 900) return 1080;
  if (w >= 1100 || h >= 600) return 720;
  if (w >= 760 || h >= 420) return 480;
  if (w >= 500 || h >= 240) return 360;
  return parseHeight("", url);
}

function isSuspiciousM3u8(text) {
  var trimmed = String(text || "").replace(/^\s+/, "");
  if (trimmed.indexOf("#EXTM3U") !== 0 || containsPlaceholderMarker(text)) return true;
  if (text.indexOf("#EXT-X-STREAM-INF") !== -1) return !firstHlsVariant(text);
  if (text.length < MIN_MEDIA_PLAYLIST_BYTES) return true;
  var lines = text.split(/\r?\n/);
  var segs = 0;
  var total = 0;
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line.indexOf("#EXTINF:") === 0) {
      var dur = parseFloat(line.slice(8).split(",")[0]);
      if (!isNaN(dur)) {
        segs++;
        total += dur;
      }
    }
  }
  return segs > 0 && segs <= PLACEHOLDER_MAX_SEGMENTS && total <= PLACEHOLDER_MAX_SECONDS;
}

function parseHeight(raw, url) {
  var comb = (String(raw || "") + " " + String(url || "")).toLowerCase();
  if (comb.indexOf("2160") !== -1 || comb.indexOf("4k") !== -1 || comb.indexOf("uhd") !== -1) return 2160;
  if (comb.indexOf("1440") !== -1 || comb.indexOf("2k") !== -1) return 1440;
  if (comb.indexOf("1080") !== -1 || comb.indexOf("fhd") !== -1) return 1080;
  if (comb.indexOf("720") !== -1) return 720;
  if (comb.indexOf("480") !== -1) return 480;
  if (comb.indexOf("360") !== -1) return 360;
  return 1080;
}

function normalizeLang(raw, strictUnknown) {
  var s = String(raw || "").trim();
  if (!s) return "Unknown";
  var low = s.toLowerCase();
  if (/\b(en|eng|english)\b/.test(low)) return "English";
  if (/\b(ja|jpn|japanese)\b/.test(low)) return "Japanese";
  if (/\b(es|spa|spanish)\b/.test(low)) return "Spanish";
  if (/\b(fr|fre|fra|french)\b/.test(low)) return "French";
  if (/\b(ko|kor|korean)\b/.test(low)) return "Korean";
  if (/\b(original)\b/.test(low)) return "Original";
  if (/\b(hi|hin|hindi)\b/.test(low)) return "Hindi";
  if (/\b(ta|tam|tamil)\b/.test(low)) return "Tamil";
  if (/\b(te|tel|telugu)\b/.test(low)) return "Telugu";
  return strictUnknown ? "Unknown" : s;
}

function isRegionalOnly(lang) {
  var l = String(lang || "").toLowerCase();
  return l === "hindi" || l === "tamil" || l === "telugu";
}

function isEnglishOrOriginal(lang) {
  var l = String(lang || "").toLowerCase();
  return l === "english" || l === "original" || l === "japanese" || l === "spanish" || l === "french" || l === "korean";
}

// ── Pure-JS Base64URL, UTF-8, AES-256-CTR & mvm1 cipher (zero Buffer/atob/TextEncoder/CryptoJS) ──

function b64urlToBytes(input) {
  var str = String(input || "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  var out = [];
  var i = 0;
  while (i < str.length) {
    var c1 = B64_CHARS.indexOf(str.charAt(i++));
    var c2 = i < str.length ? B64_CHARS.indexOf(str.charAt(i++)) : -1;
    var c3 = i < str.length ? B64_CHARS.indexOf(str.charAt(i++)) : -1;
    var c4 = i < str.length ? B64_CHARS.indexOf(str.charAt(i++)) : -1;
    if (c1 < 0 || c2 < 0) break;
    out.push(((c1 << 2) | (c2 >> 4)) & 255);
    if (c3 >= 0) {
      out.push((((c2 & 15) << 4) | (c3 >> 2)) & 255);
      if (c4 >= 0) out.push((((c3 & 3) << 6) | c4) & 255);
    }
  }
  return out;
}

function utf8BytesToString(bytes) {
  var out = "";
  var i = 0;
  while (i < bytes.length) {
    var b1 = bytes[i++];
    if (b1 < 128) {
      out += String.fromCharCode(b1);
    } else if (b1 >= 192 && b1 < 224) {
      out += String.fromCharCode(((b1 & 31) << 6) | (bytes[i++] & 63));
    } else if (b1 >= 224 && b1 < 240) {
      var c2 = bytes[i++] & 63;
      var c3 = bytes[i++] & 63;
      out += String.fromCharCode(((b1 & 15) << 12) | (c2 << 6) | c3);
    } else {
      var d2 = bytes[i++] & 63;
      var d3 = bytes[i++] & 63;
      var d4 = bytes[i++] & 63;
      var cp = (((b1 & 7) << 18) | (d2 << 12) | (d3 << 6) | d4) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

function stringToUtf8Bytes(str) {
  var bytes = [];
  for (var i = 0; i < str.length; i++) {
    var cp = str.charCodeAt(i);
    if (cp < 128) bytes.push(cp);
    else if (cp < 2048) bytes.push(192 | (cp >> 6), 128 | (cp & 63));
    else bytes.push(224 | (cp >> 12), 128 | ((cp >> 6) & 63), 128 | (cp & 63));
  }
  return bytes;
}

// Precomputed AES-256 S-box & VidRock key schedule (zero runtime key expansion, loop-free MixColumns)
var AES_SBOX = [99,124,119,123,242,107,111,197,48,1,103,43,254,215,171,118,202,130,201,125,250,89,71,240,173,212,162,175,156,164,114,192,183,253,147,38,54,63,247,204,52,165,229,241,113,216,49,21,4,199,35,195,24,150,5,154,7,18,128,226,235,39,178,117,9,131,44,26,27,110,90,160,82,59,214,179,41,227,47,132,83,209,0,237,32,252,177,91,106,203,190,57,74,76,88,207,208,239,170,251,67,77,51,133,69,249,2,127,80,60,159,168,81,163,64,143,146,157,56,245,188,182,218,33,16,255,243,210,205,12,19,236,95,151,68,23,196,167,126,61,100,93,25,115,96,129,79,220,34,42,144,136,70,238,184,20,222,94,11,219,224,50,58,10,73,6,36,92,194,211,172,98,145,149,228,121,231,200,55,109,141,213,78,169,108,86,244,234,101,122,174,8,186,120,37,46,28,166,180,198,232,221,116,31,75,189,139,138,112,62,181,102,72,3,246,14,97,53,87,185,134,193,29,158,225,248,152,17,105,217,142,148,155,30,135,233,206,85,40,223,140,161,137,13,191,230,66,104,65,153,45,15,176,84,187,22];
var VIDROCK_KEY_SCHEDULE = [127,62,156,42,139,93,31,78,106,156,59,125,46,95,138,28,75,109,158,47,90,140,27,77,126,159,42,92,139,29,78,127,218,17,78,23,81,76,81,89,59,208,106,36,21,143,224,56,18,30,127,40,72,146,100,101,54,13,78,57,189,16,0,70,18,114,20,109,67,62,69,52,120,238,47,16,109,97,207,40,46,241,245,28,102,99,145,121,80,110,223,64,237,126,223,6,229,236,123,56,166,210,62,12,222,60,17,28,179,93,222,52,67,189,232,4,37,222,121,125,117,176,166,61,152,206,121,59,102,90,153,126,192,136,167,114,30,180,182,110,173,233,104,90,214,163,173,186,243,125,212,199,134,205,114,250,30,3,11,193,13,113,225,12,205,249,70,126,211,77,240,16,126,164,152,74,37,234,235,108,214,151,63,171,80,90,77,81,78,89,70,144,230,43,129,35,43,210,199,93,248,159,55,77,134,59,175,7,97,8,146,169,183,159,173,2,231,197,224,83,169,156,166,195,120,15,175,240,83,221,104,173,171,66,95,224,45,121,240,231];

function aes256EncryptBlock(input, schedule) {
  var sbox = AES_SBOX;
  var s = input.slice(0, 16);
  var i, r, c, t, o, a0, a1, a2, a3, x0, x1, x2, x3, base;
  for (i = 0; i < 16; i++) s[i] ^= schedule[i];
  for (r = 1; r <= 14; r++) {
    for (i = 0; i < 16; i++) s[i] = sbox[s[i]];
    t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
    t = s[2]; s[2] = s[10]; s[10] = t;
    t = s[6]; s[6] = s[14]; s[14] = t;
    t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
    if (r !== 14) {
      for (c = 0; c < 4; c++) {
        o = c * 4;
        a0 = s[o]; a1 = s[o + 1]; a2 = s[o + 2]; a3 = s[o + 3];
        x0 = ((a0 << 1) ^ ((a0 & 128) ? 27 : 0)) & 255;
        x1 = ((a1 << 1) ^ ((a1 & 128) ? 27 : 0)) & 255;
        x2 = ((a2 << 1) ^ ((a2 & 128) ? 27 : 0)) & 255;
        x3 = ((a3 << 1) ^ ((a3 & 128) ? 27 : 0)) & 255;
        s[o] = x0 ^ x1 ^ a1 ^ a2 ^ a3;
        s[o + 1] = a0 ^ x1 ^ x2 ^ a2 ^ a3;
        s[o + 2] = a0 ^ a1 ^ x2 ^ x3 ^ a3;
        s[o + 3] = x0 ^ a0 ^ a1 ^ a2 ^ x3;
      }
    }
    base = r * 16;
    for (i = 0; i < 16; i++) s[i] ^= schedule[base + i];
  }
  return s;
}

function decryptVidrockUrl(b64url) {
  var raw = b64urlToBytes(b64url);
  if (raw.length <= 28) throw new Error("short vidrock payload");
  var ctLen = raw.length - 28; // skip 12B IV prefix and 16B tag suffix
  var out = new Array(ctLen);
  var ctrBlock = new Array(16);
  for (var i = 0; i < 12; i++) ctrBlock[i] = raw[i];
  var counter = 2;
  for (var pos = 0; pos < ctLen; pos += 16) {
    ctrBlock[12] = (counter >>> 24) & 255;
    ctrBlock[13] = (counter >>> 16) & 255;
    ctrBlock[14] = (counter >>> 8) & 255;
    ctrBlock[15] = counter & 255;
    var ks = aes256EncryptBlock(ctrBlock, VIDROCK_KEY_SCHEDULE);
    var n = Math.min(16, ctLen - pos);
    for (var j = 0; j < n; j++) out[pos + j] = raw[12 + pos + j] ^ ks[j];
    counter = (counter + 1) >>> 0;
  }
  return utf8BytesToString(out);
}

function imul(a, b) {
  return Math.imul ? Math.imul(a | 0, b | 0) >>> 0 : (((a & 0xffff) * b) + ((((a >>> 16) * b) & 0xffff) << 16)) >>> 0;
}

function rotl(x, n) {
  var s = n & 31;
  return s === 0 ? (x >>> 0) : (((x << s) | (x >>> (32 - s))) >>> 0);
}

function mixHash(l) {
  l = l >>> 0;
  l = (l ^ (l >>> 16)) >>> 0;
  l = imul(l, 2246822507);
  l = (l ^ (l >>> 13)) >>> 0;
  l = imul(l, 3266489909);
  return (l ^ (l >>> 16)) >>> 0;
}

function fnvSeed(s) {
  var o = 2166136261;
  var bytes = stringToUtf8Bytes(s);
  for (var i = 0; i < bytes.length; i++) o = imul((o ^ bytes[i]) >>> 0, 16777619);
  return mixHash(o);
}

function decryptMovysx(enc, seed, tmdbIdNum) {
  if (!enc || !seed) throw new Error("empty payload");
  var raw = b64urlToBytes(String(enc).trim());
  if (raw.length < 4) throw new Error("short payload");
  var slots = new Array(CIPHER_SLOTS);
  var present = new Array(CIPHER_SLOTS);
  for (var z = 0; z < CIPHER_SLOTS; z++) { slots[z] = 0; present[z] = false; }
  var stateI = mixHash((fnvSeed(seed) ^ mixHash((tmdbIdNum ^ CIPHER_MS) >>> 0)) >>> 0);
  for (var r = 0; r < 8; r++) {
    var n = stateI % CIPHER_SLOTS;
    stateI = rotl((stateI + CIPHER_MS) >>> 0, 7 + (r & 7));
    slots[n] = (stateI ^ mixHash(stateI)) >>> 0;
    present[n] = true;
    stateI = mixHash((stateI + n) >>> 0);
  }
  var acc = mixHash((stateI ^ CIPHER_ACC_XOR) >>> 0);
  var offset = 0;
  var idx = 0;
  while (idx < raw.length) {
    var rr = acc % CIPHER_SLOTS;
    var neg = present[rr] ? 0xffffffff : 0;
    var u = slots[rr];
    var d = imul(CIPHER_MS, (offset + 1) >>> 0);
    var x = (u ^ d) >>> 0;
    var g = ((acc ^ x) | (acc & x & neg)) >>> 0;
    g = (rotl((g + acc) >>> 0, rr & 31) ^ rotl(acc, (rr * 7) & 31)) >>> 0;
    acc = mixHash((g + CIPHER_MS) >>> 0);
    slots[rr] = acc;
    present[rr] = true;
    offset = (offset + 1) >>> 0;
    for (var k = 0; k < 4 && idx < raw.length; k++) {
      raw[idx] = raw[idx] ^ ((acc >>> (8 * k)) & 255);
      idx++;
    }
  }
  if (raw[0] !== 109 || raw[1] !== 118 || raw[2] !== 109 || raw[3] !== 49) {
    throw new Error("bad magic");
  }
  return utf8BytesToString(raw.slice(4));
}

// ── Step 1: VidRock Primary (2 HTTP calls on Astra hit; skips Lyra 232KB fetch unless Astra fails) ──

function fetchPlaylistMeta(url) {
  var t0 = nowMs();
  return withTimeout(
    fetch(url, { headers: { "User-Agent": UA } }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.text().then(function (text) {
        return { text: text, ms: Math.round(nowMs() - t0) };
      });
    }),
    PLAYLIST_MS
  );
}

function tryVidrock(idStr, isTv, se, ep) {
  var epPath = isTv ? "tv/" + encodeURIComponent(idStr) + "/" + se + "/" + ep : "movie/" + encodeURIComponent(idStr);
  var apiUrl = VIDROCK_SITE + "/api/" + epPath;
  var tApi = nowMs();

  return withTimeout(
    fetch(apiUrl, {
      headers: {
        "User-Agent": UA,
        "Referer": VIDROCK_SITE + "/",
        "Origin": VIDROCK_SITE,
        "Accept": "application/json"
      }
    }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.text();
    }),
    VIDROCK_API_MS
  ).then(function (rawBody) {
    if (!rawBody || rawBody.charAt(0) !== "{") return [];
    var payload = JSON.parse(rawBody);
    if (!payload || typeof payload !== "object") return [];
    var apiMs = Math.round(nowMs() - tApi);

    var astraEnt = payload.Astra && payload.Astra.url ? payload.Astra : null;
    var lyraEnt = payload.Lyra && payload.Lyra.url ? payload.Lyra : null;
    var astraUrl = "";
    var lyraUrl = "";
    if (astraEnt) {
      try {
        var du = /^https?:\/\//i.test(astraEnt.url) ? astraEnt.url : decryptVidrockUrl(astraEnt.url);
        if (isSafeHttpsUrl(du)) astraUrl = du;
      } catch (e) {}
    }
    if (lyraEnt) {
      try {
        var lu = /^https?:\/\//i.test(lyraEnt.url) ? lyraEnt.url : decryptVidrockUrl(lyraEnt.url);
        if (isSafeHttpsUrl(lu)) lyraUrl = lu;
      } catch (e) {}
    }

    // Diagnostic build: never assume a missing provider language is English.
    // Preserve the raw API value so Nuvio results can reveal what VidRock supplied.
    var astraRawLang = astraEnt && astraEnt.language != null && String(astraEnt.language).trim()
      ? String(astraEnt.language).trim().slice(0, 48) : "MISSING";
    var lyraRawLang = lyraEnt && lyraEnt.language != null && String(lyraEnt.language).trim()
      ? String(lyraEnt.language).trim().slice(0, 48) : "MISSING";
    var astraLang = astraEnt ? normalizeLang(astraRawLang, true) : "NO SOURCE";
    var lyraLang = lyraEnt ? normalizeLang(lyraRawLang, true) : "NO SOURCE";

    function verifyLyraOnly() {
      if (!lyraUrl) return Promise.resolve([]);
      return fetchPlaylistMeta(lyraUrl).then(function (res) {
        if (String(res.text || "").replace(/^\s+/, "").indexOf("#EXTM3U") !== 0 || containsPlaceholderMarker(res.text)) {
          return [];
        }
        return [{
          source: "VidRock Lyra",
          url: lyraUrl,
          fmt: "HLS",
          isMp4: false,
          height: parseHeight("", lyraUrl),
          lang: lyraLang,
          rawLang: lyraRawLang,
          speedTag: "HLS • " + res.ms + "ms",
          headers: { "User-Agent": UA }
        }];
      }).catch(function () { return []; });
    }

    if (!astraUrl) return verifyLyraOnly();

    // Verify ONLY Astra's tiny (<1KB) master playlist — 2 total HTTP calls on typical hit!
    return fetchPlaylistMeta(astraUrl).then(function (res) {
      var trimmed = String(res.text || "").replace(/^\s+/, "");
      if (trimmed.indexOf("#EXTM3U") !== 0 || containsPlaceholderMarker(res.text)) {
        return verifyLyraOnly();
      }
      var audioTracks = parseMasterAudioTracks(res.text);
      var variants = parseMasterVariants(res.text, astraUrl);
      var out = [];
      if (audioTracks.length) {
        // Keep the HLS master intact: child variant URLs can discard alternate audio renditions.
        var audioNames = [];
        for (var ai = 0; ai < audioTracks.length; ai++) {
          audioNames.push(audioTracks[ai].name + " (" + audioTracks[ai].language + ")");
        }
        out.push({
          source: "VidRock Astra",
          url: astraUrl,
          fmt: "HLS",
          isMp4: false,
          height: variants.length ? variants[0].height : parseHeight("", astraUrl),
          lang: astraLang,
          rawLang: astraRawLang,
          audioTracks: audioNames.join(", "),
          speedTag: "HLS • " + res.ms + "ms • alternate audio: " + audioTracks.length,
          headers: { "User-Agent": UA }
        });
      } else if (variants.length) {
        // Emit every distinct quality tier from Astra's <1KB master (0 extra HTTP calls!)
        for (var vi = 0; vi < variants.length; vi++) {
          var v = variants[vi];
          out.push({
            source: "VidRock Astra",
            url: v.url,
            fmt: "HLS",
            isMp4: false,
            height: v.height,
            lang: astraLang,
            rawLang: astraRawLang,
            speedTag: "HLS • " + res.ms + "ms (api " + apiMs + "ms)",
            headers: { "User-Agent": UA } // verified bare 206 (no Referer/Origin needed)
          });
        }
      } else {
        out.push({
          source: "VidRock Astra",
          url: astraUrl,
          fmt: "HLS",
          isMp4: false,
          height: parseHeight("", astraUrl),
          lang: astraLang,
            rawLang: astraRawLang,
          speedTag: "HLS • " + res.ms + "ms (api " + apiMs + "ms)",
          headers: { "User-Agent": UA }
        });
      }
      // Emit Lyra as unprobed backup CDN (0 extra HTTP calls; skips 232KB base64 bridge decode!)
      if (lyraUrl) {
        var lyraItem = {
          source: "VidRock Lyra",
          url: lyraUrl,
          fmt: "HLS",
          isMp4: false,
          height: parseHeight("", lyraUrl),
          lang: lyraLang,
          rawLang: lyraRawLang,
          speedTag: "HLS • Backup",
          headers: { "User-Agent": UA }
        };
        // Place Lyra right after same-or-higher Astra tiers so top quality stays #1
        var insertAt = out.length;
        for (var li = 0; li < out.length; li++) {
          if (out[li].height < lyraItem.height) {
            insertAt = li;
            break;
          }
        }
        out.splice(insertAt, 0, lyraItem);
      }
      return out;
    }).catch(function () {
      return verifyLyraOnly();
    });
  }).catch(function () { return []; });
}

// ── Step 2: Vidora Prism Fallback (1 JSON call; skips Aphrodite + Natsuki subs) ──

function rankFallbackStream(s) {
  var score = 0;
  var l = s.lang.toLowerCase();
  if (l === "english") score += 2000;
  else if (isEnglishOrOriginal(s.lang)) score += 1400;
  else if (!isRegionalOnly(s.lang)) score += 1100;
  else score -= 1000;
  if (s.height >= 2160) score += 620;
  else if (s.height >= 1440) score += 580;
  else if (s.height >= 1080) score += 550;
  else if (s.height >= 720) score += 280;
  else score += 50;
  if (s.isMp4) score += 260;
  return score;
}

function dedupAndCap(list) {
  var seenUrl = {};
  var seenCard = {};
  var out = [];
  for (var i = 0; i < list.length && out.length < MAX_RESULTS; i++) {
    var s = list[i];
    if (!s || !s.url || seenUrl[s.url]) continue;
    var ck = s.source + "|" + s.height + "|" + s.fmt + "|" + s.lang;
    if (seenCard[ck]) continue;
    seenUrl[s.url] = true;
    seenCard[ck] = true;
    out.push(s);
  }
  return out;
}

function tryVidoraPrism(idStr, isTv, se, ep) {
  var url = isTv
    ? VIDORA_STREAM + "/mbox?tmdbId=" + encodeURIComponent(idStr) + "&type=tv&seasonId=" + se + "&episodeId=" + ep
    : VIDORA_STREAM + "/mbox?tmdbId=" + encodeURIComponent(idStr) + "&type=movie";
  var t0 = nowMs();

  return withTimeout(
    fetch(url, {
      headers: {
        "User-Agent": UA,
        "Referer": VIDORA_SITE + "/",
        "Origin": VIDORA_SITE,
        "Accept": "application/json"
      }
    }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }),
    VIDORA_MS
  ).then(function (payload) {
    var ms = Math.round(nowMs() - t0);
    var tracks = Array.isArray(payload && payload.tracks) ? payload.tracks : [];
    var mp4s = [];
    var hls = [];
    for (var i = 0; i < tracks.length; i++) {
      var tr = tracks[i];
      var u = String((tr && tr.url) || "").trim();
      if (!u || !isSafeHttpsUrl(u)) continue;
      if (containsPlaceholderMarker(u) || containsPlaceholderMarker(tr.quality) || containsPlaceholderMarker(tr.lang)) continue;
      var kind = String((tr && tr.kind) || "").toLowerCase();
      var low = u.toLowerCase();
      if (kind === "dash" || kind === "mpd" || low.indexOf(".mpd") !== -1) continue;
      var isMp4 = kind === "mp4" || (kind !== "hls" && kind !== "m3u8" && low.indexOf(".mp4") !== -1);
      var headers = { "User-Agent": UA };
      if (isHlsLolHost(u)) headers["Referer"] = VIDORA_SITE + "/";
      var item = {
        source: "Vidora",
        url: u,
        fmt: isMp4 ? "MP4" : "HLS",
        isMp4: isMp4,
        height: parseHeight(tr.quality, u),
        lang: normalizeLang(tr.lang),
        speedTag: (isMp4 ? "MP4" : "HLS") + " • " + ms + "ms",
        headers: headers
      };
      if (isMp4) mp4s.push(item);
      else hls.push(item);
    }

    // Prefer direct MP4 immediately (0 extra verification HTTP calls!)
    if (mp4s.length) {
      var hasGlobal = mp4s.some(function (s) { return !isRegionalOnly(s.lang); });
      if (hasGlobal) mp4s = mp4s.filter(function (s) { return !isRegionalOnly(s.lang); });
      mp4s.sort(function (a, b) { return rankFallbackStream(b) - rankFallbackStream(a); });
      return dedupAndCap(mp4s);
    }

    if (!hls.length) return [];
    var hasGlobalHls = hls.some(function (s) { return !isRegionalOnly(s.lang); });
    if (hasGlobalHls) hls = hls.filter(function (s) { return !isRegionalOnly(s.lang); });
    hls.sort(function (a, b) { return rankFallbackStream(b) - rankFallbackStream(a); });

    // Verify at most the top 1 HLS playlist (avoid fan-out)
    var top = hls[0];
    return withTimeout(
      fetch(top.url, {
        headers: { "User-Agent": UA, "Referer": VIDORA_SITE + "/", "Origin": VIDORA_SITE }
      }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.text();
      }),
      PLAYLIST_MS
    ).then(function (text) {
      var trimmed = String(text || "").replace(/^\s+/, "");
      if (trimmed.indexOf("#EXTM3U") !== 0 || containsPlaceholderMarker(text)) return [];
      if (text.indexOf("#EXT-X-STREAM-INF") === -1 && isSuspiciousM3u8(text)) return [];
      return [top];
    }).catch(function () { return []; });
  }).catch(function () { return []; });
}

// ── Step 3: MovySX Fallback (miami ONLY, then seattle ONLY if empty) ──

function fetchMovyShard(shard, qs, seed, tmdbIdNum) {
  var t0 = nowMs();
  return withTimeout(
    fetch(MOVY_API + "/" + shard + "/sources?" + qs, {
      headers: {
        "User-Agent": UA,
        "Referer": MOVY_REFERER,
        "Origin": MOVY_ORIGIN,
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "en-US,en;q=0.9"
      }
    }).then(function (r) { return r.ok ? r.text() : null; }),
    MOVY_MS
  ).then(function (body) {
    if (!body) return [];
    var ms = Math.round(nowMs() - t0);
    var payload = JSON.parse(decryptMovysx(body, seed, tmdbIdNum));
    var sources = Array.isArray(payload && payload.sources) ? payload.sources : [];
    var out = [];
    for (var k = 0; k < sources.length; k++) {
      var src = sources[k];
      var u = String((src && (src.url || src.file)) || "").trim();
      if (!u || !isSafeHttpsUrl(u)) continue;
      var qStr = String((src && src.quality) || "auto");
      var langStr = String((src && (src.lang || src.language)) || "");
      var isMp4 = u.toLowerCase().indexOf(".mp4") !== -1;
      out.push({
        source: "MovySX",
        url: u,
        fmt: isMp4 ? "MP4" : "HLS",
        isMp4: isMp4,
        height: parseHeight(qStr, u),
        lang: normalizeLang(qStr + " " + langStr, true),
        speedTag: (isMp4 ? "MP4" : "HLS") + " • " + ms + "ms",
        headers: {
          "User-Agent": UA,
          "Referer": MOVY_REFERER,
          "Origin": MOVY_ORIGIN
        }
      });
    }
    var hasGlobal = out.some(function (s) { return !isRegionalOnly(s.lang); });
    if (hasGlobal) out = out.filter(function (s) { return !isRegionalOnly(s.lang); });
    out.sort(function (a, b) { return rankFallbackStream(b) - rankFallbackStream(a); });
    return dedupAndCap(out);
  }).catch(function () { return []; });
}

function tryMovysxFallback(idStr, tmdbIdNum, isTv, se, ep) {
  return withTimeout(
    fetch(MOVY_API + "/seed?mediaId=" + encodeURIComponent(idStr), {
      headers: {
        "User-Agent": UA,
        "Referer": MOVY_REFERER,
        "Origin": MOVY_ORIGIN,
        "Accept-Language": "en-US,en;q=0.9"
      }
    }).then(function (r) {
      if (!r.ok) throw new Error("seed HTTP " + r.status);
      return r.json();
    }),
    MOVY_MS
  ).then(function (d) {
    var seed = d && typeof d.seed === "string" ? d.seed.trim() : "";
    if (!seed) return [];
    var qs =
      "mediaType=" + (isTv ? "tv" : "movie") +
      "&tmdbId=" + encodeURIComponent(idStr) +
      "&episodeId=" + ep +
      "&seasonId=" + se +
      "&enc=2" +
      "&seed=" + encodeURIComponent(seed);
    return fetchMovyShard(MOVY_SHARDS[0], qs, seed, tmdbIdNum).then(function (list) {
      if (list && list.length) return list;
      return fetchMovyShard(MOVY_SHARDS[1], qs, seed, tmdbIdNum);
    });
  }).catch(function () { return []; });
}

// ── Output Formatter (ASCII rank prefix keeps #1 at TOP under NuvioMobile UTF-16 sort) ──

function formatStreams(list) {
  var guarded = applyEnglishAudioGuard(list).slice();
  // Higher resolution always comes first (2160p > 1080p > 720p > 480p)
  guarded.sort(function (a, b) {
    return (b.height || 0) - (a.height || 0);
  });
  return guarded.slice(0, MAX_RESULTS).map(function (s, idx) {
    var rank = idx + 1;
    var qLabel = s.height >= 2160 ? "4K" : s.height + "p";
    var bolt = idx === 0 ? "⚡ " : "";
    var prefix = rank + ". " + bolt;
    return {
      name: prefix + "MovieBox Fast • " + qLabel,
      title: prefix + qLabel + " • " + s.speedTag + " • " + s.lang + " • " + s.source +
        (s.rawLang ? " • raw language: " + s.rawLang : "") +
        (s.audioTracks ? " • audio tracks: " + s.audioTracks : ""),
      url: s.url,
      quality: qLabel,
      size: s.speedTag,
      language: s.lang,
      provider: "MovieBox Fast",
      type: s.isMp4 ? "mp4" : "hls",
      headers: s.headers
    };
  });
}

function getStreams(tmdbId, mediaType, season, episode) {
  var idStr = String(tmdbId || "").trim();
  var tmdbIdNum = parseInt(idStr, 10);
  if (!idStr || isNaN(tmdbIdNum)) return Promise.resolve([]);
  var isTv = mediaType === "tv" || mediaType === "series" || (season != null && episode != null);
  var se = season != null ? Number(season) : 1;
  var ep = episode != null ? Number(episode) : 1;

  // Active provider: VidRock (dead Vidora/MovySX fallbacks disabled by default)
  return tryVidrock(idStr, isTv, se, ep).then(function (vr) {
    if (vr && vr.length) return formatStreams(vr);
    if (!ENABLE_VIDORA && !ENABLE_MOVYSX) return [];
    var step2 = ENABLE_VIDORA ? tryVidoraPrism(idStr, isTv, se, ep) : Promise.resolve([]);
    return step2.then(function (vd) {
      if (vd && vd.length) return formatStreams(vd);
      if (!ENABLE_MOVYSX) return [];
      return tryMovysxFallback(idStr, tmdbIdNum, isTv, se, ep).then(function (mv) {
        return mv && mv.length ? formatStreams(mv) : [];
      });
    });
  }).catch(function (err) {
    console.error("[MovieBoxFast] Error:", err && err.message ? err.message : String(err));
    return [];
  });
}

module.exports = {
  getStreams: getStreams,
  formatStreams: formatStreams,
  applyEnglishAudioGuard: applyEnglishAudioGuard
};
