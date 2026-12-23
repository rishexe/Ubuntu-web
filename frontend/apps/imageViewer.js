// Ubuntu Web Desktop — Image Viewer Window (opens saved screenshots in ~/Pictures/)

(function () {
  function createImageViewerApp({ fs, filePath }) {
    const fileName = fs.path.basename(filePath);
    let dataUrl = "";
    try {
      dataUrl = fs.readFile(filePath, "/");
    } catch {
      dataUrl = "";
    }

    const app = document.createElement("div");
    app.className = "image-viewer-app";

    const toolbar = document.createElement("div");
    toolbar.className = "iv-toolbar";

    const label = document.createElement("span");
    label.className = "iv-label";
    label.textContent = fs.path.formatPrompt(filePath);

    const dlLink = document.createElement("a");
    dlLink.className = "fm-tool-btn fm-save-btn iv-dl-btn";
    dlLink.href = dataUrl;
    dlLink.download = fileName;
    dlLink.textContent = "Download PNG";

    toolbar.append(label, dlLink);

    const stage = document.createElement("div");
    stage.className = "iv-stage";

    if (dataUrl && dataUrl.startsWith("data:image/")) {
      const img = document.createElement("img");
      img.src = dataUrl;
      img.alt = fileName;
      img.className = "iv-image";
      stage.appendChild(img);
    } else {
      const empty = document.createElement("div");
      empty.className = "fm-empty";
      empty.textContent = "Cannot preview image.";
      stage.appendChild(empty);
    }

    app.append(toolbar, stage);
    return app;
  }

  window.UbuntuApps = window.UbuntuApps || {};
  window.UbuntuApps.createImageViewerApp = createImageViewerApp;
})();
