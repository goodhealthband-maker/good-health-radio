import { downloadZip } from "./vendor/client-zip.js";

var ZIP_NAME = "Good Health - The Grass Is Turning Green Again.zip";
var TRACKS = [
  { name: "The World.wav", url: "audio/the-world.wav" },
  { name: "Midas.wav", url: "audio/midas.wav" },
  { name: "Nutribullet.wav", url: "audio/nutribullet.wav" },
  { name: "Panther.wav", url: "audio/panther.wav" }
];

var button = document.getElementById("download-ep");
var label = document.getElementById("download-ep-label");
var errorEl = document.getElementById("download-ep-error");

function setLabel(text) {
  label.textContent = text;
}

function countStream(body, onBytes) {
  var reader = body.getReader();
  return new ReadableStream({
    async pull(controller) {
      try {
        var chunk = await reader.read();
        if (chunk.done) {
          controller.close();
          return;
        }
        onBytes(chunk.value.byteLength);
        controller.enqueue(chunk.value);
      } catch (err) {
        controller.error(err);
      }
    },
    cancel(reason) {
      reader.cancel(reason);
    }
  });
}

async function measure() {
  var sizes = await Promise.all(TRACKS.map(async function (track) {
    var response = await fetch(track.url, { method: "HEAD" });
    if (!response.ok) throw new Error("Could not reach " + track.name);
    var size = Number(response.headers.get("Content-Length"));
    if (!Number.isFinite(size) || size <= 0) throw new Error("Unknown size for " + track.name);
    return size;
  }));
  return sizes.reduce(function (sum, size) { return sum + size; }, 0);
}

async function* inputs(total, onProgress) {
  var read = 0;
  var shown = -1;
  for (var i = 0; i < TRACKS.length; i++) {
    var track = TRACKS[i];
    var response = await fetch(track.url);
    if (!response.ok || !response.body) throw new Error("Could not fetch " + track.name);
    var size = Number(response.headers.get("Content-Length"));
    var stream = countStream(response.body, function (n) {
      read += n;
      var pct = total > 0 ? Math.min(99, Math.floor((read / total) * 100)) : 0;
      if (pct !== shown) {
        shown = pct;
        onProgress(pct);
      }
    });
    yield {
      name: track.name,
      input: stream,
      size: Number.isFinite(size) && size > 0 ? size : undefined
    };
  }
}

async function chooseOutput() {
  if (typeof window.showSaveFilePicker !== "function") return null;
  try {
    var handle = await window.showSaveFilePicker({
      suggestedName: ZIP_NAME,
      types: [{ description: "ZIP archive", accept: { "application/zip": [".zip"] } }]
    });
    return await handle.createWritable();
  } catch (err) {
    if (err && err.name === "AbortError") {
      err.cancelled = true;
      throw err;
    }
    return null;
  }
}

function saveBlob(blob) {
  var url = URL.createObjectURL(blob);
  var link = document.createElement("a");
  link.href = url;
  link.download = ZIP_NAME;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
}

button.addEventListener("click", async function () {
  if (button.disabled) return;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  errorEl.textContent = "";
  setLabel("Zipping… 0%");
  var writable = null;
  try {
    writable = await chooseOutput();
    var total = await measure();
    var zip = downloadZip(inputs(total, function (pct) {
      setLabel("Zipping… " + pct + "%");
    }));
    if (writable) {
      await zip.body.pipeTo(writable);
      writable = null;
    } else {
      saveBlob(await zip.blob());
    }
  } catch (err) {
    if (writable) {
      try { await writable.abort(); } catch (abortErr) { /* already closed */ }
    }
    if (!(err && err.cancelled)) {
      errorEl.textContent = "Couldn't build the EP zip. Please try again.";
    }
  } finally {
    setLabel("Download EP");
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
});
