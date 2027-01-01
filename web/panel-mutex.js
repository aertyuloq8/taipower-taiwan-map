/**
 * 台南區土木設備分布地圖 - 全畫面面板互斥與收合管理器 (Panel Mutex Manager)
 * 確保「巡檢、設備、地籍、門牌、批次、圖層、裝置同步、圖面標記快控」嚴格互斥，絕不重疊！
 */
(() => {
  "use strict";

  function closeDefectEditFallback() {
    const defectPanel = document.getElementById("defectEditPanel");
    const defectToggle = document.getElementById("defectEditToggle");
    const defectBackdrop = document.getElementById("defectEditBackdrop");
    if (defectPanel && !defectPanel.hasAttribute("hidden")) {
      defectPanel.setAttribute("hidden", "");
      defectPanel.style.display = "none";
    }
    if (defectBackdrop) defectBackdrop.setAttribute("hidden", "");
    if (defectToggle) defectToggle.textContent = "✎ 編輯選項";
  }

  function closeInspectionDomFallback() {
    const panel = document.getElementById("panel");
    const app = document.querySelector(".app");
    if (panel && !panel.classList.contains("is-collapsed")) {
      panel.classList.add("is-collapsed");
      app?.classList.add("is-panel-collapsed");
      document.body.classList.remove("is-panel-open");
      const toggle = document.getElementById("panelToggle");
      if (toggle) {
        toggle.setAttribute("aria-expanded", "false");
        toggle.classList.remove("is-active");
        toggle.title = "展開面板";
      }
    }
    closeDefectEditFallback();
  }

  function closeInspection(skipEditGuard = false) {
    if (typeof window.__collapseInspectionPanel === "function") {
      return window.__collapseInspectionPanel({ skipEditGuard });
    }
    closeInspectionDomFallback();
    return true;
  }

  function closeCadastreMatches() {
    const matches = document.getElementById("v2CadastreSectionMatches");
    if (matches) matches.hidden = true;
  }

  function closeBatchFilterDrawer() {
    const drawer = document.getElementById("batchFilterDrawer");
    if (drawer && !drawer.classList.contains("is-hidden")) {
      drawer.classList.add("is-hidden");
      drawer.style.display = "none";
      drawer.setAttribute("aria-hidden", "true");
    }
  }

  function closeSyncSafe() {
    try {
      window.__closeSyncPanel?.();
    } catch {}
    const syp = document.getElementById("v2SyncPanel");
    const syt = document.getElementById("v2SyncToggle");
    syp?.classList.remove("is-open");
    syp?.setAttribute("aria-hidden", "true");
    syt?.classList.remove("is-active");
    syt?.setAttribute("aria-expanded", "false");
  }

  function closeMapPopup() {
    try {
      const m = window.__v2LeafletMap || window.map;
      if (m && typeof m.closePopup === "function") m.closePopup();
    } catch {}
  }

  window.__closeAllPanelsExcept = function (exceptName) {
    // 切換至其他面板或收合全部面板時一併關閉地圖 Popup，避免懸浮擋圖
    // 刻意排除 "inspection"，以保留「點地圖電桿／紀錄 → 同時開啟 Popup 與巡檢編輯面板」流程
    if (exceptName !== "inspection") {
      closeMapPopup();
    }

    // 1. 巡檢紀錄面板 (Inspection Panel)
    if (exceptName !== "inspection") {
      closeInspection(true);
    }

    // 2. 設備搜尋面板 (Equipment Search)
    if (exceptName !== "search") {
      const sp = document.getElementById("mapSearchPanel");
      const st = document.getElementById("mapSearchToggle");
      sp?.classList.remove("is-open");
      st?.classList.remove("is-active");
      st?.setAttribute("aria-expanded", "false");
    }

    // 3. 地籍圖查詢面板 (Cadastre Panel)
    if (exceptName !== "cadastre") {
      const cp = document.getElementById("v2CadastrePanel");
      const ct = document.getElementById("v2CadastreToggle");
      cp?.classList.remove("is-open");
      cp?.setAttribute("aria-hidden", "true");
      ct?.classList.remove("is-active");
      ct?.setAttribute("aria-expanded", "false");
      closeCadastreMatches();
    }

    // 4. 門牌地址查詢面板 (Address Panel)
    if (exceptName !== "address") {
      const ap = document.getElementById("v2AddressPanel");
      const at = document.getElementById("v2AddressToggle");
      ap?.classList.remove("is-open");
      ap?.setAttribute("aria-hidden", "true");
      at?.classList.remove("is-active");
      at?.setAttribute("aria-expanded", "false");
    }

    // 5. 批次電表標記面板 (Batch Meter Panel)
    if (exceptName !== "batch") {
      const bp = document.getElementById("v2BatchMeterPanel");
      const bt = document.getElementById("v2BatchMeterToggle");
      bp?.classList.remove("is-open");
      bp?.setAttribute("aria-hidden", "true");
      bt?.classList.remove("is-active");
      bt?.setAttribute("aria-expanded", "false");
      closeBatchFilterDrawer();
    }

    // 6. 圖層控制選單 (Layer Menu)
    if (exceptName !== "layer") {
      const lp = document.getElementById("layerMenuPanel");
      const lt = document.getElementById("layerMenuToggle");
      if (lp) lp.hidden = true;
      lt?.classList.remove("is-active");
      lt?.setAttribute("aria-expanded", "false");
    }

    // 7. 裝置同步面板 (Device Sync)
    if (exceptName !== "sync") {
      closeSyncSafe();
    }

    // 8. 右下角圖面標記快控卡
    if (exceptName !== "markers") {
      window.__closeMarkerOverlayPopover?.();
    }
  };

  // 關閉所有浮動面板 (地圖點擊/拖曳專用)
  window.__closeFloatingPanels = function () {
    // 設備
    const sp = document.getElementById("mapSearchPanel"), st = document.getElementById("mapSearchToggle");
    sp?.classList.remove("is-open"); st?.classList.remove("is-active"); st?.setAttribute("aria-expanded", "false");
    // 地籍
    const cp = document.getElementById("v2CadastrePanel"), ct = document.getElementById("v2CadastreToggle");
    cp?.classList.remove("is-open"); cp?.setAttribute("aria-hidden", "true"); ct?.classList.remove("is-active"); ct?.setAttribute("aria-expanded", "false");
    closeCadastreMatches();
    // 門牌
    const ap = document.getElementById("v2AddressPanel"), at = document.getElementById("v2AddressToggle");
    ap?.classList.remove("is-open"); ap?.setAttribute("aria-hidden", "true"); at?.classList.remove("is-active"); at?.setAttribute("aria-expanded", "false");
    // 批次
    const bp = document.getElementById("v2BatchMeterPanel"), bt = document.getElementById("v2BatchMeterToggle");
    bp?.classList.remove("is-open"); bp?.setAttribute("aria-hidden", "true"); bt?.classList.remove("is-active"); bt?.setAttribute("aria-expanded", "false");
    closeBatchFilterDrawer();
    // 圖層
    const lp = document.getElementById("layerMenuPanel"), lt = document.getElementById("layerMenuToggle");
    if (lp) lp.hidden = true; lt?.classList.remove("is-active"); lt?.setAttribute("aria-expanded", "false");
    // 同步
    closeSyncSafe();
    // 圖面標記快控
    window.__closeMarkerOverlayPopover?.();

    // 手機版 (寬度 <= 768px) 點地圖同時收合巡檢面板（尊重未儲存編輯防呆）
    // 桌面版刻意保留巡檢面板開啟，方便使用者點擊地圖電桿新增紀錄
    if (window.matchMedia && window.matchMedia("(max-width: 768px)").matches) {
      const panel = document.getElementById("panel");
      if (panel && !panel.classList.contains("is-collapsed")) {
        closeInspection(false);
      }
    }
  };

  // 全域監聽地圖點擊與拖曳，自動收合浮動面板
  function attachMapMutex() {
    const map = window.__v2LeafletMap || window.map;
    if (map && typeof map.on === "function") {
      map.on("click dragstart", () => {
        window.__closeFloatingPanels();
      });
    } else {
      setTimeout(attachMapMutex, 200);
    }
  }

  // 按下 Escape 鍵關閉目前開啟的面板（尊重彈窗／圖片預覽／篩選抽屜與未儲存編輯防呆）
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const gm = document.getElementById("globalModal");
    if (gm && gm.style.display && gm.style.display !== "none") return;
    if (document.getElementById("photoViewer")?.classList.contains("is-open")) return;
    const defectPanel = document.getElementById("defectEditPanel");
    if (defectPanel && !defectPanel.hidden) return;
    const filterDrawer = document.getElementById("batchFilterDrawer");
    if (filterDrawer && !filterDrawer.classList.contains("is-hidden")) {
      const closeBtn = document.getElementById("batchFilterCloseBtn");
      if (closeBtn) closeBtn.click();
      else closeBatchFilterDrawer();
      return;
    }
    window.__closeFloatingPanels();
    const panel = document.getElementById("panel");
    if (panel && !panel.classList.contains("is-collapsed")) {
      document.getElementById("panelCloseButton")?.click();
    }
  });

  // 手機直向底部抽屜：從頂部拖曳條或標題列往下滑動收合（與巡檢面板手感一致）
  function isMobilePortraitSheet() {
    return !!(
      window.matchMedia &&
      window.matchMedia("(max-width: 768px)").matches &&
      !window.matchMedia("(max-height: 520px) and (orientation: landscape)").matches
    );
  }

  function attachBottomSheetSwipe(panelId, closeBtnId, headSelector) {
    const panel = document.getElementById(panelId);
    if (!panel) return;
    const targets = [
      panel.querySelector(".panel-drag-handle"),
      headSelector ? panel.querySelector(headSelector) : null,
    ].filter(Boolean);
    if (!targets.length) return;

    let startY = 0;
    let lastDelta = 0;
    let panelHeight = 1;
    let dragging = false;

    const resetInline = () => {
      panel.style.transition = "";
      panel.style.transform = "";
    };

    const onStart = (event) => {
      if (!isMobilePortraitSheet()) return;
      if (event.touches.length !== 1) return;
      if (!panel.classList.contains("is-open")) return;
      const t = event.target;
      if (t && typeof t.closest === "function" && t.closest("button, a, input, select, textarea")) return;
      startY = event.touches[0].clientY;
      lastDelta = 0;
      panelHeight = panel.getBoundingClientRect().height || 1;
      dragging = true;
      panel.style.transition = "none";
    };

    const onMove = (event) => {
      if (!dragging) return;
      lastDelta = event.touches[0].clientY - startY;
      if (lastDelta > 0) {
        if (event.cancelable) event.preventDefault();
        panel.style.transform = "translateY(" + Math.min(lastDelta, Math.round(panelHeight * 0.75)) + "px)";
      } else {
        panel.style.transform = "translateY(0)";
      }
    };

    const onEnd = () => {
      if (!dragging) return;
      dragging = false;
      const delta = lastDelta;
      const threshold = Math.min(90, Math.round(panelHeight * 0.16));
      panel.style.transition = "";
      if (delta > threshold) {
        document.getElementById(closeBtnId)?.click();
        if (panel.classList.contains("is-open") && typeof window.__closeFloatingPanels === "function") {
          window.__closeFloatingPanels();
        }
        requestAnimationFrame(() => {
          panel.style.transform = "";
        });
      } else {
        panel.style.transform = "";
      }
    };

    const onCancel = () => {
      dragging = false;
      resetInline();
    };

    targets.forEach((el) => {
      el.addEventListener("touchstart", onStart, { passive: true });
      el.addEventListener("touchmove", onMove, { passive: false });
      el.addEventListener("touchend", onEnd);
      el.addEventListener("touchcancel", onCancel);
    });
  }

  function initBottomSheetSwipes() {
    attachBottomSheetSwipe("mapSearchPanel", "mapSearchClose", ".map-search-head");
    attachBottomSheetSwipe("v2CadastrePanel", "v2CadastreClose", ".v2-cadastre-head");
    attachBottomSheetSwipe("v2AddressPanel", "v2AddressClose", ".v2-address-head");
    attachBottomSheetSwipe("v2BatchMeterPanel", "v2BatchMeterClose", ".v2-batch-head");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      attachMapMutex();
      initBottomSheetSwipes();
    }, { once: true });
  } else {
    attachMapMutex();
    initBottomSheetSwipes();
  }
})();
