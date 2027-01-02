export const INSPECTION_CARD_FILE = "inspection-card.html";

function escapeJsonForHtml(data) {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function normalizeLegacyCardsToPayload(cards, folders = []) {
  const list = Array.isArray(cards) ? cards : [];
  const folderList = Array.isArray(folders) ? folders : [];
  const records = list.map((card, idx) => {
    const pid = String(card?.id || `photo_${idx}`);
    return {
      id: String(card?.recordId || pid),
      origIdx: idx,
      seqNo: idx + 1,
      name: String(card?.name || ""),
      code: String(card?.code || ""),
      defect: String(card?.defect || ""),
      urgency: normalizeUrgencyCode(card?.urgency),
      needCorrection: Boolean(card?.needCorrection),
      correctCode: String(card?.correctCode || ""),
      folderId: card?.folderId || null,
      folderPath: String(card?.folderPath || ""),
      lat: Number.isFinite(Number(card?.lat)) ? Number(card.lat) : null,
      lng: Number.isFinite(Number(card?.lng)) ? Number(card.lng) : null,
      selected: true,
      hidden: false,
      photos: card?.photoPath
        ? [
            {
              id: pid,
              src: String(card.photoPath || ""),
              cardPath: String(card.cardPath || ""),
              fileName: String(card.fileName || ""),
              capturedAt: card.capturedAt || null,
              dateKey: extractDateKeyFromIso(card.capturedAt),
              timeStr: formatTimestampShort(card.capturedAt),
              soloPage: false,
              rotation: 0,
              note: "",
              hidden: false,
            },
          ]
        : [],
    };
  });
  return {
    records,
    folders: folderList,
    archiveTitle: "巡檢報告工作台",
    exportedAt: "",
  };
}

function normalizeUrgencyCode(value) {
  const raw = String(value || "C").trim().toUpperCase();
  if (raw.startsWith("A")) return "A";
  if (raw.startsWith("B")) return "B";
  if (raw.startsWith("D")) return "D";
  return "C";
}

function extractDateKeyFromIso(value) {
  if (!value) return "unknown";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    const m = String(value).match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : "unknown";
  }
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatTimestampShort(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function createInspectionCardDetailHtml(card = {}) {
  const normalizedCard = {
    id: String(card.id || ""),
    name: String(card.name || ""),
    code: String(card.code || ""),
    defect: String(card.defect || ""),
    urgency: normalizeUrgencyCode(card.urgency),
    needCorrection: Boolean(card.needCorrection),
    correctCode: String(card.correctCode || ""),
    folderPath: String(card.folderPath || ""),
    capturedAt: card.capturedAt || "",
    lat: card.lat !== undefined && card.lat !== null && Number.isFinite(Number(card.lat)) ? Number(card.lat) : null,
    lng: card.lng !== undefined && card.lng !== null && Number.isFinite(Number(card.lng)) ? Number(card.lng) : null,
    photoPath: card.photoPath ? `../${String(card.photoPath).replace(/^\.\//, "")}` : "",
    listPath: card.listPath || `../${INSPECTION_CARD_FILE}?return=${encodeURIComponent(card.id || "")}`,
  };
  const cardData = escapeJsonForHtml(normalizedCard);

  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>巡檢卡</title>
  <style>
    :root { color-scheme: light; --accent: #087f8c; --accent-dark: #075d67; --bg: #eef2f5; --text: #17202a; --line: #d9e1e8; }
    * { box-sizing: border-box; }
    body { background: var(--bg); color: var(--text); font-family: "Microsoft JhengHei", "Noto Sans TC", system-ui, sans-serif; margin: 0; }
    main { margin: 0 auto; max-width: 980px; padding: 18px 16px 36px; }
    .screen-actions { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .back, .tool-btn, .print-card { align-items: center; background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; color: #0f766e; cursor: pointer; display: inline-flex; font-family: inherit; font-size: 13px; font-weight: 800; gap: 5px; min-height: 36px; padding: 7px 13px; text-decoration: none; }
    .back:hover, .tool-btn:hover { background: #f0fdfa; border-color: #087f8c; }
    .tool-btn.is-active { background: #e6fffa; border-color: #087f8c; color: #075d67; }
    .print-card { background: var(--accent); border-color: var(--accent); color: #fff; margin-left: auto; }
    .print-card:hover { background: var(--accent-dark); }
    .card { background: #fff; border: 1px solid var(--line); border-radius: 6px; box-shadow: 0 8px 28px rgba(22, 36, 52, 0.12); display: flex; flex-direction: column; overflow: hidden; }
    .card-head { background: var(--accent); color: #fff; display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px 14px; padding: 14px 20px; }
    .head-main { flex: 1 1 240px; min-width: 0; }
    .head-title-row { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; }
    .card-head h1 { font-size: 22px; line-height: 1.3; margin: 0; overflow-wrap: anywhere; }
    .urgency-badge { border-radius: 999px; display: inline-flex; align-items: center; font-size: 12px; font-weight: 800; padding: 2px 10px; white-space: nowrap; }
    .urgency-A { background: #dc2626; color: #fff; }
    .urgency-B { background: #d97706; color: #fff; }
    .urgency-C { background: #059669; color: #fff; }
    .urgency-D { background: #0284c7; color: #fff; }
    .head-meta { color: rgba(255, 255, 255, 0.92); display: flex; flex-wrap: wrap; font-size: 13px; font-weight: 600; gap: 4px 14px; margin-top: 5px; }
    .corr-banner { align-items: center; background: #fffbeb; border-bottom: 1px solid #fcd34d; color: #92400e; display: flex; flex-wrap: wrap; font-size: 13.5px; font-weight: 700; gap: 6px 14px; padding: 8px 20px; }
    .photo-frame { align-items: center; background: #fff; display: flex; flex: 1 1 0; flex-direction: column; justify-content: center; min-height: 440px; overflow: hidden; padding: 10px; position: relative; }
    .photo-stage { align-items: center; display: flex; flex: 1 1 0; height: 100%; justify-content: center; min-height: 0; overflow: hidden; width: 100%; }
    .photo-frame img { cursor: zoom-in; display: block; height: auto; max-height: 68vh; max-width: 100%; object-fit: contain; transform-origin: center center; width: auto; }
    .photo-time { background: rgba(15, 23, 42, 0.72); border-radius: 999px; bottom: 14px; color: #f8fafc; font-size: 12px; font-weight: 700; padding: 3px 10px; position: absolute; right: 14px; }
    .details { align-items: center; background: #fff; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; gap: 10px 20px; padding: 12px 20px 14px; }
    .details-text { display: grid; flex: 1 1 240px; gap: 4px; min-width: 0; }
    .detail { font-size: 15px; line-height: 1.45; overflow-wrap: anywhere; }
    .detail-sub { color: #475569; font-size: 13px; }
    .stamp-boxes { border: 2px solid #333; display: flex; flex: 0 0 auto; gap: 0; }
    .stamp-boxes[hidden] { display: none !important; }
    .stamp-box { display: flex; flex-direction: column; width: 82px; }
    .stamp-box + .stamp-box { border-left: 2px solid #333; }
    .stamp-label { border-bottom: 2px solid #333; color: #333; flex: 0 0 auto; font-size: 13px; font-weight: 700; padding: 4px 0; text-align: center; }
    .stamp-area { flex: 0 0 auto; height: 46px; }
    .lightbox { align-items: center; background: rgba(15, 23, 42, 0.9); display: flex; flex-direction: column; gap: 10px; inset: 0; justify-content: center; padding: 16px; position: fixed; z-index: 999; }
    .lightbox[hidden] { display: none !important; }
    .lb-stage { align-items: center; display: flex; flex: 1 1 auto; justify-content: center; min-height: 0; overflow: hidden; user-select: none; width: 100%; }
    .lb-img { background: #fff; border-radius: 6px; box-shadow: 0 12px 36px rgba(0, 0, 0, 0.45); cursor: zoom-in; max-height: 78vh; max-width: 88vw; object-fit: contain; transform-origin: center center; -webkit-user-drag: none; }
    .lb-bar { align-items: center; background: rgba(30, 41, 59, 0.95); border: 1px solid rgba(148, 163, 184, 0.35); border-radius: 12px; color: #f8fafc; display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; padding: 8px 14px; }
    .lb-btn { background: rgba(255, 255, 255, 0.14); border: 1px solid rgba(255, 255, 255, 0.28); border-radius: 999px; color: #fff; cursor: pointer; font-family: inherit; font-size: 12px; font-weight: 700; padding: 4px 10px; }
    .lb-btn:hover { background: rgba(255, 255, 255, 0.26); }
    .lb-btn.is-close:hover { background: rgba(220, 38, 38, 0.85); }
    @page { size: A4 portrait; margin: 0; }
    @media print {
      :root { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body { background: #fff; margin: 0; width: 210mm; }
      main { max-width: none; padding: 0; width: 210mm; }
      .no-print, .screen-actions, .lightbox { display: none !important; }
      .card { border: 0; border-radius: 0; box-shadow: none; break-after: avoid; break-inside: avoid; height: 285mm; max-height: 285mm; page-break-after: avoid; page-break-inside: avoid; width: 210mm; }
      .card-head { background: #087f8c !important; color: #fff !important; flex: 0 0 auto; }
      .corr-banner { flex: 0 0 auto; }
      .photo-frame { flex: 1 1 0; min-height: 0; padding: 8px; }
      .photo-frame img { cursor: default; max-height: 100%; max-width: 100%; }
      .details { flex: 0 0 auto; }
    }
    @media (max-width: 600px) {
      main { padding: 10px 10px 26px; }
      .print-card { margin-left: 0; }
      .card-head { padding: 12px 14px; }
      .card-head h1 { font-size: 18px; }
      .corr-banner { font-size: 12.5px; padding: 7px 14px; }
      .photo-frame { min-height: 240px; padding: 6px; }
      .details { padding: 10px 14px; }
      .detail { font-size: 14px; }
      .stamp-box { width: 66px; }
      .stamp-area { height: 38px; }
      .stamp-label { font-size: 12px; }
    }
  </style>
</head>
<body>
  <main id="app"></main>
  <script>
    (() => {
      const card = ${cardData};
      const app = document.getElementById("app");
      let rotation = 0;
      let showStamps = true;
      let lbZoom = 1;
      let lbPanX = 0;
      let lbPanY = 0;
      let lbDragging = false;
      let lbStartX = 0;
      let lbStartY = 0;
      let lbBaseX = 0;
      let lbBaseY = 0;

      const urgencyMeta = {
        A: { label: "A:緊急", cls: "urgency-A" },
        B: { label: "B:一般", cls: "urgency-B" },
        C: { label: "C:較輕", cls: "urgency-C" },
        D: { label: "D:當場處理", cls: "urgency-D" },
      };
      const uInfo = urgencyMeta[card.urgency] || urgencyMeta.C;

      const formatTime = (value) => {
        if (!value) return "";
        const d = new Date(value);
        if (isNaN(d.getTime())) return String(value);
        const pad = (n) => String(n).padStart(2, "0");
        return d.getFullYear() + "/" + pad(d.getMonth() + 1) + "/" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
      };

      const el = (tag, className, textValue) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (textValue !== undefined && textValue !== null) node.textContent = textValue;
        return node;
      };

      const actions = el("div", "screen-actions no-print");
      const back = el("a", "back", "← 返回巡檢報告工作台");
      back.href = card.listPath;
      const rotBtn = el("button", "tool-btn", "↻ 旋轉 90°");
      rotBtn.type = "button";
      const stampBtn = el("button", "tool-btn is-active", "🖼️ 蓋章格");
      stampBtn.type = "button";
      const zoomBtn = el("button", "tool-btn", "🔍 放大檢視");
      zoomBtn.type = "button";
      const printBtn = el("button", "print-card", "🖨️ 列印巡檢卡");
      printBtn.type = "button";
      actions.append(back, rotBtn, stampBtn, zoomBtn, printBtn);

      const section = el("article", "card");
      const head = el("header", "card-head");
      const headMain = el("div", "head-main");
      const titleRow = el("div", "head-title-row");
      titleRow.append(el("h1", "", card.name || card.code || "巡檢紀錄"));
      titleRow.append(el("span", "urgency-badge " + uInfo.cls, uInfo.label));
      headMain.append(titleRow);
      const headMeta = el("div", "head-meta");
      headMeta.append(el("span", "", "圖號：" + (card.code || "未填寫")));
      if (card.folderPath) headMeta.append(el("span", "", "📁 " + card.folderPath));
      headMain.append(headMeta);
      head.append(headMain);
      section.append(head);

      if (card.needCorrection) {
        const banner = el("div", "corr-banner");
        banner.append(el("span", "", "⚠️ 現場圖號座標不符"));
        if (card.correctCode) banner.append(el("span", "", "正確圖號：" + card.correctCode));
        section.append(banner);
      }

      const photoFrame = el("div", "photo-frame");
      const photoStage = el("div", "photo-stage");
      const image = el("img", "");
      image.src = card.photoPath;
      image.alt = card.name || card.code || "巡檢照片";
      photoStage.append(image);
      photoFrame.append(photoStage);
      const timeText = formatTime(card.capturedAt);
      if (timeText) photoFrame.append(el("div", "photo-time", "拍攝時間：" + timeText));
      section.append(photoFrame);

      const details = el("section", "details");
      const detailsText = el("div", "details-text");
      detailsText.append(el("div", "detail", "改善事項：" + (card.defect || "未填寫")));
      const subParts = ["圖號：" + (card.code || "未填寫")];
      if (card.lat !== null && card.lng !== null && isFinite(card.lat) && isFinite(card.lng)) {
        subParts.push("座標：" + Number(card.lat).toFixed(5) + ", " + Number(card.lng).toFixed(5));
      }
      detailsText.append(el("div", "detail-sub", subParts.join(" ｜ ")));
      const stampBoxes = el("div", "stamp-boxes");
      stampBoxes.innerHTML = '<div class="stamp-box"><div class="stamp-label">巡視</div><div class="stamp-area"></div></div><div class="stamp-box"><div class="stamp-label">改修</div><div class="stamp-area"></div></div>';
      details.append(detailsText, stampBoxes);
      section.append(details);

      const lightbox = el("div", "lightbox no-print");
      lightbox.hidden = true;
      const lbStage = el("div", "lb-stage");
      const lbImg = el("img", "lb-img");
      lbImg.src = card.photoPath;
      lbImg.alt = card.name || card.code || "放大檢視";
      lbImg.draggable = false;
      lbStage.append(lbImg);
      const lbBar = el("div", "lb-bar");
      const lbOut = el("button", "lb-btn", "－");
      lbOut.type = "button";
      const lbReset = el("button", "lb-btn", "100%");
      lbReset.type = "button";
      const lbIn = el("button", "lb-btn", "＋");
      lbIn.type = "button";
      const lbRot = el("button", "lb-btn", "↻ 旋轉 90°");
      lbRot.type = "button";
      const lbClose = el("button", "lb-btn is-close", "✕ 關閉 (ESC)");
      lbClose.type = "button";
      lbBar.append(el("span", "", card.name || card.code || "巡檢照片"), lbOut, lbReset, lbIn, lbRot, lbClose);
      lightbox.append(lbStage, lbBar);

      app.append(actions, section, lightbox);
      document.title = (card.name || card.code || "巡檢卡") + " | 巡檢卡";

      const applyImageRotation = () => {
        const nw = image.naturalWidth || 0;
        const nh = image.naturalHeight || 0;
        const deg = ((rotation % 360) + 360) % 360;
        if ((deg === 90 || deg === 270) && nw > 0 && nh > 0) {
          const bw = Math.max(80, photoStage.clientWidth - 8);
          const bh = Math.max(80, photoStage.clientHeight - 8);
          const scale = Math.min(bw / nh, bh / nw);
          image.style.width = (nw * scale).toFixed(1) + "px";
          image.style.height = (nh * scale).toFixed(1) + "px";
          image.style.maxWidth = "none";
          image.style.maxHeight = "none";
          image.style.transform = "rotate(" + deg + "deg)";
        } else {
          image.style.width = "";
          image.style.height = "";
          image.style.maxWidth = "";
          image.style.maxHeight = "";
          image.style.transform = deg ? "rotate(" + deg + "deg)" : "";
        }
        rotBtn.textContent = deg ? ("↻ 旋轉 " + deg + "°") : "↻ 旋轉 90°";
        rotBtn.classList.toggle("is-active", deg !== 0);
      };

      const applyLbTransform = () => {
        const deg = ((rotation % 360) + 360) % 360;
        if (lbZoom <= 1.01) {
          lbZoom = 1;
          lbPanX = 0;
          lbPanY = 0;
        }
        const parts = [];
        if (lbPanX || lbPanY) parts.push("translate(" + lbPanX.toFixed(1) + "px, " + lbPanY.toFixed(1) + "px)");
        if (lbZoom !== 1) parts.push("scale(" + lbZoom.toFixed(3) + ")");
        if (deg) parts.push("rotate(" + deg + "deg)");
        lbImg.style.maxWidth = (deg % 180 !== 0) ? "68vh" : "88vw";
        lbImg.style.maxHeight = (deg % 180 !== 0) ? "80vw" : "78vh";
        lbImg.style.transform = parts.join(" ");
        lbImg.style.cursor = lbDragging ? "grabbing" : (lbZoom > 1.01 ? "grab" : "zoom-in");
        lbReset.textContent = Math.round(lbZoom * 100) + "%";
      };

      const setZoom = (next, cx, cy) => {
        const clamped = Math.max(1, Math.min(6, next));
        const prev = lbZoom;
        if (Math.abs(clamped - prev) < 0.001) return;
        if (clamped <= 1.01) {
          lbZoom = 1;
          lbPanX = 0;
          lbPanY = 0;
        } else {
          if (isFinite(cx) && isFinite(cy)) {
            const rect = lbImg.getBoundingClientRect();
            const k = clamped / prev;
            lbPanX += (1 - k) * (cx - (rect.left + rect.width / 2));
            lbPanY += (1 - k) * (cy - (rect.top + rect.height / 2));
          }
          lbZoom = clamped;
        }
        applyLbTransform();
      };

      const openLb = () => {
        lbZoom = 1;
        lbPanX = 0;
        lbPanY = 0;
        lightbox.hidden = false;
        applyLbTransform();
      };

      const closeLb = () => {
        lightbox.hidden = true;
        lbDragging = false;
      };

      rotBtn.addEventListener("click", () => {
        rotation = (rotation + 90) % 360;
        applyImageRotation();
        if (!lightbox.hidden) applyLbTransform();
      });
      stampBtn.addEventListener("click", () => {
        showStamps = !showStamps;
        stampBoxes.hidden = !showStamps;
        stampBtn.classList.toggle("is-active", showStamps);
      });
      zoomBtn.addEventListener("click", openLb);
      image.addEventListener("click", openLb);
      printBtn.addEventListener("click", () => {
        const run = () => {
          applyImageRotation();
          window.print();
        };
        if (image.complete) run();
        else image.addEventListener("load", run, { once: true });
      });

      lbOut.addEventListener("click", () => setZoom(lbZoom - 0.35));
      lbIn.addEventListener("click", () => setZoom(lbZoom + 0.35));
      lbReset.addEventListener("click", () => setZoom(1));
      lbRot.addEventListener("click", () => {
        rotation = (rotation + 90) % 360;
        applyImageRotation();
        applyLbTransform();
      });
      lbClose.addEventListener("click", closeLb);
      lightbox.addEventListener("click", (e) => {
        if (e.target === lightbox || e.target === lbStage) closeLb();
      });
      lbStage.addEventListener("wheel", (e) => {
        if (lightbox.hidden) return;
        e.preventDefault();
        setZoom(lbZoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX, e.clientY);
      }, { passive: false });
      lbImg.addEventListener("pointerdown", (e) => {
        if (lbZoom <= 1.01) return;
        lbDragging = true;
        lbStartX = e.clientX;
        lbStartY = e.clientY;
        lbBaseX = lbPanX;
        lbBaseY = lbPanY;
        lbImg.setPointerCapture?.(e.pointerId);
        applyLbTransform();
      });
      lbImg.addEventListener("pointermove", (e) => {
        if (!lbDragging) return;
        lbPanX = lbBaseX + (e.clientX - lbStartX);
        lbPanY = lbBaseY + (e.clientY - lbStartY);
        applyLbTransform();
      });
      const endDrag = () => {
        if (!lbDragging) return;
        lbDragging = false;
        applyLbTransform();
      };
      lbImg.addEventListener("pointerup", endDrag);
      lbImg.addEventListener("pointercancel", endDrag);
      document.addEventListener("keydown", (e) => {
        if (lightbox.hidden) return;
        if (e.key === "Escape") closeLb();
        else if (e.key === "+" || e.key === "=") setZoom(lbZoom + 0.35);
        else if (e.key === "-") setZoom(lbZoom - 0.35);
        else if (e.key === "0") setZoom(1);
      });
      image.addEventListener("load", applyImageRotation);
      window.addEventListener("resize", applyImageRotation);
      window.addEventListener("beforeprint", applyImageRotation);
      window.addEventListener("afterprint", () => setTimeout(applyImageRotation, 50));
      if (image.complete) applyImageRotation();
    })();
  <\/script>
</body>
</html>`;
}

export function createInspectionCardHtml(payload, legacyFolders = []) {
  const normalizedPayload = Array.isArray(payload)
    ? normalizeLegacyCardsToPayload(payload, legacyFolders)
    : {
        records: Array.isArray(payload?.records) ? payload.records : [],
        folders: Array.isArray(payload?.folders) ? payload.folders : legacyFolders,
        archiveTitle: String(payload?.archiveTitle || "巡檢報告工作台"),
        exportedAt: String(payload?.exportedAt || ""),
      };

  const records = normalizedPayload.records.map((rec, origIdx) => {
    const photos = (Array.isArray(rec.photos) ? rec.photos : []).map((p, pIdx) => ({
      id: String(p.id || `${rec.id || "rec"}_p${pIdx}`),
      src: String(p.src || p.photoPath || ""),
      cardPath: String(p.cardPath || ""),
      fileName: String(p.fileName || ""),
      capturedAt: p.capturedAt || null,
      dateKey: p.dateKey || extractDateKeyFromIso(p.capturedAt),
      timeStr: p.timeStr || formatTimestampShort(p.capturedAt),
      soloPage: Boolean(p.soloPage),
      rotation: (((Number(p.rotation) || 0) % 360) + 360) % 360,
      note: String(p.note || ""),
      hidden: Boolean(p.hidden),
    }));
    return {
      id: String(rec.id || `rec_${origIdx}`),
      origIdx: Number.isFinite(Number(rec.origIdx)) ? Number(rec.origIdx) : origIdx,
      seqNo: Number(rec.seqNo) || (origIdx + 1),
      name: String(rec.name || ""),
      code: String(rec.code || ""),
      defect: String(rec.defect || ""),
      urgency: normalizeUrgencyCode(rec.urgency),
      needCorrection: Boolean(rec.needCorrection),
      correctCode: String(rec.correctCode || ""),
      folderId: rec.folderId || null,
      folderPath: String(rec.folderPath || ""),
      lat: rec.lat !== undefined && rec.lat !== null && Number.isFinite(Number(rec.lat)) ? Number(rec.lat) : null,
      lng: rec.lng !== undefined && rec.lng !== null && Number.isFinite(Number(rec.lng)) ? Number(rec.lng) : null,
      selected: rec.selected !== false,
      hidden: Boolean(rec.hidden),
      photos,
    };
  });

  const totalPhotoCount = records.reduce((sum, r) => sum + r.photos.length, 0);
  const autoIncludeNoPhoto = totalPhotoCount === 0 && records.length > 0;

  const initialState = {
    version: 2,
    archiveTitle: normalizedPayload.archiveTitle || "巡檢報告工作台",
    exportedAt: normalizedPayload.exportedAt || "",
    folders: (normalizedPayload.folders || []).map((f) => ({
      id: String(f.id || ""),
      name: String(f.name || "未命名資料夾"),
      parentId: f.parentId ? String(f.parentId) : null,
    })),
    records,
    groupMode: "record",
    layoutMode: "pair",
    paperOrientation: "portrait",
    sortBy: "orig",
    filterUrgency: "all",
    filterDefect: "all",
    filterKeyword: "",
    includeCover: false,
    includeNoPhoto: autoIncludeNoPhoto,
    showStampBoxes: true,
    autoRotate: true,
    startPageOffset: 1,
    pageNumMode: "full",
    reportTitle: "",
    inspectorName: "",
  };

  const safeJson = escapeJsonForHtml(initialState);

  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>巡檢報告工作台</title>
  <style id="inspPageSizeStyle">@page { size: A4 portrait; margin: 0; }</style>
  <style>
    :root {
      color-scheme: light;
      --accent: #087f8c;
      --accent-dark: #075d67;
      --bg: #eef2f5;
      --text: #17202a;
      --line: #cbd5e1;
      --urg-a: #dc2626;
      --urg-b: #d97706;
      --urg-c: #059669;
      --urg-d: #0284c7;
    }
    * { box-sizing: border-box; }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: "Microsoft JhengHei", "Noto Sans TC", system-ui, -apple-system, sans-serif;
      margin: 0;
      padding: 12px 14px 28px;
    }
    .insp-workspace {
      align-items: flex-start;
      display: flex;
      gap: 14px;
      margin: 0 auto;
      max-width: 1680px;
    }
    .insp-toc-sidebar {
      background: #fff;
      border: 1px solid var(--line);
      border-radius: 12px;
      box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08);
      display: flex;
      flex: 0 0 296px;
      flex-direction: column;
      max-height: calc(100vh - 24px);
      overflow: hidden;
      position: sticky;
      top: 12px;
      width: 296px;
      z-index: 900;
    }
    .insp-workspace.is-toc-collapsed .insp-toc-sidebar {
      display: none;
    }
    .insp-toc-head {
      align-items: center;
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      justify-content: space-between;
      padding: 10px 12px;
    }
    .insp-toc-head-title {
      color: var(--accent-dark);
      font-size: 13.5px;
      font-weight: 800;
    }
    .insp-toc-stat {
      color: #475569;
      font-size: 11px;
      font-weight: 700;
      width: 100%;
    }
    .insp-mini-btn {
      background: #fff;
      border: 1px solid var(--line);
      border-radius: 8px;
      color: var(--accent-dark);
      cursor: pointer;
      font-family: inherit;
      font-size: 11px;
      font-weight: 800;
      padding: 3px 8px;
    }
    .insp-mini-btn:hover { background: #eef8f9; }
    .insp-toc-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
      overflow-y: auto;
      padding: 8px;
    }
    .insp-tree-folder {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      overflow: hidden;
    }
    .insp-tree-folder.is-nested {
      border-color: #e2e8f0;
      margin: 4px 0 0 10px;
    }
    .insp-tree-folder-head {
      align-items: center;
      background: #f8fafc;
      cursor: pointer;
      display: flex;
      gap: 6px;
      min-height: 36px;
      padding: 5px 8px;
      user-select: none;
    }
    .insp-tree-folder-head:hover { background: #edf7f8; }
    .insp-tree-folder-head input[type="checkbox"] {
      accent-color: var(--accent);
      cursor: pointer;
      flex: 0 0 auto;
      height: 16px;
      margin: 0;
      width: 16px;
    }
    .insp-tree-arrow {
      color: #64748b;
      flex: 0 0 14px;
      font-size: 11px;
      text-align: center;
    }
    .insp-tree-folder-name {
      color: #0f172a;
      flex: 1 1 auto;
      font-size: 12.5px;
      font-weight: 800;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .insp-tree-folder-count {
      background: #e2e8f0;
      border-radius: 999px;
      color: #334155;
      flex: 0 0 auto;
      font-size: 10.5px;
      font-weight: 700;
      padding: 1px 6px;
    }
    .insp-tree-children {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 5px 6px 6px;
    }
    .insp-tree-children[hidden] { display: none; }
    .insp-toc-item {
      align-items: center;
      background: #fff;
      border: 1px solid #e2e8f0;
      border-radius: 7px;
      cursor: pointer;
      display: flex;
      gap: 6px;
      padding: 5px 6px;
      transition: background 0.12s, border-color 0.12s;
    }
    .insp-toc-item:hover { background: #f0fdfa; border-color: #99f6e4; }
    .insp-toc-item.is-skipped { background: #fffbeb; border-color: #fde68a; opacity: 0.88; }
    .insp-toc-item.is-unchecked { opacity: 0.52; }
    .insp-toc-item.is-highlighted { border-color: var(--accent); box-shadow: 0 0 0 2px rgba(8, 127, 140, 0.22); }
    .insp-toc-item input[type="checkbox"] {
      accent-color: var(--accent);
      cursor: pointer;
      flex: 0 0 auto;
      height: 15px;
      margin: 0;
      width: 15px;
    }
    .insp-toc-thumb {
      align-items: center;
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-radius: 5px;
      color: #64748b;
      display: flex;
      flex: 0 0 38px;
      font-size: 10px;
      font-weight: 800;
      height: 38px;
      justify-content: center;
      overflow: hidden;
      width: 38px;
    }
    .insp-toc-thumb img { height: 100%; object-fit: cover; width: 100%; }
    .insp-toc-item-main { flex: 1 1 auto; min-width: 0; }
    .insp-toc-item-title {
      align-items: center;
      color: #0f172a;
      display: flex;
      font-size: 11.5px;
      font-weight: 800;
      gap: 4px;
      min-width: 0;
    }
    .insp-toc-item-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .insp-toc-item-sub {
      color: #64748b;
      font-size: 10.5px;
      margin-top: 1px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .insp-toc-badge {
      background: #f1f5f9;
      border-radius: 999px;
      color: #334155;
      flex: 0 0 auto;
      font-size: 10px;
      font-weight: 700;
      padding: 2px 6px;
      white-space: nowrap;
    }
    .insp-toc-badge.is-warn { background: #fef3c7; color: #92400e; }
    .insp-main-col { flex: 1 1 auto; min-width: 0; }
    .no-print-bar {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: 14px;
      position: sticky;
      top: 10px;
      z-index: 1000;
    }
    .insp-toolbar-card {
      backdrop-filter: blur(8px);
      background: rgba(248, 250, 252, 0.95);
      border: 1px solid var(--line);
      border-radius: 13px;
      box-shadow: 0 4px 14px rgba(15, 23, 42, 0.08);
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-width: 100%;
      padding: 7px 10px;
    }
    .insp-toolbar-row {
      align-items: center;
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
    }
    .insp-select-chip, .insp-input-chip {
      align-items: center;
      background: #fff;
      border: 1px solid var(--line);
      border-radius: 999px;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.04);
      color: #334155;
      display: inline-flex;
      font-size: 11.5px;
      font-weight: 700;
      gap: 4px;
      max-width: 100%;
      padding: 3.5px 9px;
    }
    .insp-select-chip select, .insp-input-chip input {
      background: transparent;
      border: none;
      color: var(--accent-dark);
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 700;
      min-width: 0;
      outline: none;
    }
    .insp-select-chip select { cursor: pointer; }
    .insp-input-chip input { color: #0f172a; font-weight: 600; width: 118px; }
    .insp-input-chip input[type="number"] { width: 42px; }
    .insp-tool-btn {
      background: #fff;
      border: 1px solid var(--line);
      border-radius: 999px;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.05);
      color: #334155;
      cursor: pointer;
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 700;
      padding: 4px 10px;
      white-space: nowrap;
    }
    .insp-tool-btn:hover { background: #f8fafc; border-color: #94a3b8; }
    .insp-tool-btn.is-active { background: #e6fffa; border-color: var(--accent); color: var(--accent-dark); }
    .insp-tool-btn.is-warn { background: #fffbeb; border-color: #fcd34d; color: #92400e; }
    .insp-tool-btn.is-save { background: #eff6ff; border-color: #93c5fd; color: #1d4ed8; }
    .insp-check-chip {
      align-items: center;
      background: #fff;
      border: 1px solid var(--line);
      border-radius: 999px;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.04);
      color: #334155;
      cursor: pointer;
      display: inline-flex;
      font-size: 11.5px;
      font-weight: 700;
      gap: 4px;
      padding: 3.5px 9px;
      user-select: none;
      white-space: nowrap;
    }
    .insp-check-chip.is-checked { background: #e6fffa; border-color: var(--accent); color: var(--accent-dark); }
    .insp-check-chip input { accent-color: var(--accent); cursor: pointer; margin: 0; }
    .insp-print-btn {
      background: var(--accent);
      border: none;
      border-radius: 999px;
      box-shadow: 0 3px 10px rgba(8, 127, 140, 0.28);
      color: #fff;
      cursor: pointer;
      font-family: inherit;
      font-size: 12px;
      font-weight: 800;
      margin-left: auto;
      padding: 5px 14px;
      white-space: nowrap;
    }
    .insp-print-btn:hover { background: var(--accent-dark); }

    .report-wrap {
      align-items: center;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .insp-a4-page {
      background: #fff !important;
      border: 1px solid #94a3b8;
      box-shadow: 0 3px 12px rgba(15, 23, 42, 0.09);
      box-sizing: border-box;
      break-after: page;
      break-inside: avoid;
      display: flex;
      flex-direction: column;
      height: 285mm;
      max-height: 285mm;
      overflow: hidden;
      page-break-after: always;
      page-break-inside: avoid;
      padding: 7mm 8.5mm;
      scroll-margin-top: 148px;
      width: 210mm;
    }
    body.is-landscape .insp-a4-page {
      height: 198mm;
      max-height: 198mm;
      padding: 6mm 9mm;
      width: 297mm;
    }
    .insp-a4-page:last-child {
      break-after: avoid;
      page-break-after: avoid;
    }
    .insp-a4-page.is-highlighted {
      outline: 3px solid var(--accent);
      outline-offset: 2px;
    }
    .insp-page-head {
      align-items: flex-start;
      background: var(--accent);
      border-radius: 3px 3px 0 0;
      color: #fff;
      display: flex;
      flex: 0 0 auto;
      gap: 10px;
      justify-content: space-between;
      padding: 3mm 4mm;
    }
    .insp-custom-title {
      color: #d7f3f6;
      font-size: 9pt;
      font-weight: 700;
      margin-bottom: 0.6mm;
    }
    .insp-head-title-row {
      align-items: center;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .insp-page-title {
      font-size: 13.5pt;
      font-weight: 800;
      line-height: 1.25;
      overflow-wrap: anywhere;
    }
    .insp-sub-badge {
      color: rgba(255, 255, 255, 0.9);
      font-size: 9pt;
      font-weight: 600;
    }
    .insp-meta-row {
      color: rgba(255, 255, 255, 0.94);
      display: flex;
      flex-wrap: wrap;
      font-size: 8.8pt;
      font-weight: 600;
      gap: 1mm 3.5mm;
      margin-top: 1mm;
    }
    .insp-head-right {
      color: rgba(255, 255, 255, 0.95);
      flex: 0 0 auto;
      font-size: 8.5pt;
      text-align: right;
    }
    .insp-page-num {
      color: rgba(255, 255, 255, 0.9);
      font-size: 8.2pt;
      margin-top: 0.6mm;
    }
    .insp-skip-rec-btn {
      background: rgba(254, 242, 242, 0.95);
      border: 1px solid #fecaca;
      border-radius: 999px;
      color: #b91c1c;
      cursor: pointer;
      font-family: inherit;
      font-size: 10.5px;
      font-weight: 800;
      margin-top: 3px;
      padding: 2px 8px;
    }
    .insp-skip-rec-btn:hover { background: #fee2e2; }
    .urgency-pill {
      border-radius: 999px;
      display: inline-flex;
      font-size: 9.5px;
      font-weight: 800;
      padding: 1px 7px;
      white-space: nowrap;
    }
    .urgency-pill.is-lg { font-size: 8.5pt; padding: 1.5px 8px; }
    .urgency-A { background: var(--urg-a); color: #fff; }
    .urgency-B { background: var(--urg-b); color: #fff; }
    .urgency-C { background: var(--urg-c); color: #fff; }
    .urgency-D { background: var(--urg-d); color: #fff; }
    .insp-corr-bar {
      align-items: center;
      background: #fffbeb;
      border: 1px solid #fcd34d;
      border-top: none;
      color: #92400e;
      display: flex;
      flex: 0 0 auto;
      flex-wrap: wrap;
      font-size: 8.8pt;
      font-weight: 700;
      gap: 2mm 4mm;
      padding: 1.3mm 3.5mm;
    }
    .insp-photos-grid {
      border-left: 1px solid #cbd5e1;
      border-right: 1px solid #cbd5e1;
      box-sizing: border-box;
      display: grid;
      flex: 1 1 0;
      gap: 3mm;
      grid-template-columns: 1fr;
      grid-template-rows: 1fr 1fr;
      min-height: 0;
      padding: 2.5mm;
      width: 100%;
    }
    body.is-landscape .insp-photos-grid:not(.is-single):not(.is-grid4) {
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr;
    }
    .insp-photos-grid.is-single {
      grid-template-columns: 1fr;
      grid-template-rows: 1fr;
    }
    .insp-photos-grid.is-grid4 {
      gap: 2.5mm;
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr 1fr;
    }
    .insp-photo-box {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 3px;
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
      overflow: hidden;
      position: relative;
    }
    .insp-photo-ctrl {
      align-items: center;
      backdrop-filter: blur(4px);
      background: rgba(15, 23, 42, 0.8);
      border-radius: 999px;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
      display: inline-flex;
      flex-wrap: wrap;
      gap: 3px;
      max-width: calc(100% - 12px);
      padding: 3px 5px;
      position: absolute;
      right: 6px;
      top: 6px;
      z-index: 20;
    }
    .insp-photo-idx { color: #e2e8f0; font-size: 10.5px; font-weight: 800; padding: 0 3px; }
    .insp-ctrl-btn {
      background: rgba(255, 255, 255, 0.14);
      border: 1px solid rgba(255, 255, 255, 0.25);
      border-radius: 999px;
      color: #fff;
      cursor: pointer;
      font-family: inherit;
      font-size: 10.5px;
      font-weight: 700;
      line-height: 1.3;
      padding: 2px 6px;
    }
    .insp-ctrl-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.28); }
    .insp-ctrl-btn:disabled { cursor: not-allowed; opacity: 0.35; }
    .insp-ctrl-btn.is-solo.is-active { background: #0284c7; border-color: #38bdf8; }
    .insp-ctrl-btn.is-rot.is-active { background: #7c3aed; border-color: #c4b5fd; }
    .insp-ctrl-btn.is-note.is-active { background: #d97706; border-color: #fcd34d; }
    .insp-ctrl-btn.is-hide:hover { background: rgba(220, 38, 38, 0.85); border-color: #fca5a5; }
    .insp-photo-img-wrap {
      align-items: center;
      background: #fff;
      display: flex;
      flex: 1 1 0;
      justify-content: center;
      min-height: 0;
      overflow: hidden;
      padding: 1mm;
      position: relative;
      width: 100%;
    }
    .insp-photo-img {
      cursor: zoom-in;
      height: 100%;
      max-height: 100%;
      max-width: 100%;
      object-fit: contain;
      width: 100%;
    }
    .insp-photo-time {
      background: rgba(15, 23, 42, 0.68);
      border-radius: 4px;
      bottom: 4px;
      color: #f8fafc;
      font-size: 7.4pt;
      font-weight: 700;
      padding: 1px 5px;
      pointer-events: none;
      position: absolute;
      right: 5px;
    }
    .insp-photo-note {
      background: #f8fafc;
      border-top: 1px solid #cbd5e1;
      color: #0f172a;
      flex: 0 0 auto;
      font-size: 8.5pt;
      font-weight: 600;
      line-height: 1.3;
      padding: 1.2mm 2.5mm;
      word-break: break-word;
    }
    .insp-page-footer {
      align-items: center;
      background: #fff;
      border: 1px solid #cbd5e1;
      border-radius: 0 0 3px 3px;
      display: flex;
      flex: 0 0 auto;
      flex-wrap: wrap;
      gap: 2mm 4mm;
      justify-content: space-between;
      padding: 2.2mm 3.5mm;
    }
    .insp-footer-text { display: grid; flex: 1 1 200px; gap: 0.8mm; min-width: 0; }
    .insp-footer-defect { font-size: 10pt; font-weight: 700; line-height: 1.35; overflow-wrap: anywhere; }
    .insp-footer-sub { color: #475569; font-size: 8pt; }
    .stamp-boxes { border: 1.8px solid #333; display: flex; flex: 0 0 auto; gap: 0; }
    .stamp-box { display: flex; flex-direction: column; width: 19mm; }
    .stamp-box + .stamp-box { border-left: 1.8px solid #333; }
    .stamp-label { border-bottom: 1.8px solid #333; color: #333; font-size: 8.2pt; font-weight: 800; padding: 0.8mm 0; text-align: center; }
    .stamp-area { height: 10mm; }

    /* Per-photo card grid mode */
    .insp-cards-grid {
      display: grid;
      flex: 1 1 0;
      gap: 3.5mm;
      grid-template-columns: 1fr;
      grid-template-rows: 1fr 1fr;
      min-height: 0;
      width: 100%;
    }
    body.is-landscape .insp-cards-grid.is-pair {
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr;
    }
    .insp-cards-grid.is-single {
      grid-template-columns: 1fr;
      grid-template-rows: 1fr;
    }
    .insp-cards-grid.is-grid4 {
      gap: 2.8mm;
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr 1fr;
    }
    .insp-mini-card {
      border: 1px solid #94a3b8;
      border-radius: 3px;
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
      overflow: hidden;
      scroll-margin-top: 148px;
    }
    .insp-mini-card .insp-page-head { border-radius: 0; padding: 2mm 3mm; }
    .insp-mini-card .insp-page-title { font-size: 11pt; }
    .insp-mini-card .insp-meta-row { font-size: 7.6pt; }
    .insp-mini-card .insp-corr-bar { border-left: none; border-right: none; font-size: 7.6pt; padding: 0.9mm 2.8mm; }
    .insp-mini-card .insp-photo-box { border: none; border-radius: 0; flex: 1 1 0; }
    .insp-mini-card .insp-page-footer { border-bottom: none; border-left: none; border-radius: 0; border-right: none; padding: 1.4mm 2.6mm; }
    .insp-mini-card .insp-footer-defect { font-size: 8.5pt; }
    .insp-mini-card .stamp-box { width: 15mm; }
    .insp-mini-card .stamp-label { font-size: 7pt; padding: 0.5mm 0; }
    .insp-mini-card .stamp-area { height: 7.5mm; }
    .insp-cards-grid.is-grid4 .insp-mini-card .insp-page-head { padding: 1.5mm 2.2mm; }
    .insp-cards-grid.is-grid4 .insp-mini-card .insp-page-title { font-size: 9.5pt; }
    .insp-cards-grid.is-grid4 .insp-mini-card .insp-meta-row { font-size: 6.9pt; }
    .insp-cards-grid.is-grid4 .insp-mini-card .insp-footer-defect { font-size: 7.6pt; }
    .insp-cards-grid.is-grid4 .insp-mini-card .stamp-box { width: 12.5mm; }
    .insp-cards-grid.is-grid4 .insp-mini-card .stamp-area { height: 6mm; }

    /* Cover summary pages */
    .insp-cover-head {
      align-items: flex-start;
      border-bottom: 2px solid var(--accent);
      display: flex;
      flex: 0 0 auto;
      gap: 10px;
      justify-content: space-between;
      margin-bottom: 2.5mm;
      padding-bottom: 2mm;
    }
    .insp-cover-title { color: var(--accent-dark); font-size: 15pt; font-weight: 800; }
    .insp-cover-sub { color: #334155; display: flex; flex-wrap: wrap; font-size: 9pt; gap: 3mm; margin-top: 1mm; }
    .insp-kpi-box {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 5px;
      display: flex;
      flex: 0 0 auto;
      flex-direction: column;
      gap: 1.6mm;
      margin-bottom: 2.2mm;
      padding: 2mm 3mm;
    }
    .insp-kpi-row { align-items: center; display: flex; flex-wrap: wrap; gap: 2mm 3mm; font-size: 8.8pt; font-weight: 700; }
    .insp-kpi-chip {
      background: #fff;
      border: 1px solid #cbd5e1;
      border-radius: 999px;
      color: #0f172a;
      display: inline-flex;
      font-size: 8.2pt;
      font-weight: 700;
      gap: 4px;
      padding: 1px 8px;
    }
    .insp-kpi-chip.is-a { background: #fef2f2; border-color: #fecaca; color: #b91c1c; }
    .insp-kpi-chip.is-b { background: #fffbeb; border-color: #fde68a; color: #b45309; }
    .insp-kpi-chip.is-c { background: #ecfdf5; border-color: #a7f3d0; color: #047857; }
    .insp-kpi-chip.is-corr { background: #fef3c7; border-color: #f59e0b; color: #92400e; }
    .insp-defect-chips { display: flex; flex-wrap: wrap; gap: 1.3mm 2mm; }
    .insp-defect-chip {
      background: #e6fffa;
      border: 1px solid #99f6e4;
      border-radius: 4px;
      color: var(--accent-dark);
      font-size: 7.7pt;
      font-weight: 700;
      padding: 0.6mm 2mm;
    }
    .insp-cover-table {
      border-collapse: collapse;
      font-size: 8.2pt;
      line-height: 1.25;
      table-layout: fixed;
      width: 100%;
    }
    .insp-cover-table th, .insp-cover-table td {
      border: 1px solid #cbd5e1;
      padding: 2.5px 4px;
      text-align: left;
      vertical-align: middle;
      word-break: break-word;
    }
    .insp-cover-table th { background: #edf7f8; color: var(--accent-dark); font-weight: 800; }
    .insp-cover-row { cursor: pointer; }
    .insp-cover-row:hover td { background: #f8fafc; }
    .insp-empty-state {
      background: #fff;
      border: 1px solid var(--line);
      border-radius: 12px;
      color: #475569;
      font-size: 14px;
      font-weight: 700;
      max-width: 680px;
      padding: 36px 28px;
      text-align: center;
      width: 100%;
    }
    .insp-no-photo-box {
      align-items: center;
      background: #f8fafc;
      border: 1px dashed #cbd5e1;
      color: #64748b;
      display: flex;
      flex: 1 1 0;
      flex-direction: column;
      font-size: 14pt;
      font-weight: 700;
      gap: 6px;
      justify-content: center;
      text-align: center;
    }

    /* Lightbox & Note Modal */
    .insp-lightbox {
      align-items: center;
      background: rgba(15, 23, 42, 0.9);
      display: flex;
      flex-direction: column;
      gap: 10px;
      inset: 0;
      justify-content: center;
      padding: 18px;
      position: fixed;
      z-index: 3000;
    }
    .insp-lightbox[hidden] { display: none !important; }
    .insp-lb-stage {
      align-items: center;
      display: flex;
      flex: 1 1 auto;
      justify-content: center;
      min-height: 0;
      overflow: hidden;
      position: relative;
      user-select: none;
      width: 100%;
    }
    .insp-lb-img {
      background: #fff;
      border-radius: 6px;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.45);
      cursor: zoom-in;
      max-height: 76vh;
      max-width: 86vw;
      object-fit: contain;
      transform-origin: center center;
      user-select: none;
      -webkit-user-drag: none;
    }
    .insp-lb-bar {
      align-items: center;
      background: rgba(30, 41, 59, 0.95);
      border: 1px solid rgba(148, 163, 184, 0.35);
      border-radius: 14px;
      color: #f8fafc;
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      justify-content: center;
      max-width: 94vw;
      padding: 9px 14px;
    }
    .insp-lb-meta { font-size: 12.5px; font-weight: 700; }
    .insp-lb-note { color: #fde68a; font-size: 12px; font-weight: 700; }
    .insp-note-modal {
      align-items: center;
      background: rgba(15, 23, 42, 0.55);
      display: flex;
      inset: 0;
      justify-content: center;
      padding: 16px;
      position: fixed;
      z-index: 3200;
    }
    .insp-note-modal[hidden] { display: none !important; }
    .insp-note-card {
      background: #fff;
      border-radius: 14px;
      box-shadow: 0 16px 40px rgba(15, 23, 42, 0.28);
      display: flex;
      flex-direction: column;
      gap: 10px;
      max-width: 440px;
      padding: 16px;
      width: 100%;
    }
    .insp-note-card h3 { color: #0f172a; font-size: 15px; margin: 0; }
    .insp-note-card textarea {
      border: 1px solid var(--line);
      border-radius: 8px;
      font-family: inherit;
      font-size: 13px;
      min-height: 80px;
      padding: 9px 10px;
      resize: vertical;
      width: 100%;
    }
    .insp-note-actions { display: flex; gap: 8px; justify-content: flex-end; }
    .insp-toast {
      background: var(--accent-dark);
      border-radius: 10px;
      bottom: 18px;
      box-shadow: 0 10px 24px rgba(15, 23, 42, 0.24);
      color: #fff;
      font-size: 13px;
      font-weight: 700;
      max-width: 430px;
      padding: 10px 15px;
      position: fixed;
      right: 18px;
      z-index: 3500;
    }
    .insp-toast[hidden] { display: none !important; }

    @media (max-width: 900px) {
      body { overflow-x: hidden; padding: 8px; }
      .insp-workspace { flex-direction: column; max-width: 100%; width: 100%; }
      .insp-main-col { max-width: 100%; width: 100%; }
      .no-print-bar { position: static; }
      .insp-toc-sidebar { max-height: 48vh; position: static; width: 100%; }
      .insp-print-btn { margin-left: 0; }
      .report-wrap { align-items: flex-start; overflow-x: auto; padding-bottom: 10px; width: 100%; -webkit-overflow-scrolling: touch; }
      .insp-a4-page { flex: 0 0 auto; scroll-margin-top: 12px; }
      .insp-input-chip input { width: 104px; }
    }
    @media print {
      :root { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body { background: #fff !important; margin: 0 !important; padding: 0 !important; width: 210mm !important; }
      body.is-landscape { width: 297mm !important; }
      .insp-workspace, .insp-main-col { display: block !important; margin: 0 !important; max-width: none !important; padding: 0 !important; width: auto !important; }
      .no-print, .no-print-bar, .insp-toc-sidebar, .insp-photo-ctrl, .insp-skip-rec-btn, .insp-lightbox, .insp-note-modal, .insp-toast { display: none !important; }
      .report-wrap { display: block !important; margin: 0 !important; padding: 0 !important; width: 210mm !important; }
      body.is-landscape .report-wrap { width: 297mm !important; }
      .insp-a4-page {
        border: none !important;
        box-shadow: none !important;
        break-after: page !important;
        break-inside: avoid !important;
        height: 285mm !important;
        margin: 0 !important;
        max-height: 285mm !important;
        outline: none !important;
        page-break-after: always !important;
        page-break-inside: avoid !important;
        width: 210mm !important;
      }
      body.is-landscape .insp-a4-page {
        height: 198mm !important;
        max-height: 198mm !important;
        width: 297mm !important;
      }
      .insp-a4-page:last-child { break-after: avoid !important; page-break-after: avoid !important; }
      body.print-cover-only .insp-a4-page:not(.insp-cover-page) { display: none !important; }
      body.print-cover-only .insp-cover-page.is-last-cover { break-after: avoid !important; page-break-after: avoid !important; }
      .insp-photo-img { cursor: default !important; }
    }
  </style>
</head>
<body>
  <div class="insp-workspace" id="inspWorkspace">
    <aside class="insp-toc-sidebar no-print" id="inspTocSidebar" aria-label="巡檢資料夾目錄">
      <div class="insp-toc-head">
        <span class="insp-toc-head-title">📑 巡檢目錄</span>
        <button type="button" class="insp-mini-btn" id="inspSelectAllBtn">取消全選</button>
        <div class="insp-toc-stat" id="inspTocStat">已選 0/0 筆 · 0 張</div>
      </div>
      <div class="insp-toc-list" id="inspTocList"></div>
    </aside>

    <main class="insp-main-col">
      <div class="no-print-bar no-print">
        <div class="insp-toolbar-card">
          <div class="insp-toolbar-row">
            <button type="button" class="insp-tool-btn is-active" id="inspTocToggleBtn" title="顯示/收合左側目錄">📑 目錄</button>
            <label class="insp-input-chip" title="搜尋設備名、圖號、正確圖號、不良項目、目錄或補註">
              <span>🔍</span>
              <input type="search" id="inspSearchInput" placeholder="設備 / 圖號 / 不良 / 備註" />
            </label>
            <label class="insp-select-chip" title="依緩急程度或圖資修正篩選">
              <span>緩急</span>
              <select id="inspUrgencyFilter">
                <option value="all">全部緩急</option>
                <option value="A">A:緊急</option>
                <option value="B">B:一般</option>
                <option value="C">C:較輕</option>
                <option value="D">D:當場處理</option>
                <option value="CORR">⚠️ 需圖資修正</option>
              </select>
            </label>
            <label class="insp-select-chip" title="依不良項目篩選">
              <span>不良</span>
              <select id="inspDefectFilter">
                <option value="all">全部項目</option>
              </select>
            </label>
            <label class="insp-select-chip" title="切換報告排序">
              <span>排序</span>
              <select id="inspSortSelect">
                <option value="orig">原資料夾序</option>
                <option value="urgency">緩急 A→D</option>
                <option value="code">依圖號</option>
                <option value="time_asc">先拍先印</option>
                <option value="time_desc">後拍先印</option>
              </select>
            </label>
            <label class="insp-select-chip" title="切換合併或逐張出卡模式">
              <span>模式</span>
              <select id="inspGroupModeSelect">
                <option value="record">依設備合併</option>
                <option value="per_photo">每張獨立一卡</option>
              </select>
            </label>
          </div>
          <div class="insp-toolbar-row">
            <label class="insp-select-chip" title="切換每頁排版密度">
              <span>排版</span>
              <select id="inspLayoutSelect">
                <option value="pair">每頁 2 張 / 2 卡</option>
                <option value="single">每頁 1 張 / 1 卡滿版</option>
                <option value="grid4">每頁 4 張 / 4 卡 (2×2)</option>
              </select>
            </label>
            <label class="insp-select-chip" title="切換 A4 紙張方向">
              <span>紙張</span>
              <select id="inspOrientSelect">
                <option value="portrait">A4 直式</option>
                <option value="landscape">A4 橫式</option>
              </select>
            </label>
            <label class="insp-input-chip" title="本文第一頁的起始頁碼">
              <span>起頁</span>
              <input type="number" id="inspStartPageInput" min="1" max="9999" value="1" />
            </label>
            <label class="insp-select-chip" title="頁碼顯示格式">
              <span>頁碼</span>
              <select id="inspPageNumModeSelect">
                <option value="full">第 X 頁 / 共 Y 頁</option>
                <option value="simple">僅印 第 X 頁</option>
                <option value="hide">不印頁碼</option>
              </select>
            </label>
            <label class="insp-input-chip" title="自訂報告標題（留空不顯示）">
              <span>🏷️ 標題</span>
              <input type="text" id="inspTitleInput" placeholder="選填報告標題" />
            </label>
            <label class="insp-input-chip" title="巡視人員姓名（留空不顯示）">
              <span>👤 人員</span>
              <input type="text" id="inspInspectorInput" placeholder="選填巡視人員" style="width:94px;" />
            </label>
            <label class="insp-check-chip" id="inspCoverLabel" title="在第一頁加入巡檢不良彙整總表與統計">
              <input type="checkbox" id="inspCoverChk" />
              <span>📋 附彙整總表</span>
            </label>
            <label class="insp-check-chip is-checked" id="inspStampLabel" title="顯示或隱藏「巡視｜改修」蓋章格">
              <input type="checkbox" id="inspStampChk" checked />
              <span>🖼️ 蓋章格</span>
            </label>
            <label class="insp-check-chip" id="inspNoPhotoLabel" title="是否納入沒有照片的純文字巡檢紀錄">
              <input type="checkbox" id="inspNoPhotoChk" />
              <span>📝 含無照片</span>
            </label>
            <label class="insp-check-chip is-checked" id="inspAutoRotateLabel" title="自動依格位方向轉向放大">
              <input type="checkbox" id="inspAutoRotateChk" checked />
              <span>🔄 智慧轉向</span>
            </label>
            <button type="button" class="insp-tool-btn is-warn" id="inspRestoreHiddenBtn" hidden>👁️ 還原略過 (0)</button>
            <button type="button" class="insp-tool-btn" id="inspResetBtn" title="回復為匯出時預設排版與篩選">↩️ 回復預設</button>
            <button type="button" class="insp-tool-btn is-save" id="inspSaveHtmlBtn" title="將目前勾選、順序、旋轉、備註與排版存成新的 HTML">💾 另存已排版.html</button>
            <button type="button" class="insp-tool-btn is-save" id="inspPrintCoverOnlyBtn" hidden title="僅列印彙整總表封面">🖨️ 僅印總表</button>
            <button type="button" class="insp-print-btn" id="inspPrintBtn">🖨️ 一鍵列印 / PDF</button>
          </div>
        </div>
      </div>

      <div class="report-wrap" id="inspReportWrap"></div>
    </main>
  </div>

  <div class="insp-lightbox no-print" id="inspLightbox" hidden role="dialog" aria-modal="true" aria-label="相片放大檢視">
    <div class="insp-lb-stage" id="inspLbStage">
      <img class="insp-lb-img" id="inspLbImg" src="" alt="放大檢視" draggable="false" />
    </div>
    <div class="insp-lb-bar">
      <button type="button" class="insp-ctrl-btn" id="inspLbPrevBtn" title="上一張 (←)">◀</button>
      <button type="button" class="insp-ctrl-btn" id="inspLbNextBtn" title="下一張 (→)">▶</button>
      <span class="insp-lb-meta" id="inspLbMeta"></span>
      <span class="insp-lb-note" id="inspLbNote" hidden></span>
      <button type="button" class="insp-ctrl-btn" id="inspLbOutBtn" title="縮小 (-)">－</button>
      <button type="button" class="insp-ctrl-btn" id="inspLbResetBtn" title="100% (0)">100%</button>
      <button type="button" class="insp-ctrl-btn" id="inspLbInBtn" title="放大 (+)">＋</button>
      <button type="button" class="insp-ctrl-btn" id="inspLbRotateBtn">↻ 旋轉 90°</button>
      <button type="button" class="insp-ctrl-btn" id="inspLbNoteBtn">✎ 編輯備註</button>
      <button type="button" class="insp-ctrl-btn is-hide" id="inspLbCloseBtn">✕ 關閉 (ESC)</button>
    </div>
  </div>

  <div class="insp-note-modal no-print" id="inspNoteModal" hidden role="dialog" aria-modal="true" aria-labelledby="inspNoteModalTitle">
    <div class="insp-note-card">
      <h3 id="inspNoteModalTitle">✎ 編輯照片補註說明</h3>
      <textarea id="inspNoteInput" placeholder="輸入補註文字（例如：礙子裂痕、樹木接近導線；留空則列印時不佔空間）"></textarea>
      <div class="insp-note-actions">
        <button type="button" class="insp-tool-btn" id="inspNoteClearBtn">清除</button>
        <button type="button" class="insp-tool-btn" id="inspNoteCancelBtn">取消</button>
        <button type="button" class="insp-print-btn" id="inspNoteSaveBtn" style="margin-left:0;">儲存備註</button>
      </div>
    </div>
  </div>

  <div class="insp-toast no-print" id="inspToast" hidden></div>

  <script id="inspectionInitialData" type="application/json">${safeJson}<\/script>
  <script>
    (() => {
      const dataEl = document.getElementById("inspectionInitialData");
      const INITIAL_DATA = JSON.parse(dataEl ? dataEl.textContent : "{}");

      const URGENCY_LABELS = { A: "A:緊急", B: "B:一般", C: "C:較輕", D: "D:當場處理" };
      const URGENCY_ORDER = { A: 0, B: 1, C: 2, D: 3 };

      function normUrgency(v) {
        const s = String(v || "C").trim().toUpperCase();
        if (s.startsWith("A")) return "A";
        if (s.startsWith("B")) return "B";
        if (s.startsWith("D")) return "D";
        return "C";
      }

      function normalizeState(raw) {
        const s = JSON.parse(JSON.stringify(raw || {}));
        s.folders = Array.isArray(s.folders) ? s.folders.map((f) => ({
          id: String(f.id || ""),
          name: String(f.name || "未命名資料夾"),
          parentId: f.parentId ? String(f.parentId) : null,
        })) : [];
        s.records = Array.isArray(s.records) ? s.records.map((r, idx) => ({
          id: String(r.id || ("rec_" + idx)),
          origIdx: Number.isFinite(Number(r.origIdx)) ? Number(r.origIdx) : idx,
          seqNo: Number(r.seqNo) || (idx + 1),
          name: String(r.name || ""),
          code: String(r.code || ""),
          defect: String(r.defect || ""),
          urgency: normUrgency(r.urgency),
          needCorrection: Boolean(r.needCorrection),
          correctCode: String(r.correctCode || ""),
          folderId: r.folderId ? String(r.folderId) : null,
          folderPath: String(r.folderPath || ""),
          lat: r.lat !== undefined && r.lat !== null && isFinite(Number(r.lat)) ? Number(r.lat) : null,
          lng: r.lng !== undefined && r.lng !== null && isFinite(Number(r.lng)) ? Number(r.lng) : null,
          selected: r.selected !== false,
          hidden: Boolean(r.hidden),
          photos: Array.isArray(r.photos) ? r.photos.map((p, pIdx) => ({
            id: String(p.id || ((r.id || ("rec_" + idx)) + "_p" + pIdx)),
            src: String(p.src || ""),
            cardPath: String(p.cardPath || ""),
            fileName: String(p.fileName || ""),
            capturedAt: p.capturedAt || null,
            dateKey: String(p.dateKey || "unknown"),
            timeStr: String(p.timeStr || ""),
            soloPage: Boolean(p.soloPage),
            rotation: (((Number(p.rotation) || 0) % 360) + 360) % 360,
            note: String(p.note || ""),
            hidden: Boolean(p.hidden),
          })) : [],
        })) : [];
        s.groupMode = s.groupMode === "per_photo" ? "per_photo" : "record";
        s.layoutMode = (s.layoutMode === "single" || s.layoutMode === "grid4") ? s.layoutMode : "pair";
        s.paperOrientation = s.paperOrientation === "landscape" ? "landscape" : "portrait";
        s.sortBy = ["orig", "urgency", "code", "time_asc", "time_desc"].includes(s.sortBy) ? s.sortBy : "orig";
        s.filterUrgency = ["all", "A", "B", "C", "CORR"].includes(s.filterUrgency) ? s.filterUrgency : "all";
        s.filterDefect = s.filterDefect || "all";
        s.filterKeyword = s.filterKeyword || "";
        s.includeCover = Boolean(s.includeCover);
        s.includeNoPhoto = Boolean(s.includeNoPhoto);
        s.showStampBoxes = s.showStampBoxes !== false;
        s.autoRotate = s.autoRotate !== false;
        const offset = parseInt(s.startPageOffset, 10);
        s.startPageOffset = (isFinite(offset) && offset >= 1) ? offset : 1;
        s.pageNumMode = (s.pageNumMode === "simple" || s.pageNumMode === "hide") ? s.pageNumMode : "full";
        s.reportTitle = String(s.reportTitle || "");
        s.inspectorName = String(s.inspectorName || "");
        return s;
      }

      const DEFAULT_STATE = normalizeState(INITIAL_DATA);
      let docState = normalizeState(INITIAL_DATA);
      const collapsedFolderIds = new Set();

      const workspaceEl = document.getElementById("inspWorkspace");
      const tocToggleBtn = document.getElementById("inspTocToggleBtn");
      const selectAllBtn = document.getElementById("inspSelectAllBtn");
      const tocStatEl = document.getElementById("inspTocStat");
      const tocListEl = document.getElementById("inspTocList");
      const pageSizeStyleEl = document.getElementById("inspPageSizeStyle");
      const wrapEl = document.getElementById("inspReportWrap");

      const searchInput = document.getElementById("inspSearchInput");
      const urgencyFilterSel = document.getElementById("inspUrgencyFilter");
      const defectFilterSel = document.getElementById("inspDefectFilter");
      const sortSel = document.getElementById("inspSortSelect");
      const groupModeSel = document.getElementById("inspGroupModeSelect");
      const layoutSel = document.getElementById("inspLayoutSelect");
      const orientSel = document.getElementById("inspOrientSelect");
      const startPageInput = document.getElementById("inspStartPageInput");
      const pageNumModeSel = document.getElementById("inspPageNumModeSelect");
      const titleInput = document.getElementById("inspTitleInput");
      const inspectorInput = document.getElementById("inspInspectorInput");
      const coverChk = document.getElementById("inspCoverChk");
      const coverLbl = document.getElementById("inspCoverLabel");
      const stampChk = document.getElementById("inspStampChk");
      const stampLbl = document.getElementById("inspStampLabel");
      const noPhotoChk = document.getElementById("inspNoPhotoChk");
      const noPhotoLbl = document.getElementById("inspNoPhotoLabel");
      const autoRotateChk = document.getElementById("inspAutoRotateChk");
      const autoRotateLbl = document.getElementById("inspAutoRotateLabel");
      const restoreBtn = document.getElementById("inspRestoreHiddenBtn");
      const resetBtn = document.getElementById("inspResetBtn");
      const saveHtmlBtn = document.getElementById("inspSaveHtmlBtn");
      const printCoverOnlyBtn = document.getElementById("inspPrintCoverOnlyBtn");
      const printBtn = document.getElementById("inspPrintBtn");

      const lightboxEl = document.getElementById("inspLightbox");
      const lbStageEl = document.getElementById("inspLbStage");
      const lbImgEl = document.getElementById("inspLbImg");
      const lbPrevBtn = document.getElementById("inspLbPrevBtn");
      const lbNextBtn = document.getElementById("inspLbNextBtn");
      const lbMetaEl = document.getElementById("inspLbMeta");
      const lbNoteEl = document.getElementById("inspLbNote");
      const lbOutBtn = document.getElementById("inspLbOutBtn");
      const lbResetBtn = document.getElementById("inspLbResetBtn");
      const lbInBtn = document.getElementById("inspLbInBtn");
      const lbRotateBtn = document.getElementById("inspLbRotateBtn");
      const lbNoteBtn = document.getElementById("inspLbNoteBtn");
      const lbCloseBtn = document.getElementById("inspLbCloseBtn");

      const noteModalEl = document.getElementById("inspNoteModal");
      const noteInputEl = document.getElementById("inspNoteInput");
      const noteClearBtn = document.getElementById("inspNoteClearBtn");
      const noteCancelBtn = document.getElementById("inspNoteCancelBtn");
      const noteSaveBtn = document.getElementById("inspNoteSaveBtn");
      const toastEl = document.getElementById("inspToast");

      let visiblePhotoNavList = [];
      let activeLbTarget = null;
      let activeNoteTarget = null;
      let highlightedRecId = "";
      let toastTimer = null;
      let lbZoom = 1;
      let lbPanX = 0;
      let lbPanY = 0;
      let lbDragging = false;
      let lbDragStartX = 0;
      let lbDragStartY = 0;
      let lbBasePanX = 0;
      let lbBasePanY = 0;

      if (window.innerWidth < 1200 && workspaceEl && tocToggleBtn) {
        workspaceEl.classList.add("is-toc-collapsed");
        tocToggleBtn.classList.remove("is-active");
      }

      function esc(str) {
        return String(str == null ? "" : str)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      }

      function showToast(msg) {
        if (!toastEl) return;
        toastEl.textContent = msg;
        toastEl.hidden = false;
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { toastEl.hidden = true; }, 4200);
      }

      function splitDefectTokens(defect) {
        return String(defect || "")
          .split(/[,、;；\\s]+/)
          .map((t) => t.trim())
          .filter(Boolean);
      }

      function getHeaderDateLabel() {
        if (docState.exportedAt) {
          const d = new Date(docState.exportedAt);
          if (!isNaN(d.getTime())) {
            const pad = (n) => String(n).padStart(2, "0");
            return d.getFullYear() + "/" + pad(d.getMonth() + 1) + "/" + pad(d.getDate());
          }
        }
        const now = new Date();
        const pad = (n) => String(n).padStart(2, "0");
        return now.getFullYear() + "/" + pad(now.getMonth() + 1) + "/" + pad(now.getDate());
      }

      function applyPaperOrientation(orientation) {
        const isLandscape = orientation === "landscape";
        docState.paperOrientation = isLandscape ? "landscape" : "portrait";
        if (pageSizeStyleEl) {
          pageSizeStyleEl.textContent = isLandscape
            ? "@page { size: A4 landscape; margin: 0; }"
            : "@page { size: A4 portrait; margin: 0; }";
        }
        document.body.classList.toggle("is-landscape", isLandscape);
      }

      function recordMatchesFilter(rec) {
        if (docState.filterUrgency === "CORR") {
          if (!rec.needCorrection) return false;
        } else if (docState.filterUrgency !== "all") {
          if (rec.urgency !== docState.filterUrgency) return false;
        }
        if (docState.filterDefect !== "all") {
          const tokens = splitDefectTokens(rec.defect);
          if (!tokens.includes(docState.filterDefect) && !rec.defect.includes(docState.filterDefect)) return false;
        }
        const kw = String(docState.filterKeyword || "").normalize("NFKC").trim().toLowerCase();
        if (kw) {
          const notes = (rec.photos || []).map((p) => p.note || "").join(" ");
          const hay = [rec.name, rec.code, rec.correctCode, rec.defect, rec.folderPath, notes]
            .join(" ")
            .normalize("NFKC")
            .toLowerCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      }

      function getRecordTimestamp(rec, mode) {
        const times = (rec.photos || [])
          .filter((p) => !p.hidden && p.capturedAt)
          .map((p) => new Date(p.capturedAt).getTime())
          .filter((t) => isFinite(t) && t > 0);
        if (!times.length) return null;
        return mode === "asc" ? Math.min(...times) : Math.max(...times);
      }

      function sortRecords(list, sortBy) {
        const arr = list.slice();
        if (sortBy === "urgency") {
          arr.sort((a, b) => {
            const ua = URGENCY_ORDER[a.urgency] ?? 9;
            const ub = URGENCY_ORDER[b.urgency] ?? 9;
            if (ua !== ub) return ua - ub;
            return a.origIdx - b.origIdx;
          });
        } else if (sortBy === "code") {
          arr.sort((a, b) => {
            const cmp = String(a.code || "").localeCompare(String(b.code || ""), "zh-Hant", { numeric: true });
            return cmp !== 0 ? cmp : (a.origIdx - b.origIdx);
          });
        } else if (sortBy === "time_asc" || sortBy === "time_desc") {
          const mode = sortBy === "time_asc" ? "asc" : "desc";
          arr.sort((a, b) => {
            const ta = getRecordTimestamp(a, mode);
            const tb = getRecordTimestamp(b, mode);
            if (ta !== null && tb !== null && ta !== tb) return mode === "asc" ? (ta - tb) : (tb - ta);
            if (ta !== null && tb === null) return -1;
            if (ta === null && tb !== null) return 1;
            return a.origIdx - b.origIdx;
          });
        } else {
          arr.sort((a, b) => a.origIdx - b.origIdx);
        }
        return arr;
      }

      function paginateRecordPhotos(photos, layoutMode) {
        const list = (photos || []).filter((p) => p && !p.hidden && p.src);
        if (!list.length) return [];
        if (layoutMode === "single") return list.map((p) => [p]);
        const maxPerChunk = layoutMode === "grid4" ? 4 : 2;
        const chunks = [];
        let buf = [];
        for (let i = 0; i < list.length; i++) {
          const item = list[i];
          if (item.soloPage) {
            if (buf.length) { chunks.push(buf); buf = []; }
            chunks.push([item]);
          } else {
            buf.push(item);
            if (buf.length >= maxPerChunk) { chunks.push(buf); buf = []; }
          }
        }
        if (buf.length) chunks.push(buf);
        return chunks;
      }

      function populateDefectFilter() {
        if (!defectFilterSel) return;
        const counts = new Map();
        docState.records.forEach((rec) => {
          splitDefectTokens(rec.defect).forEach((tok) => {
            counts.set(tok, (counts.get(tok) || 0) + 1);
          });
        });
        const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-Hant"));
        const opts = ['<option value="all">全部項目</option>'];
        sorted.forEach(([tok, cnt]) => {
          opts.push('<option value="' + esc(tok) + '">' + esc(tok) + " (" + cnt + ")</option>");
        });
        defectFilterSel.innerHTML = opts.join("");
        if (docState.filterDefect !== "all" && !counts.has(docState.filterDefect)) {
          docState.filterDefect = "all";
        }
        defectFilterSel.value = docState.filterDefect;
      }

      function syncToolbarControls() {
        if (searchInput && searchInput.value !== docState.filterKeyword) searchInput.value = docState.filterKeyword;
        if (urgencyFilterSel) urgencyFilterSel.value = docState.filterUrgency;
        if (sortSel) sortSel.value = docState.sortBy;
        if (groupModeSel) groupModeSel.value = docState.groupMode;
        if (layoutSel) layoutSel.value = docState.layoutMode;
        if (orientSel) orientSel.value = docState.paperOrientation;
        if (startPageInput && document.activeElement !== startPageInput) {
          startPageInput.value = String(docState.startPageOffset);
        }
        if (pageNumModeSel) pageNumModeSel.value = docState.pageNumMode;
        if (titleInput && titleInput.value !== docState.reportTitle) titleInput.value = docState.reportTitle;
        if (inspectorInput && inspectorInput.value !== docState.inspectorName) inspectorInput.value = docState.inspectorName;
        if (coverChk) coverChk.checked = docState.includeCover;
        if (coverLbl) coverLbl.classList.toggle("is-checked", docState.includeCover);
        if (stampChk) stampChk.checked = docState.showStampBoxes;
        if (stampLbl) stampLbl.classList.toggle("is-checked", docState.showStampBoxes);
        if (noPhotoChk) noPhotoChk.checked = docState.includeNoPhoto;
        if (noPhotoLbl) noPhotoLbl.classList.toggle("is-checked", docState.includeNoPhoto);
        if (autoRotateChk) autoRotateChk.checked = docState.autoRotate;
        if (autoRotateLbl) autoRotateLbl.classList.toggle("is-checked", docState.autoRotate);
        document.title = (docState.reportTitle.trim() || docState.archiveTitle || "巡檢報告工作台");
      }

      function buildFolderTreeMaps() {
        const childrenByParent = new Map();
        docState.folders.forEach((f) => {
          const pid = f.parentId || null;
          if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
          childrenByParent.get(pid).push(f);
        });
        const recsByFolder = new Map();
        docState.records.forEach((r) => {
          const fid = r.folderId && docState.folders.some((f) => f.id === r.folderId) ? r.folderId : null;
          if (!recsByFolder.has(fid)) recsByFolder.set(fid, []);
          recsByFolder.get(fid).push(r);
        });
        const collectSubtreeIds = (folderId) => {
          const ids = [];
          (recsByFolder.get(folderId) || []).forEach((r) => ids.push(r.id));
          (childrenByParent.get(folderId) || []).forEach((child) => {
            collectSubtreeIds(child.id).forEach((id) => ids.push(id));
          });
          return ids;
        };
        return { childrenByParent, recsByFolder, collectSubtreeIds };
      }

      function renderTocSidebar(summaryByRecId) {
        if (!tocListEl || !tocStatEl) return;
        const selectedRecs = docState.records.filter((r) => r.selected);
        const totalVisPhotos = Array.from(summaryByRecId.values()).reduce((sum, info) => sum + info.photoCount, 0);
        tocStatEl.textContent = "已選 " + selectedRecs.length + "/" + docState.records.length + " 筆 · 出頁 " + summaryByRecId.size + " 筆 / " + totalVisPhotos + " 張";
        if (selectAllBtn) {
          const allSelected = docState.records.length > 0 && selectedRecs.length === docState.records.length;
          selectAllBtn.textContent = allSelected ? "取消全選" : "全選";
        }

        const { childrenByParent, recsByFolder, collectSubtreeIds } = buildFolderTreeMaps();
        const recById = new Map(docState.records.map((r) => [r.id, r]));

        const renderRecordItem = (rec) => {
          const visPhotos = (rec.photos || []).filter((p) => !p.hidden && p.src);
          const firstPhoto = visPhotos[0] || null;
          const thumbHtml = firstPhoto
            ? '<img src="' + esc(firstPhoto.src) + '" alt="" loading="lazy" />'
            : "無照";
          const info = summaryByRecId.get(rec.id);
          let badgeHtml = "";
          if (rec.hidden) {
            badgeHtml = '<span class="insp-toc-badge is-warn">已略過 ↺</span>';
          } else if (info) {
            const pText = docState.pageNumMode === "hide" ? (info.photoCount + "張") : (info.photoCount + "張 · P" + info.startPage);
            badgeHtml = '<span class="insp-toc-badge">' + esc(pText) + "</span>";
          } else if (!rec.photos.length && !docState.includeNoPhoto) {
            badgeHtml = '<span class="insp-toc-badge">無照片</span>';
          } else if (!recordMatchesFilter(rec)) {
            badgeHtml = '<span class="insp-toc-badge">已篩除</span>';
          }
          const cls = [
            "insp-toc-item",
            rec.hidden ? "is-skipped" : "",
            !rec.selected ? "is-unchecked" : "",
            highlightedRecId === rec.id ? "is-highlighted" : "",
          ].filter(Boolean).join(" ");
          return (
            '<div class="' + cls + '" data-toc-rec="' + esc(rec.id) + '" data-toc-restore="' + (rec.hidden ? esc(rec.id) : "") + '">' +
              '<input type="checkbox" data-rec-select="' + esc(rec.id) + '"' + (rec.selected ? " checked" : "") + ' aria-label="選取 ' + esc(rec.name || rec.code) + '" />' +
              '<div class="insp-toc-thumb">' + thumbHtml + "</div>" +
              '<div class="insp-toc-item-main">' +
                '<div class="insp-toc-item-title">' +
                  '<span class="urgency-pill urgency-' + esc(rec.urgency) + '">' + esc(rec.urgency) + "</span>" +
                  '<span class="insp-toc-item-name">' + esc(rec.name || rec.code || "未命名") + "</span>" +
                "</div>" +
                '<div class="insp-toc-item-sub">' + esc(rec.code || "無圖號") + (rec.defect ? " · " + esc(rec.defect) : "") + "</div>" +
              "</div>" +
              badgeHtml +
            "</div>"
          );
        };

        const renderFolderNode = (folder, isNested) => {
          const subtreeIds = collectSubtreeIds(folder.id);
          if (!subtreeIds.length) return "";
          const selCount = subtreeIds.filter((id) => recById.get(id)?.selected).length;
          const allChecked = selCount > 0 && selCount === subtreeIds.length;
          const isIndet = selCount > 0 && selCount < subtreeIds.length;
          const collapsed = collapsedFolderIds.has(folder.id);
          const directRecs = recsByFolder.get(folder.id) || [];
          const childFolders = childrenByParent.get(folder.id) || [];
          const childHtml = directRecs.map(renderRecordItem).join("") + childFolders.map((cf) => renderFolderNode(cf, true)).join("");
          return (
            '<section class="insp-tree-folder' + (isNested ? " is-nested" : "") + '">' +
              '<div class="insp-tree-folder-head" data-folder-toggle="' + esc(folder.id) + '">' +
                '<input type="checkbox" data-folder-select="' + esc(folder.id) + '"' + (allChecked ? " checked" : "") + (isIndet ? ' data-indeterminate="1"' : "") + ' aria-label="選取資料夾 ' + esc(folder.name) + '" />' +
                '<span class="insp-tree-arrow">' + (collapsed ? "▸" : "▾") + "</span>" +
                '<span class="insp-tree-folder-name" title="' + esc(folder.name) + '">' + esc(folder.name) + "</span>" +
                '<span class="insp-tree-folder-count">' + subtreeIds.length + "</span>" +
              "</div>" +
              '<div class="insp-tree-children"' + (collapsed ? " hidden" : "") + ">" + childHtml + "</div>" +
            "</section>"
          );
        };

        let html = (childrenByParent.get(null) || []).map((f) => renderFolderNode(f, false)).join("");
        const uncategorized = recsByFolder.get(null) || [];
        if (uncategorized.length) {
          const collapsed = collapsedFolderIds.has("__uncat__");
          const selCount = uncategorized.filter((r) => r.selected).length;
          const allChecked = selCount > 0 && selCount === uncategorized.length;
          const isIndet = selCount > 0 && selCount < uncategorized.length;
          html += (
            '<section class="insp-tree-folder">' +
              '<div class="insp-tree-folder-head" data-folder-toggle="__uncat__">' +
                '<input type="checkbox" data-folder-select="__uncat__"' + (allChecked ? " checked" : "") + (isIndet ? ' data-indeterminate="1"' : "") + ' aria-label="選取未歸類紀錄" />' +
                '<span class="insp-tree-arrow">' + (collapsed ? "▸" : "▾") + "</span>" +
                '<span class="insp-tree-folder-name">未歸類</span>' +
                '<span class="insp-tree-folder-count">' + uncategorized.length + "</span>" +
              "</div>" +
              '<div class="insp-tree-children"' + (collapsed ? " hidden" : "") + ">" + uncategorized.map(renderRecordItem).join("") + "</div>" +
            "</section>"
          );
        }
        tocListEl.innerHTML = html || '<div style="padding:12px;color:#64748b;font-size:12px;text-align:center;">無巡檢紀錄</div>';
        tocListEl.querySelectorAll('input[data-indeterminate="1"]').forEach((cb) => {
          cb.indeterminate = true;
        });
      }

      function renderStampBoxesHtml() {
        if (!docState.showStampBoxes) return "";
        return '<div class="stamp-boxes"><div class="stamp-box"><div class="stamp-label">巡視</div><div class="stamp-area"></div></div><div class="stamp-box"><div class="stamp-label">改修</div><div class="stamp-area"></div></div></div>';
      }

      function renderPhotoBoxHtml(rec, photo, visIdx, visTotal, compact) {
        const rot = (((Number(photo.rotation) || 0) % 360) + 360) % 360;
        const noteText = String(photo.note || "").trim();
        const ctrlBtns = [];
        if (!compact) {
          ctrlBtns.push('<span class="insp-photo-idx">#' + (visIdx + 1) + "</span>");
          ctrlBtns.push('<button type="button" class="insp-ctrl-btn" data-act="prev" data-rid="' + esc(rec.id) + '" data-pid="' + esc(photo.id) + '"' + (visIdx <= 0 ? " disabled" : "") + ' title="往前移一格">◀</button>');
          ctrlBtns.push('<button type="button" class="insp-ctrl-btn" data-act="next" data-rid="' + esc(rec.id) + '" data-pid="' + esc(photo.id) + '"' + (visIdx >= visTotal - 1 ? " disabled" : "") + ' title="往後移一格">▶</button>');
        }
        ctrlBtns.push('<button type="button" class="insp-ctrl-btn is-rot' + (rot ? " is-active" : "") + '" data-act="rotate" data-rid="' + esc(rec.id) + '" data-pid="' + esc(photo.id) + '" title="旋轉 90°">' + (rot ? "↻ " + rot + "°" : "↻") + "</button>");
        ctrlBtns.push('<button type="button" class="insp-ctrl-btn is-note' + (noteText ? " is-active" : "") + '" data-act="note" data-rid="' + esc(rec.id) + '" data-pid="' + esc(photo.id) + '" title="編輯補註">' + (noteText ? "✎ 已註" : "✎ 備註") + "</button>");
        if (!compact) {
          ctrlBtns.push('<button type="button" class="insp-ctrl-btn is-solo' + (photo.soloPage ? " is-active" : "") + '" data-act="solo" data-rid="' + esc(rec.id) + '" data-pid="' + esc(photo.id) + '" title="獨佔滿版一頁">' + (photo.soloPage ? "✓ 獨佔" : "🖼️ 獨佔") + "</button>");
        }
        ctrlBtns.push('<button type="button" class="insp-ctrl-btn is-hide" data-act="hide" data-rid="' + esc(rec.id) + '" data-pid="' + esc(photo.id) + '" title="暫時略過不印">✕</button>');

        return (
          '<div class="insp-photo-box">' +
            '<div class="insp-photo-ctrl no-print">' + ctrlBtns.join("") + "</div>" +
            '<div class="insp-photo-img-wrap">' +
              '<img class="insp-photo-img" src="' + esc(photo.src) + '" data-rid="' + esc(rec.id) + '" data-pid="' + esc(photo.id) + '" data-rotation="' + rot + '" alt="' + esc(rec.name || "巡檢照片") + '" title="點擊放大檢視" />' +
              (photo.timeStr ? '<div class="insp-photo-time">' + esc(photo.timeStr) + "</div>" : "") +
            "</div>" +
            (noteText ? '<div class="insp-photo-note">' + esc(noteText) + "</div>" : "") +
          "</div>"
        );
      }

      function calcTextLen(str) {
        let len = 0;
        const s = String(str || "");
        for (let i = 0; i < s.length; i++) len += s.charCodeAt(i) > 255 ? 1 : 0.55;
        return len;
      }

      function paginateCoverRows(rows, isLandscape) {
        if (!rows.length) return [];
        const budgetFirst = isLandscape ? 12.5 : 23.5;
        const budgetNext = isLandscape ? 18.5 : 30.5;
        const pages = [];
        let cur = [];
        let used = 0;
        let isFirst = true;
        rows.forEach((row) => {
          const rec = row.rec;
          const defectLines = Math.max(1, Math.ceil(calcTextLen(rec.defect) / (isLandscape ? 24 : 15)));
          const nameLines = Math.max(1, Math.ceil(calcTextLen((rec.name || "") + " " + (rec.code || "")) / (isLandscape ? 22 : 14)));
          const cost = 1 + (Math.max(defectLines, nameLines) - 1) * 0.65;
          const limit = isFirst ? budgetFirst : budgetNext;
          if (cur.length > 0 && used + cost > limit) {
            pages.push(cur);
            cur = [];
            used = 0;
            isFirst = false;
          }
          cur.push(row);
          used += cost;
        });
        if (cur.length) pages.push(cur);
        return pages;
      }

      function renderCoverPagesHtml(summaryRows) {
        if (!docState.includeCover || !summaryRows.length) return { html: "", count: 0 };
        const isLandscape = docState.paperOrientation === "landscape";
        const chunks = paginateCoverRows(summaryRows, isLandscape);
        const totalRecs = summaryRows.length;
        const totalPhotos = summaryRows.reduce((s, r) => s + r.photoCount, 0);
        const urgCount = { A: 0, B: 0, C: 0 };
        let corrCount = 0;
        const defectMap = new Map();
        summaryRows.forEach((row) => {
          const r = row.rec;
          urgCount[r.urgency] = (urgCount[r.urgency] || 0) + 1;
          if (r.needCorrection) corrCount++;
          splitDefectTokens(r.defect).forEach((t) => defectMap.set(t, (defectMap.get(t) || 0) + 1));
        });
        const topDefects = Array.from(defectMap.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-Hant")).slice(0, 18);
        const titlePrefix = docState.reportTitle.trim() || "巡檢不良彙整";
        const inspectorHtml = docState.inspectorName.trim() ? '<span>巡視人員：<strong>' + esc(docState.inspectorName.trim()) + "</strong></span>" : "";
        const hidePageNums = docState.pageNumMode === "hide";
        const dateLabel = getHeaderDateLabel();

        const html = chunks.map((slice, idx) => {
          const isLast = idx === chunks.length - 1;
          const kpiHtml = idx === 0 ? (
            '<div class="insp-kpi-box">' +
              '<div class="insp-kpi-row">' +
                '<span class="insp-kpi-chip">總筆數 <strong>' + totalRecs + "</strong></span>" +
                '<span class="insp-kpi-chip">照片數 <strong>' + totalPhotos + "</strong></span>" +
                '<span class="insp-kpi-chip is-a">A:緊急 <strong>' + urgCount.A + "</strong></span>" +
                '<span class="insp-kpi-chip is-b">B:一般 <strong>' + urgCount.B + "</strong></span>" +
                '<span class="insp-kpi-chip is-c">C:較輕 <strong>' + urgCount.C + "</strong></span>" +
                (corrCount > 0 ? '<span class="insp-kpi-chip is-corr">⚠️ 圖資修正 <strong>' + corrCount + "</strong></span>" : "") +
              "</div>" +
              (topDefects.length
                ? '<div class="insp-defect-chips">' + topDefects.map(([k, v]) => '<span class="insp-defect-chip">' + esc(k) + " × " + v + "</span>").join("") + "</div>"
                : "") +
            "</div>"
          ) : "";
          const rowsHtml = slice.map((row) => {
            const r = row.rec;
            const uLabel = URGENCY_LABELS[r.urgency] || r.urgency;
            return (
              '<tr class="insp-cover-row" data-jump-rec="' + esc(r.id) + '">' +
                '<td style="text-align:center;font-weight:700;">' + r.seqNo + "</td>" +
                "<td>" + esc(r.folderPath || "未歸類") + "</td>" +
                "<td><strong>" + esc(r.name || "未命名") + "</strong><br/><span style='color:#475569;font-size:7.6pt;'>" + esc(r.code || "無圖號") + (r.needCorrection ? " ⚠️" + (r.correctCode ? " → " + esc(r.correctCode) : "") : "") + "</span></td>" +
                '<td style="text-align:center;"><span class="urgency-pill urgency-' + esc(r.urgency) + '">' + esc(uLabel) + "</span></td>" +
                "<td>" + esc(r.defect || "未填寫") + "</td>" +
                '<td style="text-align:center;font-weight:700;">' + row.photoCount + "</td>" +
                (hidePageNums ? "" : '<td style="text-align:center;font-weight:700;color:#075d67;">' + esc(row.pageRangeText) + "</td>") +
              "</tr>"
            );
          }).join("");

          return (
            '<div class="insp-a4-page insp-cover-page' + (isLast ? " is-last-cover" : "") + '">' +
              '<div class="insp-cover-head">' +
                "<div>" +
                  '<div class="insp-cover-title">' + esc(titlePrefix) + " — 總表封面</div>" +
                  '<div class="insp-cover-sub"><span>筆數：<strong>' + totalRecs + " 筆</strong></span><span>照片：<strong>" + totalPhotos + " 張</strong></span>" + inspectorHtml + "</div>" +
                "</div>" +
                '<div style="text-align:right;font-size:8.5pt;color:#475569;">' +
                  "<div>日期：<strong>" + esc(dateLabel) + "</strong></div>" +
                  '<div style="margin-top:0.8mm;">總表 第 ' + (idx + 1) + " / " + chunks.length + " 頁</div>" +
                "</div>" +
              "</div>" +
              kpiHtml +
              '<div style="flex:1 1 0;min-height:0;overflow:hidden;">' +
                '<table class="insp-cover-table"><thead><tr>' +
                  '<th style="width:6%;text-align:center;">序號</th>' +
                  '<th style="width:16%;">巡視目錄</th>' +
                  '<th style="width:' + (hidePageNums ? "32%" : "26%") + ';">設備名稱 / 圖號</th>' +
                  '<th style="width:10%;text-align:center;">緩急</th>' +
                  '<th style="width:' + (hidePageNums ? "28%" : "24%") + ';">不良項目</th>' +
                  '<th style="width:7%;text-align:center;">照片</th>' +
                  (hidePageNums ? "" : '<th style="width:11%;text-align:center;">頁碼</th>') +
                "</tr></thead><tbody>" + rowsHtml + "</tbody></table>" +
              "</div>" +
            "</div>"
          );
        }).join("");

        return { html, count: chunks.length };
      }

      function applySmartTransforms() {
        const enabled = docState.autoRotate;
        wrapEl.querySelectorAll(".insp-photo-img-wrap").forEach((wrap) => {
          const img = wrap.querySelector("img.insp-photo-img");
          if (!img) return;
          const updateOne = () => {
            const nw = img.naturalWidth || 0;
            const nh = img.naturalHeight || 0;
            if (!nw || !nh) return;
            const manualRot = (((Number(img.dataset.rotation) || 0) % 360) + 360) % 360;
            const manualSwap = (manualRot % 180) !== 0;
            const effW = manualSwap ? nh : nw;
            const effH = manualSwap ? nw : nh;
            const bw = Math.max(40, wrap.clientWidth - 6);
            const bh = Math.max(40, wrap.clientHeight - 6);
            const needsAuto = enabled && effW !== effH && ((bw > bh) !== (effW > effH));
            const totalDeg = (manualRot + (needsAuto ? 90 : 0)) % 360;
            if (totalDeg === 90 || totalDeg === 270) {
              const s = Math.min(bw / nh, bh / nw);
              img.style.width = (nw * s).toFixed(1) + "px";
              img.style.height = (nh * s).toFixed(1) + "px";
              img.style.maxWidth = "none";
              img.style.maxHeight = "none";
              img.style.flex = "0 0 auto";
              img.style.transform = "rotate(" + totalDeg + "deg)";
              img.style.transformOrigin = "center center";
            } else if (totalDeg === 180) {
              img.style.width = "";
              img.style.height = "";
              img.style.maxWidth = "";
              img.style.maxHeight = "";
              img.style.flex = "";
              img.style.transform = "rotate(180deg)";
              img.style.transformOrigin = "center center";
            } else {
              img.style.width = "";
              img.style.height = "";
              img.style.maxWidth = "";
              img.style.maxHeight = "";
              img.style.flex = "";
              img.style.transform = "";
              img.style.transformOrigin = "";
            }
          };
          if (img.complete && img.naturalWidth > 0) updateOne();
          else img.addEventListener("load", updateOne, { once: true });
        });
      }

      function renderReport() {
        applyPaperOrientation(docState.paperOrientation);
        populateDefectFilter();
        syncToolbarControls();

        let hiddenRecCount = 0;
        let hiddenPhotoCount = 0;
        docState.records.forEach((r) => {
          if (r.hidden) hiddenRecCount++;
          hiddenPhotoCount += (r.photos || []).filter((p) => p.hidden).length;
        });
        const totalHidden = hiddenRecCount + hiddenPhotoCount;
        if (restoreBtn) {
          restoreBtn.hidden = totalHidden === 0;
          const parts = [];
          if (hiddenRecCount > 0) parts.push(hiddenRecCount + "筆");
          if (hiddenPhotoCount > 0) parts.push(hiddenPhotoCount + "張");
          restoreBtn.textContent = "👁️ 還原略過 (" + parts.join("/") + ")";
        }

        const ordered = sortRecords(docState.records, docState.sortBy);
        const activeRecords = ordered.filter((r) => r.selected && !r.hidden && recordMatchesFilter(r));

        const basePageNo = docState.startPageOffset;
        const summaryRows = [];
        const summaryByRecId = new Map();
        const contentPages = [];
        visiblePhotoNavList = [];

        if (docState.groupMode === "record") {
          let cursor = 0;
          activeRecords.forEach((rec) => {
            const visPhotos = (rec.photos || []).filter((p) => !p.hidden && p.src);
            const chunks = paginateRecordPhotos(visPhotos, docState.layoutMode);
            if (!chunks.length) {
              if (!docState.includeNoPhoto) return;
              chunks.push([]);
            }
            visPhotos.forEach((p) => visiblePhotoNavList.push({ rid: rec.id, pid: p.id }));
            const startPage = basePageNo + cursor;
            const endPage = startPage + chunks.length - 1;
            const pageRangeText = startPage === endPage ? ("第 " + startPage + " 頁") : ("第 " + startPage + "~" + endPage + " 頁");
            const info = { rec, photoCount: visPhotos.length, startPage, endPage, pageRangeText };
            summaryRows.push(info);
            summaryByRecId.set(rec.id, info);
            const idxMap = new Map(visPhotos.map((p, i) => [p.id, i]));
            chunks.forEach((chunk, subIdx) => {
              contentPages.push({
                kind: "record",
                rec,
                chunk,
                subIdx,
                totalSub: chunks.length,
                totalPhotos: visPhotos.length,
                idxMap,
              });
            });
            cursor += chunks.length;
          });
        } else {
          // per_photo mode: flatten photos into individual mini-cards packed per page
          const cardUnits = [];
          const recPageBounds = new Map();
          activeRecords.forEach((rec) => {
            const visPhotos = (rec.photos || []).filter((p) => !p.hidden && p.src);
            if (!visPhotos.length) {
              if (docState.includeNoPhoto) cardUnits.push({ rec, photo: null, idx: 0, total: 0 });
              return;
            }
            visPhotos.forEach((p, idx) => {
              visiblePhotoNavList.push({ rid: rec.id, pid: p.id });
              cardUnits.push({ rec, photo: p, idx, total: visPhotos.length });
            });
          });
          const perPage = docState.layoutMode === "single" ? 1 : (docState.layoutMode === "grid4" ? 4 : 2);
          for (let i = 0; i < cardUnits.length; i += perPage) {
            const slice = cardUnits.slice(i, i + perPage);
            const pageNo = basePageNo + contentPages.length;
            slice.forEach((u) => {
              const prev = recPageBounds.get(u.rec.id);
              if (!prev) recPageBounds.set(u.rec.id, { rec: u.rec, photoCount: u.photo ? 1 : 0, startPage: pageNo, endPage: pageNo });
              else {
                if (u.photo) prev.photoCount++;
                prev.endPage = pageNo;
              }
            });
            contentPages.push({ kind: "cards", units: slice });
          }
          activeRecords.forEach((rec) => {
            const b = recPageBounds.get(rec.id);
            if (!b) return;
            b.pageRangeText = b.startPage === b.endPage ? ("第 " + b.startPage + " 頁") : ("第 " + b.startPage + "~" + b.endPage + " 頁");
            summaryRows.push(b);
            summaryByRecId.set(rec.id, b);
          });
        }

        renderTocSidebar(summaryByRecId);

        const coverResult = renderCoverPagesHtml(summaryRows);
        if (printCoverOnlyBtn) printCoverOnlyBtn.hidden = !(docState.includeCover && coverResult.count > 0);

        if (!contentPages.length && !coverResult.count) {
          wrapEl.innerHTML = '<div class="insp-empty-state">目前勾選、篩選或略過設定下沒有可列印的頁面。<br/><span style="font-size:12.5px;font-weight:600;color:#64748b;">請檢查左側勾選狀態、上方篩選條件，或勾選「📝 含無照片」。</span></div>';
          return;
        }

        const lastPageNo = basePageNo + contentPages.length - 1;
        const customTitle = docState.reportTitle.trim();
        const inspector = docState.inspectorName.trim();
        const dateLabel = getHeaderDateLabel();

        const pageNumHtml = (pageNo) => {
          if (docState.pageNumMode === "hide") return "";
          const txt = docState.pageNumMode === "simple"
            ? ("第 " + pageNo + " 頁")
            : ("第 " + pageNo + " 頁 / 共 " + lastPageNo + " 頁");
          return '<div class="insp-page-num">' + esc(txt) + "</div>";
        };

        const bodyHtml = contentPages.map((page, pIdx) => {
          const pageNo = basePageNo + pIdx;
          if (page.kind === "record") {
            const r = page.rec;
            const uLabel = URGENCY_LABELS[r.urgency] || r.urgency;
            const subBadge = page.totalSub > 1
              ? '<span class="insp-sub-badge">（第 ' + (page.subIdx + 1) + "/" + page.totalSub + " 頁，共 " + page.totalPhotos + " 張）</span>"
              : "";
            const corrHtml = r.needCorrection
              ? '<div class="insp-corr-bar"><span>⚠️ 現場圖號座標不符</span>' + (r.correctCode ? "<span>正確圖號：" + esc(r.correctCode) + "</span>" : "") + "</div>"
              : "";
            let gridHtml = "";
            if (!page.chunk.length) {
              gridHtml = '<div class="insp-photos-grid is-single"><div class="insp-no-photo-box"><div>無照片紀錄</div><div style="font-size:9.5pt;font-weight:600;">僅含文字巡檢改善資訊</div></div></div>';
            } else {
              const gridCls = page.chunk.length === 1
                ? "insp-photos-grid is-single"
                : (page.chunk.length > 2 ? "insp-photos-grid is-grid4" : "insp-photos-grid");
              gridHtml = '<div class="' + gridCls + '">' + page.chunk.map((p) => renderPhotoBoxHtml(r, p, page.idxMap.get(p.id) ?? 0, page.totalPhotos, false)).join("") + "</div>";
            }
            const coordText = (r.lat !== null && r.lng !== null) ? ("座標：" + r.lat.toFixed(5) + ", " + r.lng.toFixed(5)) : "";
            return (
              '<article class="insp-a4-page' + (highlightedRecId === r.id ? " is-highlighted" : "") + '" data-rec-id="' + esc(r.id) + '">' +
                '<header class="insp-page-head">' +
                  '<div style="min-width:0;flex:1;">' +
                    (customTitle ? '<div class="insp-custom-title">' + esc(customTitle) + "</div>" : "") +
                    '<div class="insp-head-title-row">' +
                      '<span class="insp-page-title">' + esc(r.name || r.code || "巡檢紀錄") + "</span>" +
                      '<span class="urgency-pill is-lg urgency-' + esc(r.urgency) + '">' + esc(uLabel) + "</span>" +
                      subBadge +
                    "</div>" +
                    '<div class="insp-meta-row">' +
                      "<span>圖號：" + esc(r.code || "未填寫") + "</span>" +
                      (r.folderPath ? "<span>📁 " + esc(r.folderPath) + "</span>" : "") +
                      (inspector ? "<span>👤 " + esc(inspector) + "</span>" : "") +
                    "</div>" +
                  "</div>" +
                  '<div class="insp-head-right">' +
                    "<div>" + esc(dateLabel) + "</div>" +
                    pageNumHtml(pageNo) +
                    '<button type="button" class="insp-skip-rec-btn no-print" data-act="hideRec" data-rid="' + esc(r.id) + '">✕ 略過此筆</button>' +
                  "</div>" +
                "</header>" +
                corrHtml +
                gridHtml +
                '<footer class="insp-page-footer">' +
                  '<div class="insp-footer-text">' +
                    '<div class="insp-footer-defect">改善事項：' + esc(r.defect || "未填寫") + "</div>" +
                    (coordText ? '<div class="insp-footer-sub">' + esc(coordText) + "</div>" : "") +
                  "</div>" +
                  renderStampBoxesHtml() +
                "</footer>" +
              "</article>"
            );
          }

          // per_photo cards mode
          const gridCls = docState.layoutMode === "single"
            ? "insp-cards-grid is-single"
            : (docState.layoutMode === "grid4" ? "insp-cards-grid is-grid4" : "insp-cards-grid is-pair");
          const cardsHtml = page.units.map((u) => {
            const r = u.rec;
            const uLabel = URGENCY_LABELS[r.urgency] || r.urgency;
            const corrHtml = r.needCorrection
              ? '<div class="insp-corr-bar"><span>⚠️ 圖號不符</span>' + (r.correctCode ? "<span>正確：" + esc(r.correctCode) + "</span>" : "") + "</div>"
              : "";
            const body = u.photo
              ? renderPhotoBoxHtml(r, u.photo, u.idx, u.total, true)
              : '<div class="insp-no-photo-box" style="border:none;">無照片紀錄</div>';
            return (
              '<section class="insp-mini-card' + (highlightedRecId === r.id ? " is-highlighted" : "") + '" data-rec-id="' + esc(r.id) + '">' +
                '<header class="insp-page-head">' +
                  '<div style="min-width:0;flex:1;">' +
                    '<div class="insp-head-title-row">' +
                      '<span class="insp-page-title">' + esc(r.name || r.code || "巡檢紀錄") + "</span>" +
                      '<span class="urgency-pill urgency-' + esc(r.urgency) + '">' + esc(uLabel) + "</span>" +
                    "</div>" +
                    '<div class="insp-meta-row">' +
                      "<span>圖號：" + esc(r.code || "未填寫") + "</span>" +
                      (r.folderPath ? "<span>📁 " + esc(r.folderPath) + "</span>" : "") +
                    "</div>" +
                  "</div>" +
                  '<div class="insp-head-right">' +
                    (u.photo ? ("<span>" + (u.idx + 1) + "/" + u.total + "</span>") : "<span>無照</span>") +
                    (page.units.length === 1 ? pageNumHtml(pageNo) : "") +
                  "</div>" +
                "</header>" +
                corrHtml +
                body +
                '<footer class="insp-page-footer">' +
                  '<div class="insp-footer-text"><div class="insp-footer-defect">改善事項：' + esc(r.defect || "未填寫") + "</div></div>" +
                  renderStampBoxesHtml() +
                "</footer>" +
              "</section>"
            );
          }).join("");

          const pageFootMeta = page.units.length > 1
            ? '<div style="flex:0 0 auto;display:flex;justify-content:space-between;font-size:7.6pt;color:#64748b;margin-top:1.5mm;"><span>' + esc(customTitle || "巡檢卡") + (inspector ? " · " + esc(inspector) : "") + " · " + esc(dateLabel) + "</span><span>" + (docState.pageNumMode === "hide" ? "" : (docState.pageNumMode === "simple" ? "第 " + pageNo + " 頁" : "第 " + pageNo + " 頁 / 共 " + lastPageNo + " 頁")) + "</span></div>"
            : "";

          return '<article class="insp-a4-page">' + '<div class="' + gridCls + '">' + cardsHtml + "</div>" + pageFootMeta + "</article>";
        }).join("");

        wrapEl.innerHTML = coverResult.html + bodyHtml;
        applySmartTransforms();
      }

      function findPhotoTarget(rid, pid) {
        const rec = docState.records.find((r) => r.id === rid);
        if (!rec) return null;
        const photo = (rec.photos || []).find((p) => p.id === pid);
        if (!photo) return null;
        return { rec, photo };
      }

      function applyLbTransform() {
        if (!lbImgEl) return;
        const rot = (((Number(lbImgEl.dataset.rotation) || 0) % 360) + 360) % 360;
        if (lbZoom <= 1.01) { lbZoom = 1; lbPanX = 0; lbPanY = 0; }
        const parts = [];
        if (lbPanX || lbPanY) parts.push("translate(" + lbPanX.toFixed(1) + "px, " + lbPanY.toFixed(1) + "px)");
        if (lbZoom !== 1) parts.push("scale(" + lbZoom.toFixed(3) + ")");
        if (rot) parts.push("rotate(" + rot + "deg)");
        lbImgEl.style.maxWidth = (rot % 180 !== 0) ? "66vh" : "86vw";
        lbImgEl.style.maxHeight = (rot % 180 !== 0) ? "78vw" : "76vh";
        lbImgEl.style.transform = parts.join(" ");
        lbImgEl.style.cursor = lbDragging ? "grabbing" : (lbZoom > 1.01 ? "grab" : "zoom-in");
        if (lbResetBtn) lbResetBtn.textContent = Math.round(lbZoom * 100) + "%";
      }

      function setLbZoom(next, cx, cy) {
        const clamped = Math.max(1, Math.min(6, next));
        const prev = lbZoom;
        if (Math.abs(clamped - prev) < 0.001) return;
        if (clamped <= 1.01) { lbZoom = 1; lbPanX = 0; lbPanY = 0; }
        else {
          if (isFinite(cx) && isFinite(cy) && lbImgEl) {
            const rect = lbImgEl.getBoundingClientRect();
            const k = clamped / prev;
            lbPanX += (1 - k) * (cx - (rect.left + rect.width / 2));
            lbPanY += (1 - k) * (cy - (rect.top + rect.height / 2));
          }
          lbZoom = clamped;
        }
        applyLbTransform();
      }

      function openLightbox(rid, pid, preserveZoom) {
        const found = findPhotoTarget(rid, pid);
        if (!found || !lightboxEl || !lbImgEl) return;
        activeLbTarget = { rid, pid };
        if (!preserveZoom) { lbZoom = 1; lbPanX = 0; lbPanY = 0; }
        const { rec, photo } = found;
        const rot = (((Number(photo.rotation) || 0) % 360) + 360) % 360;
        lbImgEl.src = photo.src;
        lbImgEl.dataset.rotation = String(rot);
        if (lbMetaEl) {
          const navIdx = visiblePhotoNavList.findIndex((x) => x.pid === pid);
          const posStr = navIdx >= 0 ? ("[" + (navIdx + 1) + "/" + visiblePhotoNavList.length + "] ") : "";
          lbMetaEl.textContent = posStr + (rec.name || rec.code || "巡檢紀錄") + " ｜ " + (URGENCY_LABELS[rec.urgency] || rec.urgency) + (photo.timeStr ? " ｜ " + photo.timeStr : "");
        }
        if (lbNoteEl) {
          const note = photo.note.trim();
          lbNoteEl.hidden = !note;
          lbNoteEl.textContent = note ? ("備註：" + note) : "";
        }
        const navIdx = visiblePhotoNavList.findIndex((x) => x.pid === pid);
        if (lbPrevBtn) lbPrevBtn.disabled = navIdx <= 0;
        if (lbNextBtn) lbNextBtn.disabled = navIdx < 0 || navIdx >= visiblePhotoNavList.length - 1;
        lightboxEl.hidden = false;
        applyLbTransform();
      }

      function navigateLightbox(delta) {
        if (!activeLbTarget || !visiblePhotoNavList.length) return;
        const idx = visiblePhotoNavList.findIndex((x) => x.pid === activeLbTarget.pid);
        if (idx < 0) return;
        const nextIdx = idx + delta;
        if (nextIdx < 0 || nextIdx >= visiblePhotoNavList.length) return;
        const target = visiblePhotoNavList[nextIdx];
        openLightbox(target.rid, target.pid, false);
      }

      function closeLightbox() {
        if (!lightboxEl) return;
        lightboxEl.hidden = true;
        activeLbTarget = null;
        lbDragging = false;
      }

      function openNoteModal(rid, pid) {
        const found = findPhotoTarget(rid, pid);
        if (!found || !noteModalEl || !noteInputEl) return;
        activeNoteTarget = { rid, pid };
        noteInputEl.value = found.photo.note || "";
        noteModalEl.hidden = false;
        setTimeout(() => noteInputEl.focus(), 20);
      }

      function closeNoteModal() {
        if (!noteModalEl) return;
        noteModalEl.hidden = true;
        activeNoteTarget = null;
      }

      function scrollToRecord(recId) {
        const target = wrapEl.querySelector('[data-rec-id="' + CSS.escape(recId) + '"]');
        if (target) {
          highlightedRecId = recId;
          wrapEl.querySelectorAll(".is-highlighted").forEach((n) => n.classList.remove("is-highlighted"));
          tocListEl.querySelectorAll(".is-highlighted").forEach((n) => n.classList.remove("is-highlighted"));
          target.classList.add("is-highlighted");
          const tocItem = tocListEl.querySelector('[data-toc-rec="' + CSS.escape(recId) + '"]');
          if (tocItem) tocItem.classList.add("is-highlighted");
          target.scrollIntoView({ behavior: "smooth", block: "start" });
          return true;
        }
        return false;
      }

      function saveEditedHtml() {
        const clone = document.documentElement.cloneNode(true);
        const cloneDataEl = clone.querySelector("#inspectionInitialData");
        if (cloneDataEl) {
          cloneDataEl.textContent = JSON.stringify(docState)
            .replace(/</g, "\\\\u003c")
            .replace(/>/g, "\\\\u003e")
            .replace(/&/g, "\\\\u0026")
            .replace(/\\u2028/g, "\\\\u2028")
            .replace(/\\u2029/g, "\\\\u2029");
        }
        ["#inspLightbox", "#inspNoteModal", "#inspToast"].forEach((sel) => {
          const node = clone.querySelector(sel);
          if (node) node.setAttribute("hidden", "");
        });
        const cloneBody = clone.querySelector("body");
        if (cloneBody) cloneBody.classList.remove("print-cover-only");
        const htmlStr = "<!doctype html>\\n" + clone.outerHTML;
        const blob = new Blob([htmlStr], { type: "text/html;charset=utf-8" });
        const now = new Date();
        const pad = (n) => String(n).padStart(2, "0");
        const stamp = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + "_" + pad(now.getHours()) + pad(now.getMinutes());
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "巡檢報告_已排版_" + stamp + ".html";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        showToast("已匯出排版 HTML，請存於與 photos 資料夾同層即可延續編輯。");
      }

      function applyDeepLink() {
        const params = new URLSearchParams(location.search);
        let targetPhotoId = params.get("photo") || params.get("return") || "";
        if (!targetPhotoId && location.hash) {
          try { targetPhotoId = decodeURIComponent(location.hash.slice(1)); } catch {}
        }
        if (!targetPhotoId) return;
        const owner = docState.records.find((r) => (r.photos || []).some((p) => p.id === targetPhotoId));
        if (!owner) return;
        setTimeout(() => {
          scrollToRecord(owner.id);
          const tocItem = tocListEl.querySelector('[data-toc-rec="' + CSS.escape(owner.id) + '"]');
          tocItem?.scrollIntoView({ block: "center" });
        }, 60);
      }

      // Event bindings
      tocToggleBtn?.addEventListener("click", () => {
        const collapsed = workspaceEl.classList.toggle("is-toc-collapsed");
        tocToggleBtn.classList.toggle("is-active", !collapsed);
        setTimeout(applySmartTransforms, 50);
      });

      selectAllBtn?.addEventListener("click", () => {
        const allSelected = docState.records.length > 0 && docState.records.every((r) => r.selected);
        docState.records.forEach((r) => { r.selected = !allSelected; });
        renderReport();
      });

      tocListEl?.addEventListener("click", (e) => {
        const recCb = e.target.closest?.('input[data-rec-select]');
        if (recCb) {
          const rec = docState.records.find((r) => r.id === recCb.dataset.recSelect);
          if (rec) {
            rec.selected = recCb.checked;
            renderReport();
          }
          return;
        }
        const folderCb = e.target.closest?.('input[data-folder-select]');
        if (folderCb) {
          const fid = folderCb.dataset.folderSelect;
          const { collectSubtreeIds, recsByFolder } = buildFolderTreeMaps();
          const ids = fid === "__uncat__"
            ? (recsByFolder.get(null) || []).map((r) => r.id)
            : collectSubtreeIds(fid);
          const idSet = new Set(ids);
          docState.records.forEach((r) => { if (idSet.has(r.id)) r.selected = folderCb.checked; });
          renderReport();
          return;
        }
        const folderHead = e.target.closest?.("[data-folder-toggle]");
        if (folderHead) {
          const fid = folderHead.dataset.folderToggle;
          if (collapsedFolderIds.has(fid)) collapsedFolderIds.delete(fid);
          else collapsedFolderIds.add(fid);
          renderReport();
          return;
        }
        const item = e.target.closest?.("[data-toc-rec]");
        if (item) {
          const rid = item.dataset.tocRec;
          const rec = docState.records.find((r) => r.id === rid);
          if (!rec) return;
          if (rec.hidden) {
            rec.hidden = false;
            renderReport();
            showToast("已還原此筆巡檢紀錄。");
            return;
          }
          if (!rec.selected) {
            rec.selected = true;
            renderReport();
          }
          scrollToRecord(rid);
        }
      });

      wrapEl?.addEventListener("click", (e) => {
        const coverRow = e.target.closest?.("[data-jump-rec]");
        if (coverRow) {
          scrollToRecord(coverRow.dataset.jumpRec);
          return;
        }
        const img = e.target.closest?.("img.insp-photo-img");
        if (img && !e.target.closest?.(".insp-photo-ctrl")) {
          openLightbox(img.dataset.rid, img.dataset.pid, false);
          return;
        }
        const btn = e.target.closest?.("[data-act]");
        if (!btn) return;
        const act = btn.dataset.act;
        const rid = btn.dataset.rid;
        const pid = btn.dataset.pid;
        const rec = docState.records.find((r) => r.id === rid);
        if (!rec) return;
        if (act === "hideRec") {
          rec.hidden = true;
          renderReport();
        } else if (act === "rotate") {
          const p = rec.photos.find((x) => x.id === pid);
          if (p) p.rotation = ((Number(p.rotation) || 0) + 90) % 360;
          renderReport();
        } else if (act === "note") {
          openNoteModal(rid, pid);
        } else if (act === "solo") {
          const p = rec.photos.find((x) => x.id === pid);
          if (p) p.soloPage = !p.soloPage;
          renderReport();
        } else if (act === "hide") {
          const p = rec.photos.find((x) => x.id === pid);
          if (p) p.hidden = true;
          renderReport();
        } else if (act === "prev" || act === "next") {
          const visIdx = [];
          rec.photos.forEach((p, i) => { if (!p.hidden && p.src) visIdx.push(i); });
          const rawPos = rec.photos.findIndex((p) => p.id === pid);
          const pos = visIdx.indexOf(rawPos);
          const nextPos = act === "prev" ? pos - 1 : pos + 1;
          if (pos < 0 || nextPos < 0 || nextPos >= visIdx.length) return;
          const swapIdx = visIdx[nextPos];
          const tmp = rec.photos[rawPos];
          rec.photos[rawPos] = rec.photos[swapIdx];
          rec.photos[swapIdx] = tmp;
          renderReport();
        }
      });

      searchInput?.addEventListener("input", () => { docState.filterKeyword = searchInput.value || ""; renderReport(); });
      urgencyFilterSel?.addEventListener("change", () => { docState.filterUrgency = urgencyFilterSel.value || "all"; renderReport(); });
      defectFilterSel?.addEventListener("change", () => { docState.filterDefect = defectFilterSel.value || "all"; renderReport(); });
      sortSel?.addEventListener("change", () => { docState.sortBy = sortSel.value || "orig"; renderReport(); });
      groupModeSel?.addEventListener("change", () => { docState.groupMode = groupModeSel.value === "per_photo" ? "per_photo" : "record"; renderReport(); });
      layoutSel?.addEventListener("change", () => { docState.layoutMode = layoutSel.value || "pair"; renderReport(); });
      orientSel?.addEventListener("change", () => { docState.paperOrientation = orientSel.value === "landscape" ? "landscape" : "portrait"; renderReport(); });
      startPageInput?.addEventListener("input", () => {
        const val = parseInt(startPageInput.value, 10);
        docState.startPageOffset = (isFinite(val) && val >= 1) ? val : 1;
        renderReport();
      });
      pageNumModeSel?.addEventListener("change", () => { docState.pageNumMode = pageNumModeSel.value || "full"; renderReport(); });
      titleInput?.addEventListener("input", () => { docState.reportTitle = titleInput.value || ""; renderReport(); });
      inspectorInput?.addEventListener("input", () => { docState.inspectorName = inspectorInput.value || ""; renderReport(); });
      coverChk?.addEventListener("change", () => { docState.includeCover = coverChk.checked; renderReport(); });
      stampChk?.addEventListener("change", () => { docState.showStampBoxes = stampChk.checked; renderReport(); });
      noPhotoChk?.addEventListener("change", () => { docState.includeNoPhoto = noPhotoChk.checked; renderReport(); });
      autoRotateChk?.addEventListener("change", () => { docState.autoRotate = autoRotateChk.checked; renderReport(); });
      restoreBtn?.addEventListener("click", () => {
        docState.records.forEach((r) => {
          r.hidden = false;
          (r.photos || []).forEach((p) => { p.hidden = false; });
        });
        renderReport();
        showToast("已還原所有略過的紀錄與照片。");
      });
      resetBtn?.addEventListener("click", () => {
        docState = normalizeState(DEFAULT_STATE);
        collapsedFolderIds.clear();
        highlightedRecId = "";
        renderReport();
        showToast("已回復為匯出時的預設狀態。");
      });
      saveHtmlBtn?.addEventListener("click", saveEditedHtml);
      printCoverOnlyBtn?.addEventListener("click", () => {
        if (!docState.includeCover) return;
        document.body.classList.add("print-cover-only");
        const cleanup = () => document.body.classList.remove("print-cover-only");
        window.addEventListener("afterprint", cleanup, { once: true });
        try { window.print(); } finally { setTimeout(cleanup, 1200); }
      });
      printBtn?.addEventListener("click", () => {
        applySmartTransforms();
        window.print();
      });

      // Lightbox bindings
      lbPrevBtn?.addEventListener("click", () => navigateLightbox(-1));
      lbNextBtn?.addEventListener("click", () => navigateLightbox(1));
      lbOutBtn?.addEventListener("click", () => setLbZoom(lbZoom - 0.35));
      lbResetBtn?.addEventListener("click", () => setLbZoom(1));
      lbInBtn?.addEventListener("click", () => setLbZoom(lbZoom + 0.35));
      lbRotateBtn?.addEventListener("click", () => {
        if (!activeLbTarget) return;
        const found = findPhotoTarget(activeLbTarget.rid, activeLbTarget.pid);
        if (!found) return;
        found.photo.rotation = ((Number(found.photo.rotation) || 0) + 90) % 360;
        renderReport();
        openLightbox(activeLbTarget.rid, activeLbTarget.pid, true);
      });
      lbNoteBtn?.addEventListener("click", () => {
        if (!activeLbTarget) return;
        openNoteModal(activeLbTarget.rid, activeLbTarget.pid);
      });
      lbCloseBtn?.addEventListener("click", closeLightbox);
      lightboxEl?.addEventListener("click", (e) => {
        if (e.target === lightboxEl || e.target === lbStageEl) closeLightbox();
      });
      lbStageEl?.addEventListener("wheel", (e) => {
        if (lightboxEl.hidden) return;
        e.preventDefault();
        setLbZoom(lbZoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX, e.clientY);
      }, { passive: false });
      lbImgEl?.addEventListener("pointerdown", (e) => {
        if (lbZoom <= 1.01) return;
        lbDragging = true;
        lbDragStartX = e.clientX;
        lbDragStartY = e.clientY;
        lbBasePanX = lbPanX;
        lbBasePanY = lbPanY;
        lbImgEl.setPointerCapture?.(e.pointerId);
        applyLbTransform();
      });
      lbImgEl?.addEventListener("pointermove", (e) => {
        if (!lbDragging) return;
        lbPanX = lbBasePanX + (e.clientX - lbDragStartX);
        lbPanY = lbBasePanY + (e.clientY - lbDragStartY);
        applyLbTransform();
      });
      const endLbDrag = () => { if (!lbDragging) return; lbDragging = false; applyLbTransform(); };
      lbImgEl?.addEventListener("pointerup", endLbDrag);
      lbImgEl?.addEventListener("pointercancel", endLbDrag);

      // Note modal bindings
      noteCancelBtn?.addEventListener("click", closeNoteModal);
      noteClearBtn?.addEventListener("click", () => { if (noteInputEl) noteInputEl.value = ""; });
      noteSaveBtn?.addEventListener("click", () => {
        if (!activeNoteTarget) return;
        const found = findPhotoTarget(activeNoteTarget.rid, activeNoteTarget.pid);
        if (found) {
          found.photo.note = String(noteInputEl?.value || "").trim();
          renderReport();
          if (activeLbTarget && activeLbTarget.pid === activeNoteTarget.pid) {
            openLightbox(activeLbTarget.rid, activeLbTarget.pid, true);
          }
        }
        closeNoteModal();
      });
      noteModalEl?.addEventListener("click", (e) => {
        if (e.target === noteModalEl) closeNoteModal();
      });

      document.addEventListener("keydown", (e) => {
        if (!noteModalEl.hidden) {
          if (e.key === "Escape") closeNoteModal();
          return;
        }
        if (lightboxEl.hidden) return;
        if (e.key === "Escape") closeLightbox();
        else if (e.key === "ArrowLeft") navigateLightbox(-1);
        else if (e.key === "ArrowRight") navigateLightbox(1);
        else if (e.key === "+" || e.key === "=") setLbZoom(lbZoom + 0.35);
        else if (e.key === "-") setLbZoom(lbZoom - 0.35);
        else if (e.key === "0") setLbZoom(1);
      });

      window.addEventListener("resize", applySmartTransforms);
      window.addEventListener("beforeprint", applySmartTransforms);

      renderReport();
      applyDeepLink();
    })();
  <\/script>
</body>
</html>`;
}
