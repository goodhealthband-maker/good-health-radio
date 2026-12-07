import { downloadZip } from "./vendor/client-zip.js";

var ZIP_NAME = "The Grass is Turning Green Again - Good Health.zip";
var TRACKS = [
  { name: "The World - Good Health.wav", url: "audio/the-world.wav" },
  { name: "Midas - Good Health.wav", url: "audio/midas.wav" },
  { name: "Nutribullet - Good Health.wav", url: "audio/nutribullet.wav" },
  { name: "Panther - Good Health.wav", url: "audio/panther.wav" }
];

var FORM_URL = "https://docs.google.com/forms/d/e/1FAIpQLSdPrDI00C__40-6MMCDrybkE1m-YTapblKWCWYYbX2B2yXIkg/formResponse";
var button = document.getElementById("download-ep");
var label = document.getElementById("download-ep-label");
var errorEl = document.getElementById("download-ep-error");
var modal = document.getElementById("ep-modal");
var form = document.getElementById("ep-email-form");
var emailInput = document.getElementById("ep-email");
var skipButton = document.getElementById("ep-skip");
var closeButton = document.getElementById("ep-close");
var modalOpen = false;
var hideToken = 0;
var opener = null;
var pending = null;
var CHOICE_KEY = "gh-download-choice";
var EMAIL_KEY = "gh-download-email";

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

function notifyForm(trackLabel, email) {
  try {
    var body = new URLSearchParams();
    body.set("entry.794350417", trackLabel);
    if (email) body.set("entry.1891535579", email);
    fetch(FORM_URL, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString()
    }).catch(function () {});
  } catch (err) { /* the download still proceeds */ }
}

function focusable() {
  return [closeButton, emailInput, form.querySelector(".ep-submit"), skipButton];
}

function onModalKeydown(event) {
  if (!modalOpen) return;
  if (event.key === "Escape") {
    event.preventDefault();
    cancelModal();
    return;
  }
  if (event.key !== "Tab") return;
  var nodes = focusable();
  var first = nodes[0];
  var last = nodes[nodes.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function openModal() {
  if (modalOpen) return;
  modalOpen = true;
  hideToken += 1;
  emailInput.value = "";
  modal.hidden = false;
  requestAnimationFrame(function () {
    if (modalOpen) modal.classList.add("is-open");
  });
  document.addEventListener("keydown", onModalKeydown);
  emailInput.focus();
}

function closeModal() {
  if (!modalOpen) return;
  modalOpen = false;
  modal.classList.remove("is-open");
  document.removeEventListener("keydown", onModalKeydown);
  if (opener && typeof opener.focus === "function") opener.focus();
  var token = hideToken;
  var finish = function () {
    if (token !== hideToken || modalOpen) return;
    modal.hidden = true;
  };
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) finish();
  else setTimeout(finish, 220);
}

function cancelModal() {
  closeModal();
  pending = null;
}

function actionFrom(control) {
  if (control.id === "download-ep") return { kind: "ep", label: "Full EP zip" };
  if (control.id === "now-dl") {
    var playing = document.getElementById("now-title");
    return {
      kind: "file",
      label: playing && playing.textContent.trim() ? playing.textContent.trim() : "Track",
      href: control.href,
      blank: control.target === "_blank",
      download: control.getAttribute("download")
    };
  }
  var card = control.closest("article.track");
  var heading = card ? card.querySelector(".title") : null;
  var name = heading ? heading.textContent.replace(/^\s*\d+\.\s*/, "").trim() : "Track";
  return {
    kind: "file",
    label: name,
    href: control.href,
    blank: control.target === "_blank",
    download: control.getAttribute("download")
  };
}

function launchFile(action) {
  if (action.blank) {
    window.open(action.href, "_blank", "noopener,noreferrer");
    return;
  }
  var link = document.createElement("a");
  link.href = action.href;
  if (action.download !== null) link.setAttribute("download", action.download || "");
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function proceed(email) {
  var action = pending;
  closeModal();
  if (!action) return;
  notifyForm(action.label, email);
  if (action.kind === "ep") startDownload(email);
  else launchFile(action);
}

function onDownloadClick(event) {
  var control = event.target.closest("#download-ep, a.download, #now-dl");
  if (!control) return;
  if (control.id === "download-ep" && control.disabled) return;
  var action = actionFrom(control);
  var choice = sessionStorage.getItem(CHOICE_KEY);
  if (choice) {
    if (control.tagName === "A") event.preventDefault();
    notifyForm(action.label, sessionStorage.getItem(EMAIL_KEY) || "");
    if (action.kind === "ep") startDownload(sessionStorage.getItem(EMAIL_KEY) || "");
    else launchFile(action);
    return;
  }
  event.preventDefault();
  opener = control;
  pending = action;
  openModal();
}

async function startDownload(email) {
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
}

document.addEventListener("click", onDownloadClick);

form.addEventListener("submit", function (event) {
  event.preventDefault();
  if (!form.checkValidity()) {
    form.reportValidity();
    return;
  }
  var email = emailInput.value.trim();
  sessionStorage.setItem(CHOICE_KEY, "email");
  sessionStorage.setItem(EMAIL_KEY, email);
  proceed(email);
});

skipButton.addEventListener("click", function () {
  sessionStorage.setItem(CHOICE_KEY, "skip");
  sessionStorage.removeItem(EMAIL_KEY);
  proceed("");
});

closeButton.addEventListener("click", function () {
  cancelModal();
});

modal.addEventListener("click", function (event) {
  if (event.target === modal) cancelModal();
});
