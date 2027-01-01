/**
 * 圖面標記快控中樞 (Unified Map Markers Hub)
 * 整合「批次清單 / 巡檢標記 / 門牌點位 / 地籍套繪」4 類使用者標記：
 * 1) 右下角維持 3 顆（🔍 全視野 + 👁️ 標記 + ⌖ 定位），不堆高遮擋地圖
 * 2) 總開關僅切換圖層掛載，不覆寫各面板單筆／單資料夾眼睛設定
 * 3) 不重複塞入頂部「圖層」面板（頂部圖層僅管底圖與官方參考圖資）
 */
(() => {
  "use strict";

  const ORDER = ["batch", "inspection", "address", "cadastre"];

  let _popoverOpen = false;
  let _mapBound = false;

  function getAdapters() {
    return window.__markerLayerAdapters || {};
  }

  function getActiveAdapters() {
    const map = getAdapters();
    return ORDER.map(k => map[k]).filter(a => a && typeof a.hasData === "function" && a.hasData());
  }

  function getMap() {
    return window.__v2LeafletMap || window.map || null;
  }

  function getFab() {
    return document.getElementById("batchLabelModeFab");
  }

  function getFitBtn() {
    return document.getElementById("batchFitBoundsBtn");
  }

  function getPopover() {
    return document.getElementById("markerOverlayPopover");
  }

  function escapeHtml(val) {
    return String(val ?? "").replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function closePopover() {
    const pop = getPopover();
    const fab = getFab();
    _popoverOpen = false;
    if (pop) pop.hidden = true;
    if (fab) {
      fab.classList.remove("is-popover-open");
      fab.setAttribute("aria-expanded", "false");
    }
  }

  function renderPopover() {
    const pop = getPopover();
    if (!pop) return;
    const active = getActiveAdapters();
    if (!active.length) {
      closePopover();
      pop.innerHTML = "";
      return;
    }

    const showSolo = active.length >= 2;
    const rowsHtml = active.map(adapter => {
      const key = adapter.key;
      const total = typeof adapter.count === "function" ? adapter.count() : 0;
      const visible = typeof adapter.visibleCount === "function" ? adapter.visibleCount() : (adapter.isVisible() ? total : 0);
      const countText = visible < total ? `${visible}/${total}` : `${total}`;
      const isVis = adapter.isVisible();
      const soloBtn = showSolo
        ? `<button type="button" class="mh-mini-btn mh-solo-btn" data-layer-solo="${escapeHtml(key)}" title="只留這一層顯示（暫時隱藏其他 3 類）">專注</button>`
        : "";
      const fitBtn = `<button type="button" class="mh-mini-btn mh-fit-btn" data-layer-fit="${escapeHtml(key)}" title="縮放至${escapeHtml(adapter.label)}範圍" aria-label="縮放至${escapeHtml(adapter.label)}">🎯</button>`;

      if (key === "batch") {
        const mode = typeof adapter.getMode === "function" ? adapter.getMode() : "auto";
        return `
          <div class="mh-row mh-row-batch${isVis ? "" : " is-off"}" data-mh-key="batch">
            <div class="mh-row-head">
              <span class="mh-row-title">${escapeHtml(adapter.icon)} ${escapeHtml(adapter.label)} <span class="mh-count">(${countText})</span></span>
              <span class="mh-row-actions">${fitBtn}${soloBtn}</span>
            </div>
            <div class="mh-seg" role="group" aria-label="批次標籤顯示模式">
              <button type="button" class="mh-seg-btn${mode === "auto" ? " is-active" : ""}" data-batch-mode="auto">自動</button>
              <button type="button" class="mh-seg-btn${mode === "pins" ? " is-active" : ""}" data-batch-mode="pins">只圖標</button>
              <button type="button" class="mh-seg-btn${mode === "hidden" ? " is-active is-off" : ""}" data-batch-mode="hidden">隱藏</button>
            </div>
          </div>
        `;
      }

      return `
        <div class="mh-row${isVis ? "" : " is-off"}" data-mh-key="${escapeHtml(key)}">
          <div class="mh-row-head">
            <span class="mh-row-title">${escapeHtml(adapter.icon)} ${escapeHtml(adapter.label)} <span class="mh-count">(${countText})</span></span>
            <span class="mh-row-actions">
              ${fitBtn}
              ${soloBtn}
              <button type="button" class="mh-toggle-btn${isVis ? " is-on" : ""}" data-layer-toggle="${escapeHtml(key)}" aria-pressed="${isVis ? "true" : "false"}">${isVis ? "顯示" : "隱藏"}</button>
            </span>
          </div>
        </div>
      `;
    }).join("");

    pop.innerHTML = `
      <header class="mh-head">
        <strong class="mh-title">👁️ 圖面標記快控</strong>
        <button type="button" class="mh-close" data-hub-action="close" aria-label="關閉圖面標記快控" title="關閉">×</button>
      </header>
      <div class="mh-body">${rowsHtml}</div>
      <footer class="mh-foot">
        <button type="button" class="mh-foot-btn" data-hub-action="show-all">👁️ 全部顯示</button>
        <button type="button" class="mh-foot-btn is-muted" data-hub-action="hide-all">🙈 僅看底圖</button>
      </footer>
    `;
  }

  function openPopover() {
    const pop = getPopover();
    const fab = getFab();
    const active = getActiveAdapters();
    if (!pop || !fab || !active.length) return;
    const openEvt = new CustomEvent("v2-markers-open", { cancelable: true });
    if (!document.dispatchEvent(openEvt)) return;
    if (typeof window.__closeAllPanelsExcept === "function") {
      window.__closeAllPanelsExcept("markers");
    } else {
      window.__closeFloatingPanels?.();
    }
    getMap()?.closePopup?.();
    const locPanel = document.getElementById("locationInfoPanel");
    if (locPanel) locPanel.hidden = true;
    _popoverOpen = true;
    renderPopover();
    pop.hidden = false;
    fab.classList.add("is-popover-open");
    fab.setAttribute("aria-expanded", "true");
    bindMapCloseOnce();
  }

  function bindMapCloseOnce() {
    if (_mapBound) return;
    const map = getMap();
    if (!map) return;
    _mapBound = true;
    map.on("click dragstart zoomstart", () => {
      if (_popoverOpen) closePopover();
    });
  }

  function syncUi() {
    const fab = getFab();
    const fitBtn = getFitBtn();
    const active = getActiveAdapters();
    const hasAny = active.length > 0;

    if (fab) fab.hidden = !hasAny;
    if (fitBtn) fitBtn.hidden = !hasAny;
    if (!hasAny) {
      closePopover();
      return;
    }

    const adapters = getAdapters();
    const batch = adapters.batch;
    const batchMode = batch && typeof batch.getMode === "function" ? batch.getMode() : "auto";
    const visibleLayers = active.filter(a => a.isVisible());
    const allHidden = visibleLayers.length === 0;
    const partialHidden = visibleLayers.length > 0 && visibleLayers.length < active.length;

    if (fab) {
      const iconEl = fab.querySelector(".batch-label-mode-fab-icon");
      const textEl = fab.querySelector(".batch-label-mode-fab-text");
      fab.dataset.labelMode = batchMode;
      fab.classList.remove("is-mode-auto", "is-mode-pins", "is-mode-hidden", "has-partial-hidden");

      if (allHidden) {
        if (iconEl) iconEl.textContent = "🙈";
        if (textEl) textEl.textContent = "已全關";
        fab.classList.add("is-mode-hidden");
        fab.title = "圖面標記已全部隱藏（點擊展開快控）";
      } else {
        if (iconEl) iconEl.textContent = "👁️";
        if (textEl) textEl.textContent = "標記";
        if (partialHidden) fab.classList.add("has-partial-hidden");
        fab.title = partialHidden
          ? `圖面標記快控（顯示 ${visibleLayers.length}/${active.length} 類）`
          : `圖面標記快控（共 ${active.length} 類）`;
      }
      fab.setAttribute("aria-expanded", String(_popoverOpen));
      fab.classList.toggle("is-popover-open", _popoverOpen);
    }

    if (fitBtn) {
      fitBtn.title = active.length === 1 && active[0].key === "batch"
        ? "將地圖縮放至涵蓋此批次全部標記點位，並自動切換為「全部顯示」且隱藏底圖設備標籤"
        : "智慧全視野：縮放至目前所有可見標記範圍";
    }

    if (_popoverOpen) renderPopover();
  }

  function onMarkerFabClick() {
    if (_popoverOpen) closePopover();
    else openPopover();
  }

  function onFitAllClick() {
    const map = getMap();
    const active = getActiveAdapters();
    if (!map || !active.length) return;
    const openEvt = new CustomEvent("v2-markers-open", { cancelable: true });
    if (!document.dispatchEvent(openEvt)) return;
    if (typeof window.__closeAllPanelsExcept === "function") {
      window.__closeAllPanelsExcept(null);
    } else {
      closePopover();
    }
    map.closePopup?.();

    // 若僅有批次，維持 100% 原本批次全視野行為
    if (active.length === 1 && active[0].key === "batch") {
      active[0].fitOnly?.();
      return;
    }

    let targets = active.filter(a => a.isVisible());
    if (!targets.length) {
      active.forEach(a => a.setVisible?.(true));
      targets = active;
    }
    if (!window.L) return;
    const union = L.latLngBounds([]);
    let hasBatchVisible = false;
    targets.forEach(a => {
      try {
        const b = a.getBounds?.(false);
        if (b && b.isValid()) union.extend(b);
        if (a.key === "batch") hasBatchVisible = true;
      } catch {}
    });
    if (union.isValid()) {
      if (hasBatchVisible) getAdapters().batch?.hideBackgroundLabels?.();
      map.fitBounds(union, { padding: [50, 50], maxZoom: 18 });
    } else if (targets.length === 1) {
      targets[0].fitOnly?.();
    }
    syncUi();
  }

  function bindPopoverEvents() {
    const pop = getPopover();
    if (!pop) return;

    pop.addEventListener("click", (e) => {
      e.stopPropagation();
      const batchModeBtn = e.target.closest("[data-batch-mode]");
      if (batchModeBtn) {
        const mode = batchModeBtn.dataset.batchMode;
        if (mode === "hidden") getMap()?.closePopup?.();
        getAdapters().batch?.setMode?.(mode);
        syncUi();
        return;
      }
      const toggleBtn = e.target.closest("[data-layer-toggle]");
      if (toggleBtn) {
        const adapter = getAdapters()[toggleBtn.dataset.layerToggle];
        if (adapter) {
          const nextVis = !adapter.isVisible();
          if (!nextVis) getMap()?.closePopup?.();
          adapter.setVisible?.(nextVis);
          syncUi();
        }
        return;
      }
      const fitBtn = e.target.closest("[data-layer-fit]");
      if (fitBtn) {
        const adapter = getAdapters()[fitBtn.dataset.layerFit];
        if (adapter) {
          getMap()?.closePopup?.();
          adapter.fitOnly?.();
          closePopover();
          syncUi();
        }
        return;
      }
      const soloBtn = e.target.closest("[data-layer-solo]");
      if (soloBtn) {
        const targetKey = soloBtn.dataset.layerSolo;
        getMap()?.closePopup?.();
        getActiveAdapters().forEach(a => {
          a.setVisible?.(a.key === targetKey);
        });
        syncUi();
        return;
      }
      const actionBtn = e.target.closest("[data-hub-action]");
      if (actionBtn) {
        const act = actionBtn.dataset.hubAction;
        if (act === "close") closePopover();
        else if (act === "show-all") {
          getActiveAdapters().forEach(a => a.setVisible?.(true));
          syncUi();
        } else if (act === "hide-all") {
          getMap()?.closePopup?.();
          getActiveAdapters().forEach(a => a.setVisible?.(false));
          syncUi();
        }
      }
    });

    document.addEventListener("click", (e) => {
      if (!_popoverOpen) return;
      if (e.target.closest("#markerOverlayPopover") || e.target.closest("#batchLabelModeFab")) return;
      closePopover();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && _popoverOpen) {
        closePopover();
      }
    });
  }

  window.__closeMarkerOverlayPopover = closePopover;
  window.__notifyMapMarkersChanged = () => {
    window.requestAnimationFrame(syncUi);
  };
  window.__mapMarkersHub = {
    syncUi,
    openPopover,
    closePopover,
    onMarkerFabClick,
    onFitAllClick,
    getActiveKeys: () => getActiveAdapters().map(a => a.key),
  };

  function boot() {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", boot, { once: true });
      return;
    }
    bindPopoverEvents();
    bindMapCloseOnce();
    syncUi();
    // Re-sync shortly after all sibling modules register their adapters
    setTimeout(() => { bindMapCloseOnce(); syncUi(); }, 150);
    setTimeout(() => { bindMapCloseOnce(); syncUi(); }, 700);
  }

  boot();
})();
