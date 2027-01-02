(() => {
  "use strict";

  const fixedCityCode = "D";
  const fixedCityNames = new Set(["臺南市", "台南市"]);

  function showToast(msg, type) {
    const el = document.createElement("div");
    el.textContent = msg;
    Object.assign(el.style, {
      position:"fixed",bottom:"80px",left:"50%",transform:"translateX(-50%)",
      padding:"10px 20px",borderRadius:"8px",fontSize:"14px",fontWeight:"600",
      color:"#fff",zIndex:"99999",opacity:"0",transition:"opacity 0.3s ease",
      pointerEvents:"none",maxWidth:"90vw",textAlign:"center",
      background: type==="error" ? "#dc2626" : type==="dup" ? "#d97706" : "#0f766e",
    });
    document.body.appendChild(el);
    requestAnimationFrame(() => { el.style.opacity = "1"; });
    setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 300); }, 1800);
  }

  let activeLoadingToast = null;
  function createLoadingToast(initialText, { onCancel } = {}) {
    if (activeLoadingToast) {
      activeLoadingToast.dismiss();
    }
    const el = document.createElement("div");
    el.id = "v2CadastreLoadingToast";
    el.className = "v2-cadastre-loading-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");

    const spinner = document.createElement("span");
    spinner.className = "v2-cadastre-spinner";
    spinner.setAttribute("aria-hidden", "true");

    const textEl = document.createElement("span");
    textEl.className = "v2-cadastre-loading-text";
    textEl.textContent = String(initialText || "正在查詢地籍…");

    const elapsedEl = document.createElement("span");
    elapsedEl.className = "v2-cadastre-loading-elapsed";
    elapsedEl.textContent = "";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "v2-cadastre-loading-cancel";
    cancelBtn.setAttribute("aria-label", "取消查詢");
    cancelBtn.textContent = "✕ 取消";

    el.append(spinner, textEl, elapsedEl, cancelBtn);
    document.body.appendChild(el);

    const startedAt = Date.now();
    let dismissed = false;
    const timer = window.setInterval(() => {
      if (dismissed) return;
      const secs = Math.floor((Date.now() - startedAt) / 1000);
      if (secs >= 1) elapsedEl.textContent = `${secs}s`;
    }, 1000);

    const api = {
      setText(nextText) {
        if (!dismissed) textEl.textContent = String(nextText || "");
      },
      dismiss() {
        if (dismissed) return;
        dismissed = true;
        window.clearInterval(timer);
        el.remove();
        if (activeLoadingToast === api) activeLoadingToast = null;
      },
      isDismissed() {
        return dismissed;
      },
    };

    cancelBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      api.dismiss();
      if (typeof onCancel === "function") onCancel();
    });

    activeLoadingToast = api;
    return api;
  }
  const requestTimeoutMs = 10_000;
  const taiwanRequestTimeoutMs = 15_000;
  const tainanEarlyFallbackMs = 4_000;
  const CADASTRE_SOURCE_KEY = "tp_cadastre_source_v1";
  const SOURCE_DESCRIPTIONS = {
    tainan: "臺南市地政向量圖層，支援完整屬性與重測／合併前舊地號轉換。",
    taiwan: "全臺 22 縣市國土測繪圖資，載入極速並附帶土地資訊與歷年國土利用。",
  };
  const DEFAULT_CADASTRE_SOURCE = window.CADASTRE_DEFAULT_SOURCE === "taiwan" ? "taiwan" : "tainan";
  function loadCadastreSource() {
    try {
      const saved = localStorage.getItem(CADASTRE_SOURCE_KEY);
      if (saved === "taiwan" || saved === "tainan") return saved;
      return DEFAULT_CADASTRE_SOURCE;
    } catch {
      return DEFAULT_CADASTRE_SOURCE;
    }
  }
  function saveCadastreSource(source) {
    try {
      localStorage.setItem(CADASTRE_SOURCE_KEY, source === "taiwan" ? "taiwan" : "tainan");
    } catch {}
  }
  const controls = {
    panel: document.getElementById("v2CadastrePanel"),
    toggle: document.getElementById("v2CadastreToggle"),
    close: document.getElementById("v2CadastreClose"),
    sourceTabs: document.getElementById("v2CadastreSourceTabs"),
    desc: document.getElementById("v2CadastreDesc"),
    form: document.getElementById("v2CadastreForm"),
    cityFixed: document.getElementById("v2CadastreCityFixed"),
    city: document.getElementById("v2CadastreCity"),
    town: document.getElementById("v2CadastreTown"),
    section: document.getElementById("v2CadastreSection"),
    sectionSearch: document.getElementById("v2CadastreSectionSearch"),
    sectionSelect: document.getElementById("v2CadastreSectionSelect"),
    matches: document.getElementById("v2CadastreMatches"),
    hint: document.getElementById("v2CadastreHint"),
    parcel: document.getElementById("v2CadastreParcel"),
    submit: document.getElementById("v2CadastreSubmit"),
    clear: document.getElementById("v2CadastreClear"),
    status: document.getElementById("v2CadastreStatus"),
    fallbackWrap: document.getElementById("v2CadastreFallbackWrap"),
    fallbackBtn: document.getElementById("v2CadastreFallbackBtn"),
    result: document.getElementById("v2CadastreResult"),
    bboxBar: document.getElementById("v2CadastreBboxBar"),
    bboxBadge: document.getElementById("v2CadastreBboxBadge"),
    bboxLoadBtn: document.getElementById("v2CadastreLoadViewportBtn"),
    bboxClearBtn: document.getElementById("v2CadastreClearAreaBtn"),
    bboxHint: document.getElementById("v2CadastreBboxHint"),
    areaBatchRow: document.getElementById("v2CadastreAreaBatchRow"),
    areaBookmarkAllBtn: document.getElementById("v2CadastreAreaBookmarkAllBtn"),
    areaMultiBtn: document.getElementById("v2CadastreAreaMultiBtn"),
    multiBar: document.getElementById("v2CadastreMultiBar"),
    multiCount: document.getElementById("v2CadastreMultiCount"),
    multiSaveBtn: document.getElementById("v2CadastreMultiSaveBtn"),
    multiClearBtn: document.getElementById("v2CadastreMultiClearBtn"),
    multiExitBtn: document.getElementById("v2CadastreMultiExitBtn"),
    ocrFile: document.getElementById("v2CadastreOcrFile"),
    ocrPickBtn: document.getElementById("v2CadastreOcrPickBtn"),
    ocrPasteBtn: document.getElementById("v2CadastreOcrPasteBtn"),
    ocrPreviewWrap: document.getElementById("v2CadastreOcrPreviewWrap"),
    ocrPreviewImg: document.getElementById("v2CadastreOcrPreviewImg"),
    ocrStatus: document.getElementById("v2CadastreOcrStatus"),
    batchCity: document.getElementById("v2CadastreBatchCity"),
    batchTown: document.getElementById("v2CadastreBatchTown"),
    batchSectionSearch: document.getElementById("v2CadastreBatchSectionSearch"),
    batchSection: document.getElementById("v2CadastreBatchSection"),
    batchParcels: document.getElementById("v2CadastreBatchParcels"),
    batchParsedCount: document.getElementById("v2CadastreBatchParsedCount"),
    batchCleanBtn: document.getElementById("v2CadastreBatchCleanBtn"),
    batchClearBtn: document.getElementById("v2CadastreBatchClearBtn"),
    batchEngine: document.getElementById("v2CadastreBatchEngine"),
    batchRunBtn: document.getElementById("v2CadastreBatchRunBtn"),
    batchStopBtn: document.getElementById("v2CadastreBatchStopBtn"),
    batchProgress: document.getElementById("v2CadastreBatchProgress"),
    batchProgressFill: document.getElementById("v2CadastreBatchProgressFill"),
    batchProgressText: document.getElementById("v2CadastreBatchProgressText"),
    batchSummary: document.getElementById("v2CadastreBatchSummary"),
  };
  const CADASTRE_BOOKMARKS_KEY = "tp_cadastre_bookmarks_v1";
  function loadCadastreBookmarks() {
    try {
      const raw = JSON.parse(localStorage.getItem(CADASTRE_BOOKMARKS_KEY) || "[]");
      return Array.isArray(raw) ? raw.filter(b => b && b.id && b.town && b.section) : [];
    } catch { return []; }
  }
  function saveCadastreBookmarks() {
    try { localStorage.setItem(CADASTRE_BOOKMARKS_KEY, JSON.stringify(cadastreBookmarks)); } catch {}
    // Also write to IndexedDB (async, non-blocking)
    if (window.__bookmarkDB) window.__bookmarkDB.saveBookmarks("cadastre", cadastreBookmarks).catch(() => {});
  }
  const state = {
    source: loadCadastreSource(),
    city: null,
    cities: [],
    dropdownPromise: null,
    overlayLayer: null,
    areaLayer: null,
    areaLabelLayer: null,
    areaFeatures: [],
    areaLayerByIdx: new Map(),
    areaMultiSelect: false,
    areaSelectedIdx: new Set(),
    areaBusy: false,
    requestSequence: 0,
  };
  let cadastreBookmarks = loadCadastreBookmarks();
  let cadastreBookmarkLayers = new Map();
  let cadastreSelectedIds = new Set();
  let cadastreLayerMasterVisible = true;
  let currentCadastreData = null;
  let currentCadastrePayload = null;
  window.addEventListener("bookmarksRestored", (e) => {
    if (e?.detail?.type && e.detail.type !== "cadastre") return;
    // Try IndexedDB first, fallback to localStorage
    if (window.__bookmarkDB) {
      window.__bookmarkDB.loadBookmarks("cadastre").then(data => {
        if (Array.isArray(data)) {
          cadastreBookmarks = data.filter(b => b && b.id && b.town && b.section);
          if (cadastreBookmarks.length) cadastreLayerMasterVisible = true;
          cadastreSelectedIds.clear();
          renderCadastreBookmarks();
        }
      }).catch(() => {});
    } else {
      cadastreBookmarks = loadCadastreBookmarks();
      if (cadastreBookmarks.length) cadastreLayerMasterVisible = true;
      cadastreSelectedIds.clear();
      renderCadastreBookmarks();
    }
  });
  // Async migration: load from IndexedDB if available, update in-memory array
  if (window.__bookmarkDB) {
    window.__bookmarkDB.loadBookmarks("cadastre").then(data => {
      if (Array.isArray(data)) {
        cadastreBookmarks = data.filter(b => b && b.id && b.town && b.section);
        renderCadastreBookmarks();
      }
    }).catch(() => {});
  }

  function normalizeText(value) {
    return String(value || "").normalize("NFKC").replace(/\s+/g, "").toUpperCase();
  }

  function normalizeParcel(value) {
    const raw = normalizeText(value).replace(/[－—–]/g, "-");
    if (/^\d{8}$/.test(raw)) return raw;
    return /^(\d{1,4})(?:-(\d{1,4}))?$/.test(raw) ? raw : "";
  }

  function parcelNo8(value) {
    const raw = normalizeParcel(value);
    if (!raw) return "";
    if (/^\d{8}$/.test(raw)) return raw;
    const match = raw.match(/^(\d{1,4})(?:-(\d{1,4}))?$/);
    return `${match[1].padStart(4, "0")}${(match[2] || "0").padStart(4, "0")}`;
  }

  function formatParcel(value) {
    const raw = String(value || "");
    if (!/^\d{8}$/.test(raw)) return raw || "--";
    const parent = String(Number.parseInt(raw.slice(0, 4), 10));
    const child = Number.parseInt(raw.slice(4), 10);
    return child ? `${parent}-${child}` : parent;
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>'"]/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
    }[char]));
  }

  function featureMapCenter(feature) {
    const points = [];
    const visit = value => {
      if (!Array.isArray(value)) return;
      if (value.length >= 2 && Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1]))) {
        points.push([Number(value[0]), Number(value[1])]);
        return;
      }
      value.forEach(visit);
    };
    visit(feature?.geometry?.coordinates);
    if (!points.length) return null;
    const longitudes = points.map(point => point[0]);
    const latitudes = points.map(point => point[1]);
    return {
      lng: (Math.min(...longitudes) + Math.max(...longitudes)) / 2,
      lat: (Math.min(...latitudes) + Math.max(...latitudes)) / 2,
    };
  }

  function googleNavigationUrl(center) {
    if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lng)) return "";
    const query = `${center.lat.toFixed(6)},${center.lng.toFixed(6)}`;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }

  function getMap() {
    return window.__v2LeafletMap || null;
  }

  function decodeBase64Utf8(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    try {
      const binary = atob(raw);
      const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
      if (typeof TextDecoder === "function") {
        return new TextDecoder("utf-8").decode(bytes);
      }
      return decodeURIComponent(escape(binary));
    } catch {
      return raw;
    }
  }

  function setFallbackVisible(visible) {
    if (controls.fallbackWrap) controls.fallbackWrap.hidden = !visible;
  }

  function setStatus(message = "", options = {}) {
    if (!controls.status) return;
    controls.status.textContent = message;
    controls.status.classList.toggle("is-error", Boolean(options.error));
    controls.status.classList.toggle("is-loading", Boolean(options.loading));
  }

  function setBusy(busy) {
    if (controls.submit) controls.submit.disabled = busy;
  }

  function closeOtherFloatingPanels() {
    if (typeof window.__closeAllPanelsExcept === "function") {
      window.__closeAllPanelsExcept("cadastre");
      return;
    }
    const search = document.getElementById("mapSearchPanel");
    const searchToggle = document.getElementById("mapSearchToggle");
    const layerPanel = document.getElementById("layerMenuPanel");
    const layerToggle = document.getElementById("layerMenuToggle");
    const addrPanel = document.getElementById("v2AddressPanel");
    const addrToggle = document.getElementById("v2AddressToggle");
    const syncPanel = document.getElementById("v2SyncPanel");
    const syncToggle = document.getElementById("v2SyncToggle");
    search?.classList.remove("is-open");
    searchToggle?.classList.remove("is-active");
    searchToggle?.setAttribute("aria-expanded", "false");
    if (layerPanel) layerPanel.hidden = true;
    layerToggle?.classList.remove("is-active");
    layerToggle?.setAttribute("aria-expanded", "false");
    addrPanel?.classList.remove("is-open");
    addrPanel?.setAttribute("aria-hidden", "true");
    addrToggle?.classList.remove("is-active");
    addrToggle?.setAttribute("aria-expanded", "false");
    syncPanel?.classList.remove("is-open");
    syncPanel?.setAttribute("aria-hidden", "true");
    syncToggle?.classList.remove("is-active");
    syncToggle?.setAttribute("aria-expanded", "false");
  }

  const isMobileCadastreViewport = () => window.matchMedia("(max-width: 768px), (max-height: 520px) and (orientation: landscape)").matches;

  function ensureDesktopOnlyBatchTabFallback() {
    if (!isMobileCadastreViewport()) return;
    const batchBtn = document.querySelector('.v2-tab-btn[data-panel="cadastre"][data-tab="batch"]');
    if (batchBtn?.classList.contains("is-active")) {
      switchToSearchTab();
    }
  }

  window.addEventListener("resize", ensureDesktopOnlyBatchTabFallback);

  function setPanelOpen(open) {
    if (!controls.panel || !controls.toggle) return;
    if (open && !controls.panel.classList.contains("is-open")) {
      const event = new CustomEvent("v2-cadastre-open", { cancelable: true });
      if (!document.dispatchEvent(event)) return;
    }
    controls.panel.classList.toggle("is-open", open);
    controls.panel.setAttribute("aria-hidden", String(!open));
    controls.toggle.classList.toggle("is-active", open);
    controls.toggle.setAttribute("aria-expanded", String(open));
    if (open) {
      closeOtherFloatingPanels();
      ensureDesktopOnlyBatchTabFallback();
      ensureDropdowns();
      window.setTimeout(() => controls.town?.focus(), 0);
    }
  }

  document.addEventListener("v2-inspection-open", () => setPanelOpen(false));

  function normalizeCatalog(payload) {
    const seenCities = new Set();
    return (Array.isArray(payload?.cities) ? payload.cities : []).reduce((cities, city) => {
      const cityCode = String(city?.code || "").trim();
      const cityName = String(city?.name || "").trim();
      if (!cityCode || !cityName || seenCities.has(cityCode)) return cities;
      seenCities.add(cityCode);
      const seenTowns = new Set();
      const towns = (Array.isArray(city?.towns) ? city.towns : []).reduce((items, town) => {
        const townCode = String(town?.code || "").trim();
        const townName = String(town?.name || "").trim();
        if (!townCode || !townName || seenTowns.has(townCode)) return items;
        seenTowns.add(townCode);
        const seenSections = new Set();
        const sections = (Array.isArray(town?.sections) ? town.sections : []).reduce((sectionItems, section) => {
          const code = String(section?.code || "").trim();
          const name = String(section?.name || "").trim();
          if (!code || !name || seenSections.has(code)) return sectionItems;
          seenSections.add(code);
          sectionItems.push({ code, name, office: String(section?.office || "").trim() });
          return sectionItems;
        }, []);
        items.push({ code: townCode, name: townName, sections });
        return items;
      }, []);
      cities.push({ code: cityCode, name: cityName, towns });
      return cities;
    }, []);
  }

  function replaceOptions(select, items, placeholder) {
    if (!select) return;
    select.replaceChildren(new Option(placeholder, ""));
    for (const item of items) select.add(new Option(item.label || item.name, item.code));
  }

  function selectedTown() {
    return state.city?.towns?.find(town => town.code === controls.town?.value) || null;
  }

  function selectedSection(town = selectedTown()) {
    return town?.sections?.find(section => section.code === controls.section?.value) || null;
  }

  function setHint(message) {
    if (controls.hint) controls.hint.textContent = message;
  }

  function setMatchesOpen(open) {
    if (controls.matches) controls.matches.hidden = !open;
    controls.sectionSearch?.setAttribute("aria-expanded", String(open));
  }

  function resetSections() {
    if (controls.section) controls.section.value = "";
    if (controls.sectionSearch) {
      controls.sectionSearch.value = "";
      controls.sectionSearch.disabled = true;
      controls.sectionSearch.placeholder = "先選行政區，再輸入地段關鍵字";
    }
    replaceOptions(controls.sectionSelect, [], "請先選擇行政區");
    if (controls.sectionSelect) controls.sectionSelect.disabled = true;
    setMatchesOpen(false);
    setHint("請先選擇鄉鎮市區。");
  }

  function getCityByCode(code) {
    return state.cities.find(city => city.code === code) || null;
  }

  function getTainanCity() {
    return state.cities.find(city => city.code === fixedCityCode && fixedCityNames.has(city.name)) || null;
  }

  function syncSourceUi() {
    const isTaiwan = state.source === "taiwan";
    controls.sourceTabs?.querySelectorAll("[data-cadastre-source]").forEach(btn => {
      const active = btn.dataset.cadastreSource === state.source;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    if (controls.desc) {
      controls.desc.textContent = SOURCE_DESCRIPTIONS[state.source] || SOURCE_DESCRIPTIONS.tainan;
    }
    if (controls.cityFixed) controls.cityFixed.hidden = isTaiwan;
    if (controls.city) {
      controls.city.hidden = !isTaiwan;
      controls.city.disabled = !isTaiwan || !state.cities.length;
    }
    setFallbackVisible(false);
  }

  function populateTownsForCity(city, { preserveSelection = false } = {}) {
    state.city = city || null;
    if (!city) {
      replaceOptions(controls.town, [], "請先選擇縣市");
      if (controls.town) controls.town.disabled = true;
      resetSections();
      return;
    }
    const prevTownCode = preserveSelection ? (controls.town?.value || "") : "";
    const placeholder = city.code === fixedCityCode ? "請選擇臺南市行政區" : `請選擇${city.name}行政區`;
    replaceOptions(controls.town, city.towns, placeholder);
    if (controls.town) controls.town.disabled = !city.towns.length;
    if (preserveSelection && prevTownCode && city.towns.some(t => t.code === prevTownCode)) {
      controls.town.value = prevTownCode;
    } else {
      resetSections();
    }
  }

  function setCadastreSource(nextSource, { persist = true, silent = false } = {}) {
    const normalized = nextSource === "taiwan" ? "taiwan" : "tainan";
    state.source = normalized;
    if (persist) saveCadastreSource(normalized);
    const prevCityCode = state.city?.code || "";
    syncSourceUi();
    if (state.cities.length) {
      if (normalized === "taiwan") {
        const targetCity = getCityByCode(prevCityCode) || getTainanCity() || state.cities[0];
        if (controls.city) controls.city.value = targetCity?.code || "";
        if (targetCity && targetCity.code !== prevCityCode) {
          populateTownsForCity(targetCity);
        } else {
          state.city = targetCity;
        }
        if (!silent) {
          setStatus(`已切換為「全臺地籍」（目前：${state.city?.name || "臺南市"}）；可切換 22 縣市並檢視歷年國土利用。`);
        }
      } else {
        const tainan = getTainanCity();
        if (controls.city && tainan) controls.city.value = tainan.code;
        if (prevCityCode !== fixedCityCode) {
          populateTownsForCity(tainan);
        } else {
          state.city = tainan;
        }
        if (!silent) {
          setStatus("已切換為「臺南地籍」；支援完整地政屬性與重測／合併舊地號轉換。");
        }
      }
    }
  }

  async function ensureDropdowns() {
    if (state.cities.length && state.city) return state.city;
    if (state.dropdownPromise) return state.dropdownPromise;
    state.dropdownPromise = (async () => {
      try {
        const dataUrl = String(window.CADASTRE_DROPDOWN_DATA_URL || "./cadastral-dropdowns-tw.json").trim();
        const response = await fetch(new URL(dataUrl, window.location.href), { cache: "force-cache", headers: { Accept: "application/json" } });
        if (!response.ok) throw new Error(`地籍下拉資料無法載入（HTTP ${response.status}）。`);
        state.cities = normalizeCatalog(await response.json());
        const initialCity = state.source === "taiwan" ? (getTainanCity() || state.cities[0]) : getTainanCity();
        if (!initialCity) throw new Error("地籍下拉資料缺少可用縣市。");
        replaceOptions(controls.city, state.cities, "請選擇縣市");
        state.city = initialCity;
        if (controls.city) controls.city.value = state.city.code;
        populateTownsForCity(state.city);
        syncSourceUi();
        setStatus(
          state.source === "taiwan"
            ? "已啟用全臺地籍；可切換 22 縣市或直接選擇鄉鎮市區查詢。"
            : "已固定為臺南市；請選擇鄉鎮市區後輸入地段關鍵字。"
        );
        return state.city;
      } catch (error) {
        if (controls.city) controls.city.disabled = true;
        if (controls.town) controls.town.disabled = true;
        resetSections();
        setStatus(String(error?.message || "地籍下拉資料無法載入。"), { error: true });
        state.dropdownPromise = null;
        throw error;
      }
    })();
    return state.dropdownPromise;
  }

  function matchesForKeyword() {
    const town = selectedTown();
    const keyword = normalizeText(controls.sectionSearch?.value);
    if (!town || !keyword) return [];
    return town.sections.filter(section => normalizeText(section.name).includes(keyword) || normalizeText(section.code).includes(keyword)).slice(0, 16);
  }

  function renderMatches() {
    const town = selectedTown();
    const keyword = normalizeText(controls.sectionSearch?.value);
    if (!controls.matches || !town) {
      setMatchesOpen(false);
      return [];
    }
    controls.matches.replaceChildren();
    if (!keyword) {
      setMatchesOpen(false);
      setHint(`此行政區有 ${town.sections.length} 個地段；輸入名稱或代碼可快速選取。`);
      return [];
    }
    const matches = matchesForKeyword();
    if (!matches.length) {
      setMatchesOpen(false);
      setHint("找不到符合的地段，請更換關鍵字。");
      return matches;
    }
    const selectedCode = controls.section?.value || "";
    matches.forEach(section => {
      const button = document.createElement("button");
      const name = document.createElement("span");
      const code = document.createElement("span");
      button.type = "button";
      button.className = "v2-cadastre-match";
      button.classList.toggle("is-selected", section.code === selectedCode);
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(section.code === selectedCode));
      name.textContent = section.name;
      code.className = "v2-cadastre-match-code";
      code.textContent = section.code;
      button.append(name, code);
      button.addEventListener("click", () => chooseSection(section));
      controls.matches.append(button);
    });
    setMatchesOpen(true);
    setHint(`找到 ${matches.length} 個符合地段，點選即可套用。`);
    return matches;
  }

  function chooseSection(section) {
    if (!section || !controls.section) return;
    controls.section.value = section.code;
    if (controls.sectionSearch) controls.sectionSearch.value = section.name;
    if (controls.sectionSelect) controls.sectionSelect.value = section.code;
    setMatchesOpen(false);
    setHint(`已選擇「${section.name}」，可直接輸入地號。`);
    window.setTimeout(() => controls.parcel?.focus(), 0);
  }

  function prepareNextQuery() {
    state.requestSequence += 1;
    setFallbackVisible(false);
    clearOverlay({ keepStatus: true });
    setBusy(false);
  }

  function clearOverlay({ keepStatus = false } = {}) {
    const map = getMap();
    if (map && state.overlayLayer) map.removeLayer(state.overlayLayer);
    state.overlayLayer = null;
    currentCadastreData = null;
    currentCadastrePayload = null;
    controls.result?.replaceChildren();
    if (controls.result) controls.result.hidden = true;
    window.__notifyMapMarkersChanged?.();
    setFallbackVisible(false);
    if (!keepStatus) setStatus("已清除地籍套繪結果。" );
  }

  function clearQuery({ focusParcel = true } = {}) {
    state.requestSequence += 1;
    clearOverlay();
    clearAreaOverlay({ silent: true });
    if (controls.parcel) {
      controls.parcel.value = "";
      if (focusParcel) controls.parcel.focus();
    }
    setBusy(false);
  }

  const TAINAN_BBOX_BOUNDS = { minLng: 119.95, maxLng: 120.75, minLat: 22.8, maxLat: 23.5 };
  const AREA_LABEL_MIN_ZOOM = 16;
  const AREA_LABEL_DENSE_COUNT = 350;
  const AREA_LABEL_DENSE_ZOOM = 17;
  const AREA_BATCH_BOOKMARK_MAX = 200;
  const AREA_STYLE_DEFAULT = { color: "#d946ef", weight: 1.8, fillColor: "#e879f9", fillOpacity: 0.06 };
  const AREA_STYLE_HOVER = { color: "#f0abfc", weight: 2.8, fillColor: "#d946ef", fillOpacity: 0.22 };
  const AREA_STYLE_SELECTED = { color: "#059669", weight: 3.2, fillColor: "#10b981", fillOpacity: 0.36 };

  function applyAreaLayerStyle(idx, hovered = false) {
    const layer = state.areaLayerByIdx.get(idx);
    if (!layer) return;
    const style = state.areaSelectedIdx.has(idx)
      ? AREA_STYLE_SELECTED
      : (hovered ? AREA_STYLE_HOVER : AREA_STYLE_DEFAULT);
    try {
      if (typeof layer.setStyle === "function") layer.setStyle(style);
      else layer.eachLayer?.(l => typeof l.setStyle === "function" && l.setStyle(style));
    } catch {}
  }

  function updateAreaMultiSelectUi() {
    const total = state.areaFeatures.length;
    const selCount = state.areaSelectedIdx.size;
    if (controls.areaBatchRow) controls.areaBatchRow.hidden = total === 0;
    if (controls.areaBookmarkAllBtn) {
      controls.areaBookmarkAllBtn.textContent = total > 0 ? `⭐ 收藏全部 (${total})` : "⭐ 收藏全部";
    }
    if (controls.areaMultiBtn) {
      controls.areaMultiBtn.classList.toggle("is-active", state.areaMultiSelect);
      controls.areaMultiBtn.setAttribute("aria-pressed", String(state.areaMultiSelect));
      controls.areaMultiBtn.textContent = state.areaMultiSelect ? `☑️ 結束多選 (${selCount})` : "☑️ 連點多選";
    }
    if (controls.multiBar) controls.multiBar.hidden = !state.areaMultiSelect;
    if (controls.multiCount) controls.multiCount.textContent = String(selCount);
    if (controls.multiSaveBtn) {
      controls.multiSaveBtn.textContent = `⭐ 收藏所選 (${selCount})`;
      controls.multiSaveBtn.disabled = selCount === 0;
    }
    if (controls.multiClearBtn) controls.multiClearBtn.disabled = selCount === 0;
  }

  function clearAreaSelected() {
    const prev = [...state.areaSelectedIdx];
    state.areaSelectedIdx.clear();
    prev.forEach(idx => applyAreaLayerStyle(idx, false));
    updateAreaMultiSelectUi();
  }

  function setAreaMultiSelect(enabled, { silent = false } = {}) {
    if (enabled) {
      if (!state.areaFeatures.length) {
        if (!silent) showToast("請先載入區域地籍後再開啟多選模式", "dup");
        return;
      }
      state.areaMultiSelect = true;
      getMap()?.closePopup();
      setPanelOpen(false);
      updateAreaMultiSelectUi();
      if (!silent) showToast("已開啟連點多選模式：直接在地圖上點擊要收藏的地塊");
      return;
    }
    const prev = [...state.areaSelectedIdx];
    state.areaSelectedIdx.clear();
    state.areaMultiSelect = false;
    prev.forEach(idx => applyAreaLayerStyle(idx, false));
    updateAreaMultiSelectUi();
    if (!silent) showToast("已結束多選模式", "dup");
  }

  function bookmarkAreaFeatures(featuresList) {
    const tainanCity = getTainanCity() || { code: fixedCityCode, name: "臺南市" };
    let added = 0;
    let exists = 0;
    let skipped = 0;
    for (const feature of featuresList) {
      if (!feature) { skipped += 1; continue; }
      const townName = featureProperty(feature, ["town", "TNAME"]) || "";
      const sectionCode = featureProperty(feature, ["section", "SECT", "AA48"]) || "";
      const sectionName = featureProperty(feature, ["sectionName", "SECNAME", "KCNT"]) || sectionCode;
      const pNo8 = featureProperty(feature, ["parcelNo8", "LANDNO8", "AA49"]) || parcelNo8(featureProperty(feature, ["parcelNumber", "LAND_NO"]));
      if (!townName || !sectionCode || !pNo8) { skipped += 1; continue; }
      const matchedTown = tainanCity.towns?.find(t => t.name === townName) || { code: townName, name: townName };
      const matchedSection = matchedTown.sections?.find(s => s.code === sectionCode || s.name === sectionName) || { code: sectionCode, name: sectionName };
      const singlePayload = { geojson: { type: "FeatureCollection", features: [feature] } };
      const res = addCadastreBookmark(tainanCity, matchedTown, matchedSection, pNo8, singlePayload, { silent: true, deferRender: true });
      if (res === "added") added += 1;
      else if (res === "exists") exists += 1;
      else skipped += 1;
    }
    if (added > 0) {
      cadastreLayerMasterVisible = true;
      saveCadastreBookmarks();
      renderCadastreBookmarks();
    }
    return { added, exists, skipped };
  }

  function bboxApiUrl() {
    return String(window.CADASTRE_TAINAN_BBOX_API_URL || "https://taipower-taiwan-map.vercel.app/api/tainan-bbox").trim();
  }

  function syncAreaLayerVisibility() {
    const map = getMap();
    if (!map) return;
    if (!cadastreLayerMasterVisible) {
      if (state.areaLayer && map.hasLayer(state.areaLayer)) map.removeLayer(state.areaLayer);
      if (state.areaLabelLayer && map.hasLayer(state.areaLabelLayer)) map.removeLayer(state.areaLabelLayer);
      return;
    }
    if (state.areaLayer && !map.hasLayer(state.areaLayer)) state.areaLayer.addTo(map);
    if (state.areaLabelLayer) {
      const zoom = map.getZoom();
      const minZoom = state.areaFeatures.length > AREA_LABEL_DENSE_COUNT ? AREA_LABEL_DENSE_ZOOM : AREA_LABEL_MIN_ZOOM;
      if (zoom >= minZoom) {
        if (!map.hasLayer(state.areaLabelLayer)) state.areaLabelLayer.addTo(map);
      } else if (map.hasLayer(state.areaLabelLayer)) {
        map.removeLayer(state.areaLabelLayer);
      }
    }
  }

  function clearAreaOverlay({ silent = false } = {}) {
    const map = getMap();
    if (map && state.areaLayer) {
      try { map.removeLayer(state.areaLayer); } catch {}
    }
    if (map && state.areaLabelLayer) {
      try { map.removeLayer(state.areaLabelLayer); } catch {}
    }
    state.areaLayer = null;
    state.areaLabelLayer = null;
    state.areaFeatures = [];
    state.areaLayerByIdx.clear();
    state.areaSelectedIdx.clear();
    state.areaMultiSelect = false;
    if (controls.bboxBadge) {
      controls.bboxBadge.hidden = true;
      controls.bboxBadge.textContent = "0 筆";
    }
    if (controls.bboxClearBtn) controls.bboxClearBtn.hidden = true;
    updateAreaMultiSelectUi();
    window.__notifyMapMarkersChanged?.();
    if (!silent) showToast("已清除區域整片地籍圖層（已收藏地籍不受影響）");
  }

  function areaParcelPopupHtml(feature, featureIdx) {
    const featureTown = featureProperty(feature, ["town", "TNAME"]) || "--";
    const sectionName = featureProperty(feature, ["sectionName", "SECNAME", "KCNT"]) || "--";
    const sectionCode = featureProperty(feature, ["section", "SECT", "AA48"]) || "--";
    const pNo8 = featureProperty(feature, ["parcelNo8", "LANDNO8", "AA49"]);
    const parcel = featureProperty(feature, ["parcelNumber", "LAND_NO"]) || (pNo8 ? formatParcel(pNo8) : "--");
    const area = featureProperty(feature, ["area", "AREA"]);
    const navUrl = googleNavigationUrl(featureMapCenter(feature));
    const actions = `<div class="v2-cadastre-popup-actions">${navUrl ? `<a class="popup-navigation-link" href="${navUrl}" target="_blank" rel="noopener">🗺️ 導航</a>` : ""}<button type="button" data-cadastre-area-retain="${featureIdx}" style="background:#fdf4ff;color:#86198f;border:1px solid #c026d3;border-radius:5px;min-height:28px;padding:4px 8px;font-weight:800;cursor:pointer;">⭐ 收藏此地號</button></div>`;
    return `<div class="v2-cadastre-popup"><strong>${escapeHtml(sectionName)} ${escapeHtml(parcel)} 地號</strong><br><span>${escapeHtml(featureTown)} · ${escapeHtml(sectionCode)}</span>${area ? `<br><span>面積：${escapeHtml(formatCadastreValue({ key: "AREA" }, area))} ㎡</span>` : ""}<details class="v2-cadastre-popup-details"><summary>詳細屬性</summary><dl class="v2-cadastre-detail-list">${detailRowsHtml(feature)}</dl></details>${actions}</div>`;
  }

  function renderAreaOverlay(collection) {
    const map = getMap();
    if (!map || !window.L) return 0;
    const features = (Array.isArray(collection?.features) ? collection.features : [])
      .filter(f => f?.geometry?.coordinates?.length);
    clearAreaOverlay({ silent: true });
    if (!features.length) return 0;

    const paneName = "cadastrePaneV2";
    if (!map.getPane(paneName)) map.createPane(paneName);
    map.getPane(paneName).style.zIndex = "450";
    map.getPane(paneName).style.pointerEvents = "auto";

    state.areaFeatures = features;
    cadastreLayerMasterVisible = true;

    const areaGroup = L.featureGroup();
    const labelGroup = L.layerGroup();

    features.forEach((feature, idx) => {
      const layer = L.geoJSON(feature, {
        pane: paneName,
        style: () => AREA_STYLE_DEFAULT,
        onEachFeature: (feat, lyr) => {
          lyr.bindPopup(() => areaParcelPopupHtml(feat, idx));
          lyr.on("mouseover", () => applyAreaLayerStyle(idx, true));
          lyr.on("mouseout", () => applyAreaLayerStyle(idx, false));
          lyr.on("popupopen", () => {
            if (state.areaMultiSelect) lyr.closePopup();
          });
          lyr.on("click", (ev) => {
            if (!state.areaMultiSelect) return;
            if (ev && window.L?.DomEvent?.stopPropagation) L.DomEvent.stopPropagation(ev);
            getMap()?.closePopup();
            if (state.areaSelectedIdx.has(idx)) {
              state.areaSelectedIdx.delete(idx);
            } else {
              if (state.areaSelectedIdx.size >= AREA_BATCH_BOOKMARK_MAX) {
                showToast(`單次多選上限為 ${AREA_BATCH_BOOKMARK_MAX} 筆，請先收藏已選地塊`, "dup");
                return;
              }
              state.areaSelectedIdx.add(idx);
            }
            applyAreaLayerStyle(idx, false);
            updateAreaMultiSelectUi();
          });
        },
      });
      layer.addTo(areaGroup);
      state.areaLayerByIdx.set(idx, layer);

      const pNo8 = featureProperty(feature, ["parcelNo8", "LANDNO8", "AA49"]);
      const labelText = featureProperty(feature, ["parcelNumber", "LAND_NO"]) || (pNo8 ? formatParcel(pNo8) : "");
      if (labelText) {
        const center = featureMapCenter(feature);
        if (center && Number.isFinite(center.lat) && Number.isFinite(center.lng)) {
          L.marker([center.lat, center.lng], {
            interactive: false,
            keyboard: false,
            pane: paneName,
            zIndexOffset: -50,
            icon: L.divIcon({
              className: "v2-cadastre-area-label-icon",
              html: `<span class="v2-cadastre-area-label">${escapeHtml(labelText)}</span>`,
              iconSize: [0, 0],
              iconAnchor: [0, 0],
            }),
          }).addTo(labelGroup);
        }
      }
    });

    state.areaLayer = areaGroup;
    state.areaLabelLayer = labelGroup;
    syncAreaLayerVisibility();

    if (controls.bboxBadge) {
      controls.bboxBadge.textContent = `${features.length} 筆`;
      controls.bboxBadge.hidden = false;
    }
    if (controls.bboxClearBtn) controls.bboxClearBtn.hidden = false;
    updateAreaMultiSelectUi();
    window.__notifyMapMarkersChanged?.();
    return features.length;
  }

  function createTimeoutSignal(ms) {
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      return { signal: AbortSignal.timeout(ms), cleanup: () => {} };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new DOMException("timeout", "TimeoutError")), ms);
    return { signal: ctrl.signal, cleanup: () => clearTimeout(timer) };
  }

  function translateCadastreError(err, fallbackMsg) {
    const name = String(err?.name || "");
    const raw = String(err?.message || "");
    if (name === "TimeoutError" || /timeout|timed?\s*out/i.test(raw)) {
      return fallbackMsg || "服務回應逾時，請稍後重試。";
    }
    if (name === "AbortError" || /aborted/i.test(raw)) {
      return "請求已取消或連線中斷，請稍後重試。";
    }
    if (/failed to fetch|networkerror|load failed/i.test(raw)) {
      return "網路連線失敗，請確認網路狀態後重試。";
    }
    return raw || fallbackMsg || "發生未知錯誤，請稍後重試。";
  }

  async function loadViewportTainanCadastre() {
    if (state.areaBusy) return;
    const map = getMap();
    if (!map || !window.L) {
      showToast("地圖尚未完成初始化", "error");
      return;
    }
    const center = map.getCenter();
    if (
      center.lng < TAINAN_BBOX_BOUNDS.minLng || center.lng > TAINAN_BBOX_BOUNDS.maxLng ||
      center.lat < TAINAN_BBOX_BOUNDS.minLat || center.lat > TAINAN_BBOX_BOUNDS.maxLat
    ) {
      const msg = "目前地圖中心不在臺南市範圍內（整片載入僅支援臺南市；外縣市請用「🇹🇼 全臺地籍」單筆查詢）。";
      setStatus(msg, { error: true });
      showToast("目前位置不在臺南市範圍內", "error");
      return;
    }

    const view = map.getBounds();
    const spanLng = view.getEast() - view.getWest();
    const spanLat = view.getNorth() - view.getSouth();
    let xmin, ymin, xmax, ymax;
    let autoNarrowed = false;
    if (spanLng > 0.008 || spanLat > 0.008) {
      autoNarrowed = true;
      const halfLng = 0.0018;
      const halfLat = 0.0016;
      xmin = center.lng - halfLng;
      xmax = center.lng + halfLng;
      ymin = center.lat - halfLat;
      ymax = center.lat + halfLat;
    } else {
      xmin = Math.max(TAINAN_BBOX_BOUNDS.minLng, view.getWest());
      xmax = Math.min(TAINAN_BBOX_BOUNDS.maxLng, view.getEast());
      ymin = Math.max(TAINAN_BBOX_BOUNDS.minLat, view.getSouth());
      ymax = Math.min(TAINAN_BBOX_BOUNDS.maxLat, view.getNorth());
    }
    const bboxParam = [xmin, ymin, xmax, ymax].map(n => n.toFixed(6)).join(",");

    state.areaBusy = true;
    const origText = controls.bboxLoadBtn?.textContent || "🗺️ 載入目前視野地籍";
    if (controls.bboxLoadBtn) {
      controls.bboxLoadBtn.disabled = true;
      controls.bboxLoadBtn.textContent = "⏳ 載入中…";
    }
    setStatus(autoNarrowed
      ? "視角較廣，正在載入地圖中心周邊約 350 公尺臺南地籍…"
      : "正在載入目前視野內的臺南地籍…");

    const areaTimeout = createTimeoutSignal(12000);
    try {
      const resp = await fetch(`${bboxApiUrl()}?bbox=${encodeURIComponent(bboxParam)}`, {
        signal: areaTimeout.signal,
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `區域地籍服務暫時無法回應（HTTP ${resp.status}）`);
      }
      const count = renderAreaOverlay(data.geojson);
      if (!count) {
        setStatus("此範圍內查無臺南地籍圖形。");
        showToast("此範圍內查無臺南地籍圖形", "dup");
        return;
      }
      if (autoNarrowed) {
        map.fitBounds([[ymin, xmin], [ymax, xmax]], { padding: [24, 24], maxZoom: 18 });
      }
      const truncNote = data.exceededTransferLimit ? "（範圍達單次上限，可再放大載入細節）" : "";
      const narrowNote = autoNarrowed ? "已自動縮小至中心周邊 350 公尺：" : "";
      setStatus(`已載入 ${count} 筆臺南地籍${truncNote}；點任一地塊即可查看屬性或單筆收藏。`);
      showToast(`${narrowNote}已載入 ${count} 筆臺南地籍（點地塊可收藏）`);
      if (window.matchMedia("(max-width: 768px)").matches) setPanelOpen(false);
    } catch (err) {
      const msg = translateCadastreError(err, "臺南地政圖台可能維護中（區域載入逾時），單筆查詢將自動備援改用全臺地籍。");
      setStatus(msg, { error: true });
      showToast(msg, "error");
    } finally {
      areaTimeout.cleanup();
      state.areaBusy = false;
      if (controls.bboxLoadBtn) {
        controls.bboxLoadBtn.disabled = false;
        controls.bboxLoadBtn.textContent = origText;
      }
    }
  }

  function adapterUrl() {
    return String(window.CADASTRE_ADAPTER_URL || window.CADASTRE_GAS_URL || "").trim();
  }

  function adapterMode() {
    return String(window.CADASTRE_ADAPTER_MODE || window.CADASTRE_GAS_MODE || "geojson").trim().toLowerCase() === "image"
      ? "image"
      : "geojson";
  }

  function tainanParcelApiUrl() {
    if (Object.prototype.hasOwnProperty.call(window, "CADASTRE_TAINAN_PARCEL_API_URL")) {
      return String(window.CADASTRE_TAINAN_PARCEL_API_URL || "").trim();
    }
    return "https://taipower-taiwan-map.vercel.app/api/tainan-parcel";
  }

  async function requestParcelTainanVercel(params) {
    const baseUrl = tainanParcelApiUrl();
    const url = new URL(baseUrl, window.location.href);
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
    });
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeoutId = controller ? window.setTimeout(() => controller.abort(), requestTimeoutMs) : null;
    try {
      const response = await fetch(url.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller?.signal,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.ok === false || payload?.error) {
        throw new Error(String(payload?.error || `臺南地籍服務暫時無法連線（HTTP ${response.status}）。`));
      }
      return payload;
    } catch (error) {
      if (error?.name === "AbortError" || error?.name === "TimeoutError") {
        throw new Error("臺南地籍查詢逾時（10 秒），可能正在維護中。");
      }
      throw error;
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    }
  }

  function requestParcelJsonp(params) {
    const baseUrl = adapterUrl();
    if (!baseUrl) throw new Error("尚未設定地籍查詢服務網址。" );
    return new Promise((resolve, reject) => {
      const callbackName = `__v2CadastreJsonp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      const script = document.createElement("script");
      let settled = false;
      const cleanup = () => {
        window.clearTimeout(timeoutId);
        script.remove();
        try { delete window[callbackName]; } catch { window[callbackName] = undefined; }
      };
      const settle = (handler, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        handler(value);
      };
      const timeoutId = window.setTimeout(() => {
        settle(reject, new Error("地籍查詢服務逾時，請稍後再試。原有設備圖層未受影響。"));
      }, requestTimeoutMs);
      window[callbackName] = payload => {
        if (payload?.ok === false || payload?.error) {
          settle(reject, new Error(String(payload?.error || "地籍查詢服務沒有回傳資料。")));
          return;
        }
        settle(resolve, payload);
      };
      try {
        const url = new URL(baseUrl, window.location.href);
        url.searchParams.set("action", adapterMode() === "image" ? "parcelImage" : "parcel");
        url.searchParams.set("callback", callbackName);
        Object.entries(params).forEach(([key, value]) => {
          if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
        });
        script.async = true;
        script.referrerPolicy = "no-referrer";
        script.onerror = () => settle(reject, new Error("地籍查詢服務無法連線，請稍後再試。"));
        script.src = url.toString();
        document.head.append(script);
      } catch (error) {
        settle(reject, error);
      }
    });
  }

  function requestParcel(params) {
    if (adapterMode() !== "image" && tainanParcelApiUrl()) {
      return requestParcelTainanVercel(params);
    }
    return requestParcelJsonp(params);
  }

  function taiwanApiUrl() {
    return String(window.CADASTRE_TAIWAN_API_URL || "https://taipower-taiwan-map.vercel.app/api/cadastre").trim();
  }

  function requestParcelTaiwanJsonp(params) {
    const baseUrl = taiwanApiUrl();
    if (!baseUrl) return Promise.reject(new Error("尚未設定全臺地籍查詢服務網址。"));
    return new Promise((resolve, reject) => {
      const callbackName = `__v2CadastreTwJsonp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      const script = document.createElement("script");
      let settled = false;
      const cleanup = () => {
        window.clearTimeout(timeoutId);
        script.remove();
        try { delete window[callbackName]; } catch { window[callbackName] = undefined; }
      };
      const settle = (handler, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        handler(value);
      };
      const timeoutId = window.setTimeout(() => {
        settle(reject, new Error("全臺地籍查詢逾時，請稍後再試。原有設備圖層未受影響。"));
      }, taiwanRequestTimeoutMs);
      window[callbackName] = payload => {
        if (payload?.ok === false || payload?.error) {
          settle(reject, new Error(String(payload?.error || "全臺地籍查詢服務沒有回傳資料。")));
          return;
        }
        settle(resolve, payload);
      };
      try {
        const url = new URL(baseUrl, window.location.href);
        url.searchParams.set("callback", callbackName);
        Object.entries(params).forEach(([key, value]) => {
          if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
        });
        script.async = true;
        script.referrerPolicy = "no-referrer";
        script.onerror = () => settle(reject, new Error("全臺地籍查詢服務無法連線，請稍後再試。"));
        script.src = url.toString();
        document.head.append(script);
      } catch (error) {
        settle(reject, error);
      }
    });
  }

  async function requestParcelTaiwan({ city, office, sect, number }) {
    const baseUrl = taiwanApiUrl();
    if (!baseUrl) throw new Error("尚未設定全臺地籍查詢服務網址。");
    const params = { city, office, sect, number };
    const url = new URL(baseUrl, window.location.href);
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
    });
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeoutId = controller ? window.setTimeout(() => controller.abort(), taiwanRequestTimeoutMs) : null;
    try {
      const response = await fetch(url.toString(), {
        headers: { Accept: "application/json" },
        signal: controller?.signal,
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok || payload?.ok === false || payload?.error) {
        throw new Error(String(payload?.error || `全臺地籍查詢失敗（HTTP ${response.status}）。`));
      }
      if (!payload) {
        throw new Error("全臺地籍查詢服務回傳格式異常。");
      }
      return payload;
    } catch (error) {
      if (error?.name === "AbortError") {
        throw new Error("全臺地籍查詢逾時，請稍後再試。原有設備圖層未受影響。");
      }
      if (error instanceof TypeError) {
        return requestParcelTaiwanJsonp(params);
      }
      throw error;
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    }
  }

  function imageLayers(payload) {
    const candidates = Array.isArray(payload?.imageLayers) ? payload.imageLayers : (Array.isArray(payload?.layers) ? payload.layers : []);
    return candidates.map(item => {
      const image = String(item?.image || item?.base64 || item?.IMG || "").replace(/\s+/g, "");
      const extent = (Array.isArray(item?.extent) ? item.extent : item?.EXT || []).slice(0, 4).map(Number);
      if (!image || extent.length !== 4 || !extent.every(Number.isFinite) || extent[2] <= extent[0] || extent[3] <= extent[1]) return null;
      return { image, mimeType: String(item?.mimeType || "image/png"), extent };
    }).filter(Boolean);
  }

  window.switchCadastrePopupTab = function(btn, tabName) {
    if (!btn) return;
    const root = btn.closest(".v2-cadastre-popup") || btn.closest(".v2-cadastre-summary-container");
    if (!root) return;
    root.querySelectorAll(".v2-cadastre-popup-tab-btn").forEach(b => {
      const active = b.getAttribute("data-tab") === tabName;
      b.classList.toggle("is-active", active);
    });
    root.querySelectorAll(".v2-cadastre-popup-tab-pane").forEach(p => {
      const active = p.getAttribute("data-tab-pane") === tabName;
      p.style.display = active ? "block" : "none";
    });
  };

  function extractTaiwanMeta(payload, section) {
    const area = payload?.area ?? payload?.ralid?.AA10 ?? "";
    const zone = payload?.zone || (payload?.ralid?.AA11 ? decodeBase64Utf8(payload.ralid.AA11) : "");
    const landUse = payload?.landUse || (payload?.ralid?.AA12 ? decodeBase64Utf8(payload.ralid.AA12) : "");
    const declaredVal = payload?.declaredValue ?? payload?.ralid?.AA16 ?? "";
    const declaredPrice = payload?.declaredPrice ?? payload?.ralid?.AA17 ?? "";
    const regDate = payload?.regDate ?? payload?.ralid?.AA05 ?? "";
    const officeStr = String(payload?.officeName || payload?.office || section?.office || "--").trim() || "--";
    let areaStr = "";
    if (area !== "" && area !== null && area !== undefined) {
      const a = Number(String(area).replace(/,/g, ""));
      if (Number.isFinite(a)) {
        const ping = (a * 0.3025).toFixed(1);
        areaStr = `${a.toLocaleString("zh-TW", { maximumFractionDigits: 2 })} ㎡ (約 ${ping} 坪)`;
      }
    }
    const zoningStr = [zone, landUse].filter(Boolean).join(" · ");
    const dateStr = regDate ? formatCadastreDate(regDate) : "";
    return {
      area,
      areaStr,
      zone,
      landUse,
      zoningStr,
      declaredVal,
      declaredPrice,
      regDate,
      dateStr,
      officeStr,
      ownerCategory: payload?.ownerCategory || "",
      userList: Array.isArray(payload?.userList) ? payload.userList : [],
      landUseHistory: Array.isArray(payload?.landUseHistory) ? payload.landUseHistory : [],
    };
  }

  function buildCadastreTabbedPopupHtml({
    city,
    town,
    section,
    number,
    officeStr,
    navUrl,
    areaStr,
    zoningStr,
    declaredVal,
    declaredPrice,
    dateStr,
    ownerCategory,
    userList,
    landUseHistory,
    isBookmark = false,
    bookmarkId = "",
  }) {
    let ownerDisplay = ownerCategory || "";
    if (!ownerDisplay && Array.isArray(userList) && userList.length > 0) {
      ownerDisplay = userList.map(u => u.type ? `${u.name || ""} (${u.type})` : (u.name || "")).filter(Boolean).join("、");
    }
    if (!ownerDisplay) ownerDisplay = "依政府規定隱匿個資或無登記";

    const historyItems = Array.isArray(landUseHistory) ? landUseHistory : [];
    const historyCount = historyItems.length;

    let historyTableHtml = "";
    if (historyCount > 0) {
      const rows = historyItems.map(item => `
        <tr>
          <td style="white-space:nowrap;font-weight:700;color:#0f766e;padding:4px 6px;border-bottom:1px solid #f1f5f9;text-align:center;">${escapeHtml(item.timeStr || (item.year ? item.year + "年" : "--"))}</td>
          <td style="padding:4px 6px;border-bottom:1px solid #f1f5f9;color:#334155;">${escapeHtml([item.code, item.name].filter(Boolean).join(" - "))}</td>
        </tr>
      `).join("");

      historyTableHtml = `
        <div style="max-height:165px;overflow-y:auto;border:1px solid #e2e8f0;border-radius:6px;background:#fff;margin-top:4px;-webkit-overflow-scrolling:touch;">
          <table style="width:100%;border-collapse:collapse;font-size:11px;line-height:1.4;">
            <thead>
              <tr style="background:#f8fafc;color:#475569;border-bottom:1px solid #cbd5e1;position:sticky;top:0;z-index:2;">
                <th style="padding:4px 6px;text-align:center;width:38%;">調查時間</th>
                <th style="padding:4px 6px;text-align:left;">土地利用現況</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <div style="font-size:10px;color:#94a3b8;margin-top:4px;line-height:1.3;">* 本表為單點現況調查成果，非土地使用管制。</div>
      `;
    } else {
      historyTableHtml = `
        <div style="text-align:center;padding:18px 8px;color:#94a3b8;font-size:12px;background:#f8fafc;border-radius:6px;border:1px dashed #cbd5e1;margin-top:4px;">
          查無歷年國土利用調查成果
        </div>
      `;
    }

    const cityLabel = typeof city === "string" ? city : (city?.name || "");
    const townLabel = typeof town === "string" ? town : (town?.name || "");
    const secName = section?.name || "";
    const secCode = section?.code || "";
    const officeBadge = officeStr && officeStr !== "--"
      ? `<span style="font-size:10px;color:#64748b;background:#f1f5f9;border:1px solid #e2e8f0;padding:1px 5px;border-radius:4px;white-space:nowrap;">${escapeHtml(officeStr.endsWith("所") ? officeStr : `${officeStr}所`)}</span>`
      : "";
    const actionsHtml = isBookmark
      ? `${navUrl ? `<a class="popup-navigation-link" href="${navUrl}" target="_blank" rel="noopener" style="flex:1;text-align:center;">🗺️ 導航</a>` : ""}<button type="button" data-cadastre-bookmark-hide="${escapeHtml(bookmarkId)}" style="flex:1;background:#f8fafc;color:#64748b;border:1px solid #cbd5e1;border-radius:5px;min-height:28px;padding:3px 6px;font-weight:800;font-size:12px;cursor:pointer;">🙈 隱藏</button><button type="button" data-cadastre-bookmark-remove="${escapeHtml(bookmarkId)}" style="flex:1;background:#fef2f2;color:#b91c1c;border:1px solid #fca5a5;border-radius:5px;min-height:28px;padding:3px 6px;font-weight:800;font-size:12px;cursor:pointer;">🗑️ 移除</button>`
      : `${navUrl ? `<a class="popup-navigation-link" href="${navUrl}" target="_blank" rel="noopener" style="flex:1;text-align:center;">🗺️ 導航</a>` : ""}<button type="button" data-cadastre-retain-popup style="flex:1;background:#ecfeff;color:#0f766e;border:1px solid #0f766e;border-radius:5px;min-height:28px;padding:3px 6px;font-weight:800;font-size:12px;cursor:pointer;">⭐ 收藏</button><button class="popup-clear-location-button" type="button" data-clear-cadastre-overlay style="flex:1;min-height:28px;padding:3px 6px;font-size:12px;">✕ 清除</button>`;

    const valNum = declaredVal !== "" && declaredVal !== null && declaredVal !== undefined ? Number(String(declaredVal).replace(/,/g, "")) : NaN;
    const priceNum = declaredPrice !== "" && declaredPrice !== null && declaredPrice !== undefined ? Number(String(declaredPrice).replace(/,/g, "")) : NaN;

    return `
      <div class="v2-cadastre-popup is-tabbed" style="line-height:1.5;">
        <div style="border-bottom:1px solid #e2e8f0;padding-bottom:6px;margin-bottom:6px;padding-right:20px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <strong style="font-size:14px;color:#0f766e;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(secName)} ${escapeHtml(formatParcel(number))} 地號</strong>
            ${officeBadge}
          </div>
          <div style="font-size:11px;color:#64748b;margin-top:2px;">
            ${escapeHtml(cityLabel)} ${escapeHtml(townLabel)} · 段代碼 ${escapeHtml(secCode)}
          </div>
        </div>

        <div class="v2-cadastre-popup-tabs">
          <button type="button" class="v2-cadastre-popup-tab-btn is-active" data-tab="info" onclick="window.switchCadastrePopupTab(this, 'info')">📋 土地資訊</button>
          <button type="button" class="v2-cadastre-popup-tab-btn" data-tab="landuse" onclick="window.switchCadastrePopupTab(this, 'landuse')">🌱 國土利用 ${historyCount > 0 ? `(${historyCount})` : ""}</button>
        </div>

        <div class="v2-cadastre-popup-tab-pane" data-tab-pane="info" style="display:block;">
          <div style="display:grid;gap:3px;font-size:12px;">
            ${areaStr ? `<div>📐 面積：<strong>${escapeHtml(areaStr)}</strong></div>` : ""}
            ${zoningStr ? `<div>🏛️ 分區：<strong>${escapeHtml(zoningStr)}</strong></div>` : ""}
            ${Number.isFinite(valNum) && valNum > 0 ? `<div>💰 現值：<strong>${valNum.toLocaleString("zh-TW")} 元/㎡</strong></div>` : ""}
            ${Number.isFinite(priceNum) && priceNum > 0 ? `<div>💵 地價：<strong>${priceNum.toLocaleString("zh-TW")} 元/㎡</strong></div>` : ""}
            ${dateStr ? `<div>📅 登記：<strong>${escapeHtml(dateStr)}</strong></div>` : ""}
            <div>👤 權利人：<strong style="color:#0f766e;">${escapeHtml(ownerDisplay)}</strong></div>
          </div>
        </div>

        <div class="v2-cadastre-popup-tab-pane" data-tab-pane="landuse" style="display:none;">
          <div style="font-size:11px;color:#64748b;">坐標點歷年現況調查結果：</div>
          ${historyTableHtml}
        </div>

        <div class="v2-cadastre-popup-actions" style="margin-top:8px;padding-top:6px;border-top:1px solid #f1f5f9;display:flex;gap:6px;">
          ${actionsHtml}
        </div>
      </div>
    `;
  }

  function showImageResult(layers, city, town, section, number, payload) {
    if (!controls.result) return;
    const extent = layers[0]?.extent || [];
    const extentText = extent.length === 4
      ? `${extent[0].toFixed(6)}, ${extent[1].toFixed(6)} ～ ${extent[2].toFixed(6)}, ${extent[3].toFixed(6)}`
      : "--";
    const center = extent.length === 4 ? { lat: (extent[1] + extent[3]) / 2, lng: (extent[0] + extent[2]) / 2 } : null;
    const navUrl = googleNavigationUrl(center);
    const meta = extractTaiwanMeta(payload, section);
    let ownerDisplay = meta.ownerCategory;
    if (!ownerDisplay && meta.userList.length > 0) {
      ownerDisplay = meta.userList.map(u => u.type ? `${u.name || ""} (${u.type})` : (u.name || "")).filter(Boolean).join("、");
    }
    if (!ownerDisplay) ownerDisplay = "依政府規定隱匿個資或無登記";

    const historyCount = meta.landUseHistory.length;
    const historyTableHtml = historyCount > 0
      ? `<div style="max-height:180px;overflow-y:auto;border:1px solid #e2e8f0;border-radius:6px;background:#fff;margin-top:6px;-webkit-overflow-scrolling:touch;">
          <table style="width:100%;border-collapse:collapse;font-size:11px;line-height:1.4;">
            <thead>
              <tr style="background:#f8fafc;color:#475569;border-bottom:1px solid #cbd5e1;position:sticky;top:0;z-index:2;">
                <th style="padding:4px 6px;text-align:center;width:35%;">調查時間</th>
                <th style="padding:4px 6px;text-align:left;">土地利用現況</th>
              </tr>
            </thead>
            <tbody>${meta.landUseHistory.map(item => `
              <tr>
                <td style="white-space:nowrap;font-weight:700;color:#0f766e;padding:4px 6px;border-bottom:1px solid #f1f5f9;text-align:center;">${escapeHtml(item.timeStr || (item.year ? item.year + "年" : "--"))}</td>
                <td style="padding:4px 6px;border-bottom:1px solid #f1f5f9;color:#334155;">${escapeHtml([item.code, item.name].filter(Boolean).join(" - "))}</td>
              </tr>`).join("")}</tbody>
          </table>
        </div>
        <div style="font-size:10px;color:#94a3b8;margin-top:4px;line-height:1.3;">* 本表為單點現況調查成果，非土地使用管制。</div>`
      : `<div style="text-align:center;padding:18px 8px;color:#94a3b8;font-size:12px;background:#f8fafc;border-radius:6px;border:1px dashed #cbd5e1;margin-top:6px;">查無歷年國土利用調查成果</div>`;

    const valNum = meta.declaredVal !== "" && meta.declaredVal !== null && meta.declaredVal !== undefined ? Number(String(meta.declaredVal).replace(/,/g, "")) : NaN;
    const priceNum = meta.declaredPrice !== "" && meta.declaredPrice !== null && meta.declaredPrice !== undefined ? Number(String(meta.declaredPrice).replace(/,/g, "")) : NaN;

    controls.result.innerHTML = `
      <div class="v2-cadastre-summary-container">
        <strong>已套繪：${escapeHtml(section.name)} ${escapeHtml(formatParcel(number))} 地號</strong>
        <span style="display:block;font-size:11px;color:#64748b;margin-top:2px;">國土測繪圖資已定位套繪。點擊地圖上的框線或下方按鈕可導航或收藏。</span>

        <div class="v2-cadastre-popup-tabs" style="margin:8px 0 6px 0;">
          <button type="button" class="v2-cadastre-popup-tab-btn is-active" data-tab="info" onclick="window.switchCadastrePopupTab(this, 'info')">📋 土地資訊</button>
          <button type="button" class="v2-cadastre-popup-tab-btn" data-tab="landuse" onclick="window.switchCadastrePopupTab(this, 'landuse')">🌱 國土利用 ${historyCount > 0 ? `(${historyCount})` : ""}</button>
        </div>

        <div class="v2-cadastre-popup-tab-pane" data-tab-pane="info" style="display:block;">
          <dl>
            <dt>縣市</dt><dd>${escapeHtml(city?.name || "臺南市")}</dd>
            <dt>行政區</dt><dd>${escapeHtml(town.name)}</dd>
            <dt>地段</dt><dd>${escapeHtml(section.name)}（${escapeHtml(section.code)}）</dd>
            <dt>事務所</dt><dd>${escapeHtml(meta.officeStr)}</dd>
            <dt>地號</dt><dd>${escapeHtml(formatParcel(number))}</dd>
            ${meta.areaStr ? `<dt>面積</dt><dd>${escapeHtml(meta.areaStr)}</dd>` : ""}
            ${meta.zoningStr ? `<dt>使用分區</dt><dd>${escapeHtml(meta.zoningStr)}</dd>` : ""}
            ${Number.isFinite(valNum) && valNum > 0 ? `<dt>公告現值</dt><dd>${valNum.toLocaleString("zh-TW")} 元/㎡</dd>` : ""}
            ${Number.isFinite(priceNum) && priceNum > 0 ? `<dt>申報地價</dt><dd>${priceNum.toLocaleString("zh-TW")} 元/㎡</dd>` : ""}
            ${meta.dateStr ? `<dt>登記日期</dt><dd>${escapeHtml(meta.dateStr)}</dd>` : ""}
            <dt>權利人</dt><dd style="font-weight:700;color:#0f766e;">${escapeHtml(ownerDisplay)}</dd>
            <dt>經緯度範圍</dt><dd class="v2-cadastre-extent">${escapeHtml(extentText)}</dd>
          </dl>
        </div>

        <div class="v2-cadastre-popup-tab-pane" data-tab-pane="landuse" style="display:none;">
          <div style="font-size:11px;color:#64748b;margin-bottom:4px;">坐標點歷年現況調查結果：</div>
          ${historyTableHtml}
        </div>

        <div class="v2-cadastre-result-actions" style="display:flex;gap:8px;margin-top:8px;">
          ${navUrl ? `<a class="v2-cadastre-action" href="${navUrl}" target="_blank" rel="noopener" style="flex:1;text-decoration:none;font-size:12px;min-height:34px;display:flex;align-items:center;justify-content:center;">🗺️ 導航</a>` : ""}
          <button type="button" class="v2-cadastre-action is-secondary" data-cadastre-retain style="flex:1;font-size:12px;min-height:34px;cursor:pointer;">⭐ 收藏</button>
        </div>
      </div>
    `;
    controls.result.hidden = false;
  }

  function drawImageOverlay(payload, town, section, number, city = state.city) {
    const map = getMap();
    if (!map || !window.L) throw new Error("地圖尚未完成初始化。");
    const layers = imageLayers(payload);
    if (!layers.length) throw new Error("國土測繪服務未回傳可套繪的圖片圖層。");
    clearOverlay({ keepStatus: true });
    const paneName = "cadastrePaneV2";
    if (!map.getPane(paneName)) {
      map.createPane(paneName);
    }
    map.getPane(paneName).style.zIndex = "450";
    map.getPane(paneName).style.pointerEvents = "auto";
    const meta = extractTaiwanMeta(payload, section);
    const group = L.featureGroup();
    const bounds = L.latLngBounds([]);
    layers.forEach(layer => {
      const [west, south, east, north] = layer.extent;
      const imageBounds = [[south, west], [north, east]];
      const source = layer.image.startsWith("data:") ? layer.image : `data:${layer.mimeType};base64,${layer.image}`;
      L.imageOverlay(source, imageBounds, { pane: paneName, opacity: 0.88, interactive: false }).addTo(group);
      bounds.extend(L.latLngBounds(imageBounds));
      const center = { lat: (south + north) / 2, lng: (west + east) / 2 };
      const navUrl = googleNavigationUrl(center);
      const popupHtml = buildCadastreTabbedPopupHtml({
        city,
        town,
        section,
        number,
        officeStr: meta.officeStr,
        navUrl,
        areaStr: meta.areaStr,
        zoningStr: meta.zoningStr,
        declaredVal: meta.declaredVal,
        declaredPrice: meta.declaredPrice,
        dateStr: meta.dateStr,
        ownerCategory: meta.ownerCategory,
        userList: meta.userList,
        landUseHistory: meta.landUseHistory,
      });
      const rect = L.rectangle(imageBounds, {
        pane: paneName,
        color: "#b45309",
        weight: 2,
        fillColor: "#f59e0b",
        fillOpacity: 0.08,
        interactive: true,
      });
      rect.bindPopup(popupHtml);
      rect.addTo(group);
    });
    cadastreLayerMasterVisible = true;
    group.addTo(map);
    state.overlayLayer = group;
    currentCadastreData = { city, town, section, number, payload, source: "taiwan" };
    currentCadastrePayload = payload;
    showImageResult(layers, city, town, section, number, payload);
    window.__notifyMapMarkersChanged?.();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 19 });
      const openTargetPopup = () => {
        if (state.overlayLayer !== group || !map.hasLayer(group)) return;
        const rectLayer = group.getLayers().find(l => typeof l.getPopup === "function" && l.getPopup());
        if (rectLayer && !rectLayer.isPopupOpen?.()) rectLayer.openPopup();
      };
      map.once("moveend", openTargetPopup);
      window.setTimeout(openTargetPopup, 450);
    }
  }

  function geoJsonCollection(payload) {
    if (payload?.type === "FeatureCollection" && Array.isArray(payload.features)) return payload;
    if (payload?.geojson?.type === "FeatureCollection" && Array.isArray(payload.geojson.features)) return payload.geojson;
    throw new Error("地籍查詢服務未回傳可套繪的 GeoJSON。" );
  }

  function featureProperty(feature, names) {
    const properties = feature?.properties || {};
    for (const name of names) {
      const value = properties[name];
      if (value !== undefined && value !== null && value !== "") return String(value);
    }
    return "";
  }

  // Keep the official field codes so the result card can show the same
  // attributes as the government map, while still accepting the normalized
  // names returned by older GAS deployments.
  const CADASTRE_DETAIL_FIELDS = [
    { key: "TNAME", label: "鄉鎮名", aliases: ["TNAME", "town"] },
    { key: "SECT", label: "地段號", aliases: ["SECT", "section"] },
    { key: "SECNAME", label: "地段名", aliases: ["SECNAME", "sectionName"] },
    { key: "LANDNO8", label: "地號", aliases: ["LANDNO8", "parcelNo8"] },
    { key: "LAND_NO", label: "地號(母子號)", aliases: ["LAND_NO", "parcelNumber"] },
    { key: "AREA", label: "面積", aliases: ["AREA", "area"] },
    { key: "AA05", label: "登記日期", aliases: ["AA05", "registrationDate"] },
    { key: "AA06", label: "登記原因", aliases: ["AA06", "landUse"] },
    { key: "AA08", label: "地目", aliases: ["AA08", "landCategory"] },
    { key: "AA11", label: "使用分區", aliases: ["AA11", "useZone"] },
    { key: "AA12", label: "使用地類別", aliases: ["AA12", "landClass"] },
    { key: "BB09", label: "所有權人", aliases: ["BB09", "owner"] },
    { key: "Mng", label: "管理者", aliases: ["Mng", "manager"] },
    { key: "BBType", label: "所有權類別", aliases: ["BBType", "ownershipType"] },
    { key: "OBJECTID", label: "地籍編號", aliases: ["OBJECTID"] },
    { key: "LANDCODE", label: "地所代碼", aliases: ["LANDCODE"] },
    { key: "AA16", label: "公告現值", aliases: ["AA16", "publicLandValue"] },
    { key: "AA17", label: "公告地價", aliases: ["AA17", "publicLandPrice"] },
    { key: "TEMP_", label: "分段分幅名", aliases: ["TEMP_", "mapSheet"] },
  ];

  function formatCadastreDate(value) {
    const text = String(value || "").trim();
    const digits = text.replace(/\D/g, "");
    if (/^\d{7}$/.test(digits)) {
      return `${digits.slice(0, 3)}年${digits.slice(3, 5)}月${digits.slice(5, 7)}日`;
    }
    if (/^0\d{7}$/.test(digits)) {
      return `${digits.slice(1, 4)}年${digits.slice(4, 6)}月${digits.slice(6, 8)}日`;
    }
    return text;
  }

  function formatCadastreValue(field, value) {
    const text = String(value ?? "").trim();
    if (!text) return "-";
    if (field.key === "AA05") return formatCadastreDate(text);
    if (["AREA", "AA16", "AA17"].includes(field.key)) {
      const number = Number(text.replace(/,/g, ""));
      if (Number.isFinite(number)) {
        return number.toLocaleString("zh-TW", { maximumFractionDigits: 2 });
      }
    }
    return text;
  }

  function detailRowsHtml(feature) {
    return CADASTRE_DETAIL_FIELDS.map(field => {
      const value = featureProperty(feature, field.aliases);
      return `<dt>${escapeHtml(field.label)}</dt><dd>${escapeHtml(formatCadastreValue(field, value))}</dd>`;
    }).join("");
  }

  function parcelResolution(payload) {
    return payload?.geojson?.meta?.resolution || payload?.meta?.resolution || null;
  }

  function resolutionText(resolution) {
    if (resolution?.type === "resurvey") return "此筆已由重測前地號轉為目前地號。";
    if (resolution?.type === "merge") return "此筆已由合併前地號轉為目前地號。";
    return "";
  }

  function parcelPopupHtml(feature, town, section, number, resolution) {
    const featureTown = featureProperty(feature, ["town", "TNAME"]) || town?.name || "--";
    const sectionName = featureProperty(feature, ["sectionName", "SECNAME", "KCNT"]) || section?.name || "--";
    const sectionCode = featureProperty(feature, ["section", "SECT", "AA48"]) || section?.code || "--";
    const parcelNo8 = featureProperty(feature, ["parcelNo8", "LANDNO8", "AA49"]);
    const parcel = featureProperty(feature, ["parcelNumber", "LAND_NO"])
      || (parcelNo8 ? formatParcel(parcelNo8) : formatParcel(number));
    const area = featureProperty(feature, ["area", "AREA"]);
    const evolution = resolutionText(resolution);
    const navigationUrl = googleNavigationUrl(featureMapCenter(feature));
    const actions = `<div class="v2-cadastre-popup-actions">${navigationUrl ? `<a class="popup-navigation-link" href="${navigationUrl}" target="_blank" rel="noopener">🗺️ 導航</a>` : ""}<button type="button" data-cadastre-retain-popup style="background:#ecfeff;color:#0f766e;border:1px solid #0f766e;border-radius:5px;min-height:28px;padding:4px 8px;font-weight:800;cursor:pointer;">⭐ 收藏</button><button class="popup-clear-location-button" type="button" data-clear-cadastre-overlay>✕ 清除</button></div>`;
    return `<div class="v2-cadastre-popup"><strong>${escapeHtml(sectionName)} ${escapeHtml(parcel)} 地號</strong><br><span>${escapeHtml(featureTown)} · ${escapeHtml(sectionCode)}</span>${evolution ? `<br><span class="v2-cadastre-popup-evolution">↳ ${escapeHtml(evolution)}</span>` : ""}${area ? `<br><span>面積：${escapeHtml(formatCadastreValue({ key: "AREA" }, area))}</span>` : ""}<details class="v2-cadastre-popup-details"><summary>詳細屬性</summary><dl class="v2-cadastre-detail-list">${detailRowsHtml(feature)}</dl></details>${actions}</div>`;
  }

  function showGeoJsonResult(feature, town, section, number, resolution) {
    if (!controls.result) return;
    const featureTown = featureProperty(feature, ["town", "TNAME"]) || town?.name || "--";
    const sectionName = featureProperty(feature, ["sectionName", "SECNAME", "KCNT"]) || section?.name || "--";
    const sectionCode = featureProperty(feature, ["section", "SECT", "AA48"]) || section?.code || "--";
    const parcelNo8 = featureProperty(feature, ["parcelNo8", "LANDNO8", "AA49"]);
    const parcel = featureProperty(feature, ["parcelNumber", "LAND_NO"])
      || (parcelNo8 ? formatParcel(parcelNo8) : formatParcel(number));
    const area = featureProperty(feature, ["area", "AREA"]);
    const landUse = featureProperty(feature, ["landUse", "LUSE", "AA06"]);
    const evolution = resolutionText(resolution);
    const navUrl = googleNavigationUrl(featureMapCenter(feature));
    controls.result.innerHTML = `<strong>已套繪：${escapeHtml(sectionName)} ${escapeHtml(parcel)} 地號</strong><span>${evolution ? escapeHtml(evolution) : "地籍範圍已顯示在目前地圖上，可於下方或地圖彈窗按「⭐ 收藏」保留。"}</span><dl class="v2-cadastre-summary"><dt>縣市</dt><dd>臺南市</dd><dt>鄉鎮市區</dt><dd>${escapeHtml(featureTown)}</dd><dt>地段</dt><dd>${escapeHtml(sectionName)}（${escapeHtml(sectionCode)}）</dd><dt>地號</dt><dd>${escapeHtml(parcel)}${parcelNo8 ? `（${escapeHtml(parcelNo8)}）` : ""}</dd>${evolution ? `<dt>資料演進</dt><dd>${escapeHtml(evolution)}</dd>` : ""}${area ? `<dt>面積</dt><dd>${escapeHtml(formatCadastreValue({ key: "AREA" }, area))}</dd>` : ""}${landUse ? `<dt>登記原因</dt><dd>${escapeHtml(landUse)}</dd>` : ""}</dl><details class="v2-cadastre-details" open><summary>完整地籍屬性</summary><dl class="v2-cadastre-detail-list">${detailRowsHtml(feature)}</dl></details><div class="v2-cadastre-result-actions" style="display:flex;gap:8px;margin-top:8px;">${navUrl ? `<a class="v2-cadastre-action" href="${navUrl}" target="_blank" rel="noopener" style="flex:1;text-decoration:none;font-size:12px;min-height:34px;display:flex;align-items:center;justify-content:center;">🗺️ 導航</a>` : ""}<button type="button" class="v2-cadastre-action is-secondary" data-cadastre-retain style="flex:1;font-size:12px;min-height:34px;cursor:pointer;">⭐ 收藏</button></div>`;
    controls.result.hidden = false;
    currentCadastreData = { city: state.city, town, section, number, feature, resolution, source: "tainan" };
  }

  function drawGeoJsonOverlay(payload, town, section, number) {
    const map = getMap();
    if (!map || !window.L) throw new Error("地圖尚未完成初始化。" );
    const collection = geoJsonCollection(payload);
    const resolution = parcelResolution(payload);
    const features = collection.features.filter(feature => feature?.geometry?.coordinates?.length);
    if (!features.length) throw new Error("查無這筆地號的地籍圖形。" );
    clearOverlay({ keepStatus: true });
    const paneName = "cadastrePaneV2";
    if (!map.getPane(paneName)) map.createPane(paneName);
    map.getPane(paneName).style.zIndex = "450";
    map.getPane(paneName).style.pointerEvents = "auto";
    cadastreLayerMasterVisible = true;
    state.overlayLayer = L.geoJSON({ type: "FeatureCollection", features }, {
      pane: paneName,
      style: {
        color: "#b45309",
        fillColor: "#fbbf24",
        fillOpacity: 0.28,
        weight: 3,
      },
      onEachFeature: (feature, layer) => layer.bindPopup(parcelPopupHtml(feature, town, section, number, resolution)),
    }).addTo(map);
    const bounds = state.overlayLayer.getBounds();
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [32, 32], maxZoom: 20 });
    showGeoJsonResult(features[0], town, section, number, resolution);
    currentCadastrePayload = payload;
    window.__notifyMapMarkersChanged?.();
    const firstFeatureLayer = state.overlayLayer.getLayers()[0];
    window.setTimeout(() => firstFeatureLayer?.openPopup(), 350);
  }

  function drawParcelOverlay(payload, town, section, number, city = state.city) {
    if (state.source === "taiwan" || adapterMode() === "image" || payload?.type === "imageLayers" || Array.isArray(payload?.imageLayers) || Array.isArray(payload?.layers)) {
      drawImageOverlay(payload, town, section, number, city);
      return;
    }
    drawGeoJsonOverlay(payload, town, section, number);
  }

  async function submit(event) {
    event.preventDefault();
    setFallbackVisible(false);
    const city = state.source === "taiwan" ? (getCityByCode(controls.city?.value) || state.city) : (getTainanCity() || state.city);
    const town = selectedTown();
    const section = selectedSection(town);
    const number = parcelNo8(controls.parcel?.value);
    if (!city) {
      setStatus("地籍下拉清單尚未載入，請稍後再試。", { error: true });
      return;
    }
    if (!town) {
      setStatus("請選擇鄉鎮市區。", { error: true });
      controls.town?.focus();
      return;
    }
    if (!section) {
      setStatus("請輸入關鍵字並選擇地段。", { error: true });
      controls.sectionSearch?.focus();
      return;
    }
    if (!number) {
      setStatus("請輸入地號，例如 10、10-1 或 00000010。", { error: true });
      controls.parcel?.focus();
      return;
    }
    if (state.source === "taiwan") {
      if (!section.office) {
        setStatus("此地段缺少地政事務所代碼，無法以全臺地籍查詢，請改用其他地段或切換至臺南地籍。", { error: true });
        return;
      }
      const requestSequence = ++state.requestSequence;
      clearOverlay({ keepStatus: true });
      setBusy(true);
      setStatus("查詢全臺地籍圖資並套繪中…", { loading: true });
      try {
        const payload = await requestParcelTaiwan({
          city: city.code,
          office: section.office,
          sect: section.code,
          number,
        });
        if (requestSequence !== state.requestSequence) return;
        drawImageOverlay(payload, town, section, number, city);
        setStatus("已完成全臺地籍圖資套繪。");
        setPanelOpen(false);
      } catch (error) {
        if (requestSequence !== state.requestSequence) return;
        setStatus(String(error?.message || "全臺地籍查詢失敗。"), { error: true });
      } finally {
        if (requestSequence === state.requestSequence) setBusy(false);
      }
      return;
    }
    const requestSequence = ++state.requestSequence;
    clearOverlay({ keepStatus: true });
    setBusy(true);
    const imageMode = adapterMode() === "image";
    setStatus(imageMode ? "查詢地籍圖片並套繪中…" : "查詢地籍範圍並套繪中…", { loading: true });
    const earlyFallbackTimer = (!imageMode && section.office)
      ? window.setTimeout(() => {
          if (requestSequence !== state.requestSequence) return;
          setFallbackVisible(true);
          setStatus("臺南地籍回應較慢，可先點下方改用全臺地籍，或等待自動備援…", { loading: true });
        }, tainanEarlyFallbackMs)
      : null;
    try {
      const payload = await requestParcel({
        city: city.code,
        cityName: city.name,
        town: town.name,
        townCode: town.code,
        sectionCode: section.code,
        sectionName: section.name,
        number,
      });
      if (requestSequence !== state.requestSequence) return;
      if (earlyFallbackTimer !== null) window.clearTimeout(earlyFallbackTimer);
      setFallbackVisible(false);
      drawParcelOverlay(payload, town, section, number, city);
      const resolution = parcelResolution(payload);
      setStatus(imageMode
        ? "已完成國土測繪圖片套繪。"
        : (resolution?.type === "resurvey" ? "已完成重測後地籍面套繪。" : "已完成地籍範圍套繪。"));
      setPanelOpen(false);
    } catch (error) {
      if (earlyFallbackTimer !== null) window.clearTimeout(earlyFallbackTimer);
      if (requestSequence !== state.requestSequence) return;
      if (section.office) {
        setFallbackVisible(false);
        setStatus("臺南地籍暫時無法連線，已自動改用「🇹🇼 全臺地籍」查詢中…", { loading: true });
        try {
          const twPayload = await requestParcelTaiwan({
            city: city.code,
            office: section.office,
            sect: section.code,
            number,
          });
          if (requestSequence !== state.requestSequence) return;
          drawImageOverlay(twPayload, town, section, number, city);
          setStatus("臺南地籍暫時無法連線，已自動改用「🇹🇼 全臺地籍」完成套繪。");
          showToast("臺南地籍暫時異常，已自動改用全臺地籍套繪");
          setPanelOpen(false);
          return;
        } catch (twErr) {
          if (requestSequence !== state.requestSequence) return;
          setStatus(String(twErr?.message || error?.message || "地籍查詢失敗。"), { error: true });
          setFallbackVisible(true);
          return;
        }
      }
      setStatus(String(error?.message || "地籍查詢失敗。"), { error: true });
    } finally {
      if (earlyFallbackTimer !== null) window.clearTimeout(earlyFallbackTimer);
      if (requestSequence === state.requestSequence) setBusy(false);
    }
  }

  function renderCadastreBookmarks() {
    const list = document.getElementById("v2CadastreBookmarks");
    const countEl = document.getElementById("v2CadastreCount");
    const countEl2 = document.getElementById("v2CadastreBookmarksCount");
    const toggleBtn = document.getElementById("v2CadastreBookmarksToggle");
    const deleteBtn = document.getElementById("v2CadastreBookmarksDelete");
    const selectAllCb = document.getElementById("v2CadastreSelectAll");
    if (!list) return;
    if (countEl) countEl.textContent = String(cadastreBookmarks.length);
    if (countEl2) countEl2.textContent = String(cadastreBookmarks.length);
    if (toggleBtn) {
      const allVisible = cadastreBookmarks.length && cadastreBookmarks.every(b => b.visible !== false);
      toggleBtn.textContent = allVisible ? "👁️ 全部隱藏" : "🙈 全部顯示";
    }
    if (deleteBtn) deleteBtn.disabled = cadastreSelectedIds.size === 0;
    if (selectAllCb) selectAllCb.checked = cadastreSelectedIds.size > 0 && cadastreSelectedIds.size === cadastreBookmarks.length;
    if (!cadastreBookmarks.length) {
      list.innerHTML = '<p style="color:#999;font-size:12px;padding:12px;text-align:center;">尚無收藏，查詢後按「收藏」即可加入</p>';
      updateCadastreBookmarkLayers();
      return;
    }
    list.innerHTML = cadastreBookmarks.map(b => {
      const showCityPrefix = b.cityName && b.cityName !== "臺南市" && b.cityName !== "台南市";
      const fullTitle = `${showCityPrefix ? `${b.cityName} ` : ""}${b.town} ${b.sectionName} ${formatParcel(b.number)}`;
      const hidden = b.visible === false;
      return `
      <div class="v2-bookmark-item${hidden ? " is-hidden" : ""}" data-id="${escapeHtml(b.id)}">
        <div class="v2-bookmark-item-head">
          <span class="v2-bookmark-item-label"><input type="checkbox" data-cadastre-check="${escapeHtml(b.id)}" ${cadastreSelectedIds.has(b.id)?"checked":""}> <span class="v2-bookmark-item-title" title="${escapeHtml(fullTitle)}">${escapeHtml(fullTitle)}</span></span>
          <div class="v2-bookmark-item-actions">
            <button type="button" data-cadastre-action="toggle" data-id="${escapeHtml(b.id)}" title="${hidden ? "顯示" : "隱藏"}" aria-label="${hidden ? "顯示" : "隱藏"}">${hidden ? "🙈" : "👁️"}</button>
            <button type="button" data-cadastre-action="remove" data-id="${escapeHtml(b.id)}" title="刪除" aria-label="刪除">🗑️</button>
          </div>
        </div>
      </div>
    `;}).join("");
    updateCadastreBookmarkLayers();
  }
  function updateCadastreBookmarkLayers() {
    const map = getMap();
    if (!map || !window.L) return;
    // Clear existing
    for (const layer of cadastreBookmarkLayers.values()) {
      if (map.hasLayer(layer)) map.removeLayer(layer);
    }
    cadastreBookmarkLayers.clear();
    if (!cadastreLayerMasterVisible) {
      if (state.overlayLayer && map.hasLayer(state.overlayLayer)) map.removeLayer(state.overlayLayer);
      syncAreaLayerVisibility();
      window.__notifyMapMarkersChanged?.();
      return;
    }
    if (state.overlayLayer && !map.hasLayer(state.overlayLayer)) {
      state.overlayLayer.addTo(map);
    }
    syncAreaLayerVisibility();
    const paneName = "cadastrePaneV2";
    if (!map.getPane(paneName)) { map.createPane(paneName); map.getPane(paneName).style.zIndex = "450"; map.getPane(paneName).style.pointerEvents = "auto"; }
    cadastreBookmarks.forEach(b => {
      if (b.visible === false) return;
      if (Array.isArray(b.imageLayers) && b.imageLayers.length) {
        try {
          const group = L.featureGroup();
          b.imageLayers.forEach(lyr => {
            if (!Array.isArray(lyr?.extent) || lyr.extent.length !== 4 || !lyr.image) return;
            const [west, south, east, north] = lyr.extent.map(Number);
            if (![west, south, east, north].every(Number.isFinite)) return;
            const bounds = [[south, west], [north, east]];
            const source = String(lyr.image).startsWith("data:") ? lyr.image : `data:${lyr.mimeType || "image/png"};base64,${lyr.image}`;
            L.imageOverlay(source, bounds, { pane: paneName, opacity: 0.85, interactive: false }).addTo(group);
            const center = { lat: (south + north) / 2, lng: (west + east) / 2 };
            const navUrl = googleNavigationUrl(center);
            const meta = extractTaiwanMeta(b, { office: b.office });
            const rect = L.rectangle(bounds, {
              pane: paneName,
              color: "#b45309",
              fillColor: "#f59e0b",
              fillOpacity: 0.08,
              weight: 2,
              interactive: true,
            });
            rect.bindPopup(buildCadastreTabbedPopupHtml({
              city: b.cityName || b.city || "臺南市",
              town: b.town || "",
              section: { name: b.sectionName || "", code: b.section || "", office: b.office || "" },
              number: b.number,
              officeStr: meta.officeStr,
              navUrl,
              areaStr: meta.areaStr,
              zoningStr: meta.zoningStr,
              declaredVal: meta.declaredVal,
              declaredPrice: meta.declaredPrice,
              dateStr: meta.dateStr,
              ownerCategory: meta.ownerCategory,
              userList: meta.userList,
              landUseHistory: meta.landUseHistory,
              isBookmark: true,
              bookmarkId: b.id,
            }));
            rect.addTo(group);
          });
          if (group.getLayers().length) {
            group.addTo(map);
            cadastreBookmarkLayers.set(b.id, group);
          }
        } catch {}
        return;
      }
      if (!b.geojson) return;
      try {
        const feature = b.geojson.features?.[0];
        const center = feature ? featureMapCenter(feature) : null;
        const navUrl = center ? googleNavigationUrl(center) : "";
        const navBtn = navUrl ? `<a class="popup-navigation-link" href="${navUrl}" target="_blank" rel="noopener">🗺️ 導航</a>` : "";
        const detailHtml = feature ? `<details class="v2-cadastre-popup-details"><summary>詳細屬性</summary><dl class="v2-cadastre-detail-list">${detailRowsHtml(feature)}</dl></details>` : "";
        const layer = L.geoJSON(b.geojson, {
          pane: paneName,
          style: { color: "#b45309", fillColor: "#fbbf24", fillOpacity: 0.28, weight: 2 },
          onEachFeature: (feat, lyr) => lyr.bindPopup(`<div class="v2-cadastre-popup"><strong>${escapeHtml(b.sectionName)} ${escapeHtml(formatParcel(b.number))}</strong><br>${escapeHtml(b.town)} · ${escapeHtml(b.section)}${feature ? `<br><span>面積：${escapeHtml(formatCadastreValue({ key: "AREA" }, featureProperty(feature, ["area", "AREA"])) )}</span>` : ""}${detailHtml}<div class="v2-cadastre-popup-actions" style="margin-top:8px;">${navBtn}<button type="button" data-cadastre-bookmark-hide="${escapeHtml(b.id)}" style="background:#f8fafc;color:#64748b;border:1px solid #cbd5e1;border-radius:5px;min-height:28px;padding:4px 8px;font-weight:800;cursor:pointer;">🙈 隱藏</button><button type="button" data-cadastre-bookmark-remove="${escapeHtml(b.id)}" style="background:#fef2f2;color:#b91c1c;border:1px solid #fca5a5;border-radius:5px;min-height:28px;padding:4px 8px;font-weight:800;cursor:pointer;">🗑️ 移除</button></div></div>`)
        }).addTo(map);
        cadastreBookmarkLayers.set(b.id, layer);
      } catch {}
    });
    window.__notifyMapMarkersChanged?.();
  }
  function addCadastreBookmark(city, town, section, number, payload, options = {}) {
    const silent = Boolean(options.silent);
    const deferRender = Boolean(options.deferRender);
    try {
      const cityCode = city?.code || fixedCityCode;
      const cityName = city?.name || "臺南市";
      const exists = cadastreBookmarks.some(b => (b.cityCode || fixedCityCode) === cityCode && b.townCode === town.code && b.section === section.code && b.number === number);
      if (exists) {
        if (!silent) showToast(`已收藏過 ${section.name} ${formatParcel(number)}`, "dup");
        return "exists";
      }
      const id = `${cityCode}_${town.code}_${section.code}_${number}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const layers = imageLayers(payload);
      if (layers.length) {
        const meta = extractTaiwanMeta(payload, section);
        cadastreBookmarks.push({
          id,
          city: cityName,
          cityName,
          cityCode,
          town: town.name,
          townCode: town.code,
          section: section.code,
          sectionName: section.name,
          office: meta.officeStr !== "--" ? meta.officeStr : (section.office || ""),
          number,
          area: meta.area,
          zone: meta.zone,
          landUse: meta.landUse,
          declaredValue: meta.declaredVal,
          declaredPrice: meta.declaredPrice,
          regDate: meta.regDate,
          ownerCategory: meta.ownerCategory,
          userList: meta.userList,
          landUseHistory: meta.landUseHistory,
          imageLayers: layers,
          visible: true,
          createdAt: new Date().toISOString(),
        });
      } else {
        const geojson = geoJsonCollection(payload);
        cadastreBookmarks.push({
          id,
          cityName,
          cityCode,
          town: town.name,
          townCode: town.code,
          section: section.code,
          sectionName: section.name,
          number,
          geojson,
          visible: true,
          createdAt: new Date().toISOString(),
        });
      }
      cadastreLayerMasterVisible = true;
      if (!deferRender) {
        saveCadastreBookmarks();
        renderCadastreBookmarks();
      }
      if (!silent) showToast(`已收藏 ${section.name} ${formatParcel(number)}`);
      return "added";
    } catch (e) {
      if (!silent) showToast("收藏失敗", "error");
      return "error";
    }
  }
  function bindBookmarkTabs() {
    document.querySelectorAll(".v2-tab-btn[data-panel='cadastre']").forEach(btn => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.tab;
        document.querySelectorAll(".v2-tab-btn[data-panel='cadastre']").forEach(b => {
          b.classList.toggle("is-active", b.dataset.tab === tab);
          b.setAttribute("aria-selected", String(b.dataset.tab === tab));
        });
        document.querySelectorAll(".v2-tab-pane[data-panel='cadastre']").forEach(pane => {
          const isActive = pane.dataset.pane === tab;
          pane.classList.toggle("is-active", isActive);
          pane.hidden = !isActive;
        });
        if (tab === "batch") {
          initBatchCadastreDropdowns();
        }
      });
    });
    function isOverlayMatchingBookmark(bm) {
      if (!bm || !currentCadastreData) return false;
      const bmCity = bm.cityCode || fixedCityCode;
      const curCity = currentCadastreData.city?.code || fixedCityCode;
      const bmTown = bm.townCode || "";
      const curTown = currentCadastreData.town?.code || "";
      const bmSec = bm.section || "";
      const curSec = currentCadastreData.section?.code || "";
      const bmNum = String(bm.number || "");
      const curNum = String(currentCadastreData.number || "");
      return bmCity === curCity && bmTown === curTown && bmSec === curSec && bmNum === curNum;
    }
    const cadastreListEl = document.getElementById("v2CadastreBookmarks");
    cadastreListEl?.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-cadastre-action]");
      if (btn) {
        e.stopPropagation();
        const id = btn.dataset.id;
        const action = btn.dataset.cadastreAction;
        const bm = cadastreBookmarks.find(b => b.id === id);
        if (!bm) return;
        if (action === "toggle") {
          bm.visible = bm.visible === false ? true : false;
          if (bm.visible) cadastreLayerMasterVisible = true;
          saveCadastreBookmarks();
          renderCadastreBookmarks();
        } else if (action === "remove") {
          cadastreBookmarks = cadastreBookmarks.filter(b => b.id !== id);
          cadastreSelectedIds.delete(id);
          saveCadastreBookmarks();
          renderCadastreBookmarks();
          if (isOverlayMatchingBookmark(bm)) clearOverlay({ keepStatus: true });
        }
        return;
      }
      const item = e.target.closest(".v2-bookmark-item");
      if (!item) return;
      // Checkbox / button clicks should not trigger flyto
      if (e.target.closest("[data-cadastre-check]") || e.target.closest("button")) return;
      const id = item.dataset.id;
      const bm = cadastreBookmarks.find(b => b.id === id);
      let layer = cadastreBookmarkLayers.get(id);
      const map = getMap();
      if (!bm || !map) return;
      if (bm.visible === false) {
        bm.visible = true;
        cadastreLayerMasterVisible = true;
        saveCadastreBookmarks();
        renderCadastreBookmarks();
        // Re-fetch layer after re-render
        layer = cadastreBookmarkLayers.get(id);
        if (!layer) return;
      } else if (!cadastreLayerMasterVisible) {
        cadastreLayerMasterVisible = true;
        updateCadastreBookmarkLayers();
        layer = cadastreBookmarkLayers.get(id);
        if (!layer) return;
      }
      if (!layer) return;
      try {
        map.flyToBounds(layer.getBounds(), { padding: [32, 32], maxZoom: 19, duration: 0.5 });
        // 重抓圖層再開 popup：中間若發生重渲染，舊引用已失效
        setTimeout(() => {
          const layers = cadastreBookmarkLayers.get(id)?.getLayers?.() || [];
          const target = layers.find(l => l.getPopup && l.getPopup()) || layers[0];
          target?.openPopup?.();
        }, 600);
      } catch {}
      // 手機上飛過去後把面板收起來，才看得到地圖
      if (window.matchMedia("(max-width: 768px)").matches) setPanelOpen(false);
    });
    cadastreListEl?.addEventListener("mouseenter", (e) => {
      const item = e.target.closest(".v2-bookmark-item");
      if (!item) return;
      const layer = cadastreBookmarkLayers.get(item.dataset.id);
      if (layer) {
        if (typeof layer.setStyle === "function") layer.setStyle({ fillOpacity: 0.45, weight: 4 });
        else layer.eachLayer?.(l => typeof l.setStyle === "function" && l.setStyle({ fillOpacity: 0.45, weight: 4 }));
      }
    }, true);
    cadastreListEl?.addEventListener("mouseleave", (e) => {
      const item = e.target.closest(".v2-bookmark-item");
      if (!item) return;
      const bm = cadastreBookmarks.find(b => b.id === item.dataset.id);
      const baseOpacity = Array.isArray(bm?.imageLayers) && bm.imageLayers.length ? 0.08 : 0.28;
      const layer = cadastreBookmarkLayers.get(item.dataset.id);
      if (layer) {
        if (typeof layer.setStyle === "function") layer.setStyle({ fillOpacity: baseOpacity, weight: 2 });
        else layer.eachLayer?.(l => typeof l.setStyle === "function" && l.setStyle({ fillOpacity: baseOpacity, weight: 2 }));
      }
    }, true);
    document.getElementById("v2CadastreBookmarksToggle")?.addEventListener("click", () => {
      const allVisible = cadastreBookmarks.every(b => b.visible !== false);
      if (!allVisible) cadastreLayerMasterVisible = true;
      cadastreBookmarks.forEach(b => b.visible = !allVisible);
      saveCadastreBookmarks();
      renderCadastreBookmarks();
    });
    document.addEventListener("click", (e) => {
      const hideBtn = e.target.closest("[data-cadastre-bookmark-hide]");
      if (hideBtn) {
        const id = hideBtn.getAttribute("data-cadastre-bookmark-hide");
        const bm = cadastreBookmarks.find(b => b.id === id);
        if (!bm) return;
        bm.visible = false;
        saveCadastreBookmarks();
        renderCadastreBookmarks();
        getMap()?.closePopup();
        return;
      }
      const removeBtn = e.target.closest("[data-cadastre-bookmark-remove]");
      if (!removeBtn) return;
      const id = removeBtn.getAttribute("data-cadastre-bookmark-remove");
      const bm = cadastreBookmarks.find(b => b.id === id);
      if (!bm) return;
      const label = `${bm.town ? bm.town + " " : ""}${bm.sectionName || ""} ${formatParcel(bm.number)}`.trim();
      const doRemove = () => {
        getMap()?.closePopup();
        cadastreBookmarks = cadastreBookmarks.filter(b => b.id !== id);
        cadastreSelectedIds.delete(id);
        saveCadastreBookmarks();
        renderCadastreBookmarks();
        if (isOverlayMatchingBookmark(bm)) clearOverlay({ keepStatus: true });
        showToast(`已移除收藏：${label}`);
      };
      if (window.GlobalModal?.confirm) {
        window.GlobalModal.confirm(
          `確定要移除此筆地籍收藏（<strong>${escapeHtml(label)}</strong>）嗎？`,
          () => doRemove()
        );
      } else if (window.confirm(`確定要移除此筆地籍收藏（${label}）嗎？`)) {
        doRemove();
      }
    });
    document.getElementById("v2CadastreSelectAll")?.addEventListener("change", (e) => {
      if (e.target.checked) cadastreBookmarks.forEach(b => cadastreSelectedIds.add(b.id));
      else cadastreSelectedIds.clear();
      renderCadastreBookmarks();
    });
    cadastreListEl?.addEventListener("change", (e) => {
      const cb = e.target.closest("[data-cadastre-check]");
      if (!cb) return;
      if (cb.checked) cadastreSelectedIds.add(cb.dataset.cadastreCheck);
      else cadastreSelectedIds.delete(cb.dataset.cadastreCheck);
      renderCadastreBookmarks();
    });
    document.getElementById("v2CadastreBookmarksDelete")?.addEventListener("click", () => {
      if (!cadastreSelectedIds.size) return;
      const removedList = cadastreBookmarks.filter(b => cadastreSelectedIds.has(b.id));
      cadastreBookmarks = cadastreBookmarks.filter(b => !cadastreSelectedIds.has(b.id));
      cadastreSelectedIds.clear();
      saveCadastreBookmarks();
      renderCadastreBookmarks();
      if (removedList.some(isOverlayMatchingBookmark)) clearOverlay({ keepStatus: true });
    });
    document.getElementById("v2CadastreDriveUpload")?.addEventListener("click", () => {
      window.__bookmarkDrive?.upload("cadastre");
    });
    document.getElementById("v2CadastreDriveRestore")?.addEventListener("click", () => {
      window.__bookmarkDrive?.restore("cadastre");
    });
    document.getElementById("v2CadastreDriveDelete")?.addEventListener("click", () => {
      window.__bookmarkDrive?.deleteCloud("cadastre");
    });
  }

  function bindEvents() {
    bindBookmarkTabs();
    controls.sourceTabs?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cadastre-source]");
      if (!btn) return;
      const targetSource = btn.dataset.cadastreSource;
      if (targetSource === state.source) return;
      prepareNextQuery();
      setCadastreSource(targetSource);
    });
    controls.fallbackBtn?.addEventListener("click", () => {
      state.requestSequence += 1;
      setBusy(false);
      setFallbackVisible(false);
      setCadastreSource("taiwan", { persist: true, silent: true });
      submit(new Event("submit", { cancelable: true }));
    });
    controls.city?.addEventListener("change", () => {
      prepareNextQuery();
      const city = getCityByCode(controls.city?.value);
      populateTownsForCity(city);
      if (city) setStatus(`已選擇「${city.name}」；請選擇鄉鎮市區後輸入地段關鍵字。`);
    });
    document.addEventListener("click", (e) => {
      const areaRetainBtn = e.target.closest("[data-cadastre-area-retain]");
      if (areaRetainBtn) {
        const idx = Number.parseInt(areaRetainBtn.dataset.cadastreAreaRetain, 10);
        const feature = Number.isInteger(idx) ? state.areaFeatures[idx] : null;
        if (!feature) {
          showToast("找不到該筆地籍資料，請重新載入區域地籍", "error");
          return;
        }
        const townName = featureProperty(feature, ["town", "TNAME"]) || "";
        const sectionCode = featureProperty(feature, ["section", "SECT", "AA48"]) || "";
        const sectionName = featureProperty(feature, ["sectionName", "SECNAME", "KCNT"]) || sectionCode;
        const pNo8 = featureProperty(feature, ["parcelNo8", "LANDNO8", "AA49"]) || parcelNo8(featureProperty(feature, ["parcelNumber", "LAND_NO"]));
        const tainanCity = getTainanCity() || { code: fixedCityCode, name: "臺南市" };
        const matchedTown = tainanCity.towns?.find(t => t.name === townName) || { code: townName, name: townName };
        const matchedSection = matchedTown.sections?.find(s => s.code === sectionCode || s.name === sectionName) || { code: sectionCode, name: sectionName };
        const singlePayload = {
          geojson: {
            type: "FeatureCollection",
            features: [feature],
          },
        };
        addCadastreBookmark(tainanCity, matchedTown, matchedSection, pNo8, singlePayload);
        return;
      }
      if (!e.target.closest("[data-cadastre-retain-popup]") && !e.target.closest("[data-cadastre-retain]")) return;
      if (!currentCadastreData || !currentCadastrePayload) {
        setStatus("無可收藏的地籍資料，請重新查詢。", { error: true });
        showToast("無可收藏的地籍資料，請重新查詢", "error");
        return;
      }
      addCadastreBookmark(currentCadastreData.city || state.city, currentCadastreData.town, currentCadastreData.section, currentCadastreData.number, currentCadastrePayload);
    });
    controls.bboxLoadBtn?.addEventListener("click", () => loadViewportTainanCadastre());
    controls.bboxClearBtn?.addEventListener("click", () => clearAreaOverlay());
    controls.areaBookmarkAllBtn?.addEventListener("click", () => {
      const total = state.areaFeatures.length;
      if (!total) return;
      if (total > AREA_BATCH_BOOKMARK_MAX) {
        const msg = `目前載入 ${total} 筆（超過全部收藏上限 ${AREA_BATCH_BOOKMARK_MAX} 筆），請放大縮小範圍，或改用「☑️ 連點多選」挑選地塊。`;
        setStatus(msg, { error: true });
        showToast(msg, "dup");
        return;
      }
      const doSaveAll = () => {
        const { added, exists } = bookmarkAreaFeatures(state.areaFeatures);
        if (state.areaMultiSelect) setAreaMultiSelect(false, { silent: true });
        const summary = added > 0
          ? `⭐ 已新增收藏 ${added} 筆${exists ? `（略過已存在 ${exists} 筆）` : ""}`
          : `此 ${total} 筆地號皆已在收藏清單中`;
        setStatus(summary);
        showToast(summary, added > 0 ? "ok" : "dup");
      };
      if (window.GlobalModal?.confirm) {
        window.GlobalModal.confirm(
          `確定將目前載入的 <strong>${total} 筆</strong>臺南地籍全部加入收藏？（已收藏過的地號將自動略過）`,
          () => doSaveAll()
        );
      } else if (window.confirm(`確定將目前載入的 ${total} 筆臺南地籍全部加入收藏？`)) {
        doSaveAll();
      }
    });
    controls.areaMultiBtn?.addEventListener("click", () => setAreaMultiSelect(!state.areaMultiSelect));
    controls.multiSaveBtn?.addEventListener("click", () => {
      const selected = [...state.areaSelectedIdx].map(idx => state.areaFeatures[idx]).filter(Boolean);
      if (!selected.length) return;
      const { added, exists } = bookmarkAreaFeatures(selected);
      setAreaMultiSelect(false, { silent: true });
      const summary = added > 0
        ? `⭐ 已新增收藏 ${added} 筆${exists ? `（略過已存在 ${exists} 筆）` : ""}`
        : `所選 ${selected.length} 筆地號皆已在收藏清單中`;
      setStatus(summary);
      showToast(summary, added > 0 ? "ok" : "dup");
    });
    controls.multiClearBtn?.addEventListener("click", () => clearAreaSelected());
    controls.multiExitBtn?.addEventListener("click", () => setAreaMultiSelect(false));
    bindCadastreOcrBatchEvents();
    document.addEventListener("click", (e) => {
      if (!controls.panel?.classList.contains("is-open")) return;
      if (e.target.closest("#v2CadastrePanel") || e.target.closest("#v2CadastreToggle") || e.target.closest(".v2-bookmark-tabs") || e.target.closest("#globalModal") || e.target.closest(".photo-viewer")) return;
      // Clicked outside the panel content, switch bookmarks tab back to search
      const activeBookmarkTab = document.querySelector('.v2-tab-btn[data-panel="cadastre"][data-tab="bookmarks"].is-active');
      if (activeBookmarkTab) {
        document.querySelectorAll('.v2-tab-btn[data-panel="cadastre"]').forEach(b => {
          b.classList.toggle("is-active", b.dataset.tab === "search");
          b.setAttribute("aria-selected", String(b.dataset.tab === "search"));
        });
        document.querySelectorAll('.v2-tab-pane[data-panel="cadastre"]').forEach(pane => {
          const isActive = pane.dataset.pane === "search";
          pane.classList.toggle("is-active", isActive);
          pane.hidden = !isActive;
        });
      }
    });
    controls.toggle?.addEventListener("click", () => setPanelOpen(!controls.panel?.classList.contains("is-open")));
    controls.close?.addEventListener("click", () => setPanelOpen(false));
    controls.form?.addEventListener("submit", submit);
    controls.clear?.addEventListener("click", clearQuery);
    document.addEventListener("click", event => {
      const clearButton = event.target instanceof Element ? event.target.closest("[data-clear-cadastre-overlay]") : null;
      if (!clearButton) return;
      event.preventDefault();
      getMap()?.closePopup();
      clearOverlay();
      setPanelOpen(false);
    });
    controls.town?.addEventListener("change", () => {
      prepareNextQuery();
      const town = selectedTown();
      if (!town || !controls.sectionSearch) {
        resetSections();
        return;
      }
      controls.section.value = "";
      controls.sectionSearch.value = "";
      controls.sectionSearch.disabled = !town.sections.length;
      controls.sectionSearch.placeholder = town.sections.length ? "輸入地段關鍵字，例如 二王、永康" : "此行政區沒有可用地段";
      replaceOptions(controls.sectionSelect, town.sections.map(section => ({
        ...section,
        label: `${section.name}（${section.code}）`,
      })), town.sections.length ? "請從地段清單選取" : "此行政區沒有可用地段");
      if (controls.sectionSelect) controls.sectionSelect.disabled = !town.sections.length;
      setMatchesOpen(false);
      setHint(town.sections.length ? `此行政區有 ${town.sections.length} 個地段。` : "此行政區沒有可用地段。" );
    });
    controls.sectionSearch?.addEventListener("input", () => {
      prepareNextQuery();
      if (controls.section) controls.section.value = "";
      if (controls.sectionSelect) controls.sectionSelect.value = "";
      renderMatches();
    });
    controls.sectionSearch?.addEventListener("focus", () => {
      if (normalizeText(controls.sectionSearch?.value)) renderMatches();
    });
    controls.sectionSearch?.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        const [first] = matchesForKeyword();
        if (first) {
          event.preventDefault();
          chooseSection(first);
        }
      }
      if (event.key === "Escape") setMatchesOpen(false);
    });
    controls.sectionSelect?.addEventListener("change", () => {
      const town = selectedTown();
      const section = town?.sections?.find(item => item.code === controls.sectionSelect?.value) || null;
      prepareNextQuery();
      if (!section) {
        if (controls.section) controls.section.value = "";
        if (controls.sectionSearch) controls.sectionSearch.value = "";
        setMatchesOpen(false);
        setHint(town ? `此行政區有 ${town.sections.length} 個地段；可輸入關鍵字或從清單選取。` : "請先選擇鄉鎮市區。");
        return;
      }
      chooseSection(section);
    });
    controls.parcel?.addEventListener("input", prepareNextQuery);
    document.addEventListener("click", event => {
      if (!controls.panel?.classList.contains("is-open")) return;
      if (event.target.closest("#mapSearchToggle") || event.target.closest("#layerMenuToggle")) setPanelOpen(false);
    }, true);
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        setMatchesOpen(false);
        if (state.areaMultiSelect) setAreaMultiSelect(false);
        if (controls.panel?.classList.contains("is-open")) setPanelOpen(false);
      }
    });
  }

  function normalizeSectionLookup(value) {
    return normalizeText(value)
      .replace(/[台臺]/g, "台")
      .replace(/[庄庒莊]/g, "庄")
      .replace(/[袓祖]/g, "祖")
      .replace(/[藔寮]/g, "寮");
  }

  // ===== 方案 B：圖片 AI 辨識地號（Vercel 共用免費 Key）＋ 批次查詢一鍵收藏 =====
  const BATCH_PARCELS_MAX = 120;
  let _batchDropdownReady = false;
  let _batchRunning = false;
  let _batchAbort = false;
  let _ocrBusy = false;
  let _ocrPreviewObjectUrl = null;
  let _ocrSeq = 0;
  let _ocrAbortController = null;

  function ocrApiUrl() {
    return String(window.CADASTRE_OCR_API_URL || "https://taipower-taiwan-map.vercel.app/api/cadastre-ocr").trim();
  }

  function setOcrStatus(text, { error = false } = {}) {
    if (!controls.ocrStatus) return;
    controls.ocrStatus.textContent = text || "";
    controls.ocrStatus.classList.toggle("is-error", Boolean(error));
  }

  function setBatchSummary(html, { warn = false } = {}) {
    if (!controls.batchSummary) return;
    if (!html) {
      controls.batchSummary.hidden = true;
      controls.batchSummary.innerHTML = "";
      return;
    }
    controls.batchSummary.hidden = false;
    controls.batchSummary.classList.toggle("is-warn", Boolean(warn));
    controls.batchSummary.innerHTML = html;
  }

  function setBatchProgress(percent, text, show = true) {
    if (!controls.batchProgress) return;
    controls.batchProgress.hidden = !show;
    if (controls.batchProgressFill) {
      controls.batchProgressFill.style.width = `${Math.max(0, Math.min(100, Number(percent) || 0))}%`;
    }
    if (controls.batchProgressText) controls.batchProgressText.textContent = text || "";
  }

  function formatParcelShort(raw) {
    const s = String(raw || "").trim();
    if (/^\d{8}$/.test(s)) return formatParcel(s);
    const m = s.match(/^(\d{1,4})(?:-(\d{1,4}))?$/);
    if (!m) return s;
    const p = Number(m[1]);
    const c = Number(m[2] || 0);
    return c > 0 ? `${p}-${c}` : String(p);
  }

  function expandCadastreParcelTokens(rawText) {
    const text = String(rawText || "")
      .normalize("NFKC")
      .replace(/[－—–]/g, "-")
      .replace(/[～〜]/g, "~")
      .replace(/之/g, "-")
      .replace(/\.\./g, "~")
      .replace(/[至到]/g, "~")
      .replace(/地號|號/g, "");
    const tokens = text.split(/[\s,，、;；\n\r]+/).map(t => t.trim()).filter(Boolean);
    const seen = new Set();
    const out = [];
    const pushOne = (p, c = 0) => {
      if (!Number.isInteger(p) || p <= 0 || p > 9999 || c < 0 || c > 9999) return;
      const val = c > 0 ? `${p}-${c}` : String(p);
      if (seen.has(val) || out.length >= BATCH_PARCELS_MAX) return;
      seen.add(val);
      out.push(val);
    };

    for (const tok of tokens) {
      if (out.length >= BATCH_PARCELS_MAX) break;
      if (tok.includes("~")) {
        const rangeParts = tok.split("~").map(s => s.trim()).filter(Boolean);
        if (rangeParts.length === 2) {
          const m1 = rangeParts[0].match(/^(\d{1,4})(?:-(\d{1,4}))?$/);
          const m2 = rangeParts[1].match(/^(\d{1,4})(?:-(\d{1,4}))?$/);
          if (m1 && m2) {
            const p1 = Number(m1[1]), c1 = Number(m1[2] || 0);
            const p2 = Number(m2[1]), c2 = Number(m2[2] || 0);
            if (p1 === p2 && m1[2] !== undefined && m2[2] !== undefined && c2 >= c1) {
              for (let c = c1; c <= c2 && out.length < BATCH_PARCELS_MAX; c++) pushOne(p1, c);
              continue;
            }
            if (c1 === c2 && p2 >= p1) {
              for (let p = p1; p <= p2 && out.length < BATCH_PARCELS_MAX; p++) pushOne(p, c1);
              continue;
            }
            pushOne(p1, c1);
            pushOne(p2, c2);
            continue;
          }
        }
      }
      if (/^\d{8}$/.test(tok)) {
        pushOne(Number(tok.slice(0, 4)), Number(tok.slice(4)));
        continue;
      }
      const m = tok.match(/^(\d{1,4})(?:-(\d{1,4}))?$/);
      if (m) pushOne(Number(m[1]), Number(m[2] || 0));
    }
    return out;
  }

  function updateBatchParsedCount() {
    const list = expandCadastreParcelTokens(controls.batchParcels?.value || "");
    if (controls.batchParsedCount) controls.batchParsedCount.textContent = `${list.length} 筆`;
    return list;
  }

  function populateBatchTowns(city, preferTownCode = "") {
    if (!controls.batchTown || !controls.batchSection) return;
    const towns = Array.isArray(city?.towns) ? city.towns : [];
    replaceOptions(
      controls.batchTown,
      towns.map(t => ({ code: t.code, name: t.name, label: t.name })),
      towns.length ? "請選擇鄉鎮市區" : "此縣市無行政區"
    );
    controls.batchTown.disabled = !towns.length;
    if (preferTownCode && towns.some(t => t.code === preferTownCode)) {
      controls.batchTown.value = preferTownCode;
    }
    const selTown = towns.find(t => t.code === controls.batchTown.value) || null;
    populateBatchSections(selTown, "");
  }

  function populateBatchSections(town, keyword = "", preferSectionCode = "") {
    if (!controls.batchSection || !controls.batchSectionSearch) return;
    const allSecs = Array.isArray(town?.sections) ? town.sections : [];
    controls.batchSectionSearch.disabled = !allSecs.length;
    const kw = normalizeSectionLookup(keyword);
    const filtered = kw
      ? allSecs.filter(s =>
          normalizeSectionLookup(s.name).includes(kw) ||
          normalizeText(s.code).includes(normalizeText(keyword))
        )
      : allSecs;
    replaceOptions(
      controls.batchSection,
      filtered.map(s => ({ code: s.code, name: s.name, label: `${s.name}（${s.code}）` })),
      filtered.length ? "請選擇地段" : (allSecs.length ? "查無符合地段" : "請先選行政區")
    );
    controls.batchSection.disabled = !filtered.length;
    if (preferSectionCode && filtered.some(s => s.code === preferSectionCode)) {
      controls.batchSection.value = preferSectionCode;
    } else if (filtered.length === 1) {
      controls.batchSection.value = filtered[0].code;
    }
  }

  async function initBatchCadastreDropdowns() {
    if (!controls.batchCity) return;
    try {
      await ensureDropdowns();
    } catch {
      return;
    }
    if (_batchDropdownReady && controls.batchCity.options.length > 1) return;
    replaceOptions(
      controls.batchCity,
      state.cities.map(c => ({ code: c.code, name: c.name, label: c.name })),
      "請選擇縣市"
    );
    const defaultCity = getTainanCity() || state.cities[0] || null;
    if (defaultCity) {
      controls.batchCity.value = defaultCity.code;
      populateBatchTowns(defaultCity);
    }
    _batchDropdownReady = true;
  }

  function applyOcrSelectionToBatch({ cityName, townName, sectionCode, sectionName }) {
    if (!state.cities.length) return { matched: [], hasCity: false, hasTown: false, hasSection: false };
    const normCity = normalizeSectionLookup(cityName);
    const matchedCity = normCity
      ? state.cities.find(c => normalizeSectionLookup(c.name) === normCity || normalizeSectionLookup(c.name).includes(normCity))
      : null;
    const hasCity = Boolean(matchedCity);
    const city = matchedCity || getTainanCity() || state.cities[0] || null;
    if (!city) return { matched: [], hasCity: false, hasTown: false, hasSection: false };

    const matched = [];
    if (controls.batchCity) controls.batchCity.value = city.code;

    const normTown = normalizeSectionLookup(townName);
    const town = normTown
      ? city.towns?.find(t => normalizeSectionLookup(t.name) === normTown || normalizeSectionLookup(t.name).includes(normTown))
      : null;
    const hasTown = Boolean(town);
    if (hasCity || hasTown) matched.push(city.name);

    populateBatchTowns(city, town?.code || "");
    let hasSection = false;
    if (town) {
      matched.push(town.name);
      const secCode = String(sectionCode || "").replace(/\D/g, "");
      const secCodeNum = secCode ? String(Number(secCode)) : "";
      const normSec = normalizeSectionLookup(sectionName);
      let section = secCode
        ? (town.sections?.find(s => String(s.code) === secCode)
          || town.sections?.find(s => /^\d+$/.test(String(s.code)) && String(Number(s.code)) === secCodeNum))
        : null;
      if (!section && normSec) {
        section = town.sections?.find(s => normalizeSectionLookup(s.name) === normSec)
          || town.sections?.find(s => normalizeSectionLookup(s.name).includes(normSec) || normSec.includes(normalizeSectionLookup(s.name)));
      }
      if (controls.batchSectionSearch) controls.batchSectionSearch.value = section ? section.name : (sectionName || "");
      populateBatchSections(town, section ? "" : (sectionName || ""), section?.code || "");
      if (section) {
        hasSection = true;
        matched.push(`${section.name}(${section.code})`);
      }
    }
    return { matched, hasCity, hasTown, hasSection };
  }

  async function compressImageForOcr(file) {
    const MAX_DIM = 1600;
    try {
      const bitmap = await createImageBitmap(file);
      const ratio = Math.min(1, MAX_DIM / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * ratio));
      const h = Math.max(1, Math.round(bitmap.height * ratio));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close?.();
      const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
      return { base64: dataUrl.split(",")[1], mimeType: "image/jpeg", dataUrl };
    } catch {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || "");
          resolve({
            base64: dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl,
            mimeType: file.type || "image/jpeg",
            dataUrl,
          });
        };
        reader.onerror = () => reject(new Error("無法讀取圖片檔案"));
        reader.readAsDataURL(file);
      });
    }
  }

  async function recognizeCadastreImage(file) {
    if (!file || _ocrBusy) return;
    if (!String(file.type || "").startsWith("image/")) {
      showToast("請選擇圖片檔（JPG / PNG / WebP）", "error");
      return;
    }
    _ocrBusy = true;
    const myOcrSeq = ++_ocrSeq;
    _ocrAbortController?.abort();
    const ocrCtrl = new AbortController();
    _ocrAbortController = ocrCtrl;
    const ocrTimer = setTimeout(() => ocrCtrl.abort(new DOMException("timeout", "TimeoutError")), 55000);
    if (controls.ocrPickBtn) controls.ocrPickBtn.disabled = true;
    if (controls.ocrPasteBtn) controls.ocrPasteBtn.disabled = true;
    if (controls.ocrPreviewWrap) controls.ocrPreviewWrap.hidden = false;
    setBatchSummary("");
    setOcrStatus("⏳ 正在壓縮並辨識地段與地號…");

    try {
      if (_ocrPreviewObjectUrl) {
        try { URL.revokeObjectURL(_ocrPreviewObjectUrl); } catch {}
        _ocrPreviewObjectUrl = null;
      }
      _ocrPreviewObjectUrl = URL.createObjectURL(file);
      if (controls.ocrPreviewImg) controls.ocrPreviewImg.src = _ocrPreviewObjectUrl;

      const { base64, mimeType } = await compressImageForOcr(file);
      if (myOcrSeq !== _ocrSeq || ocrCtrl.signal.aborted) return;
      const resp = await fetch(ocrApiUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: base64, mimeType }),
        signal: ocrCtrl.signal,
      });
      const data = await resp.json().catch(() => null);
      if (myOcrSeq !== _ocrSeq || ocrCtrl.signal.aborted) return;
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `圖片辨識失敗（HTTP ${resp.status}）`);
      }

      await initBatchCadastreDropdowns();
      if (myOcrSeq !== _ocrSeq || ocrCtrl.signal.aborted) return;
      const { matched, hasTown, hasSection } = applyOcrSelectionToBatch({
        cityName: data.city,
        townName: data.town,
        sectionCode: data.sectionCode,
        sectionName: data.sectionName,
      });
      const parcels = Array.isArray(data.parcels) ? data.parcels : [];
      if (controls.batchParcels && parcels.length > 0) {
        controls.batchParcels.value = parcels.join(", ");
      }
      updateBatchParsedCount();
      const noteStr = data.notes ? `｜提示：${data.notes}` : "";
      if (!hasTown || !hasSection) {
        setOcrStatus(`✅ 已辨識出 ${parcels.length} 筆地號${matched.length ? `（${matched.join(" · ")}）` : ""}；⚠️ 圖中未含完整行政區／地段文字，請先於下方手動選擇行政區與地段（截圖時保留國土測繪「查詢結果」或「定位查詢」面板即可自動帶入）${noteStr}`);
        showToast(parcels.length ? `已辨識 ${parcels.length} 筆地號，請手動選擇行政區與地段` : "未辨識到清晰地號，可手動補充", "dup");
      } else {
        setOcrStatus(`✅ 辨識完成：共 ${parcels.length} 筆地號（${matched.join(" · ")}）${noteStr}`);
        showToast(parcels.length ? `已辨識出 ${parcels.length} 筆地號，確認後按「批次查詢並全部收藏」` : "未辨識到清晰地號，可手動補充", parcels.length ? "ok" : "dup");
      }
    } catch (err) {
      if (myOcrSeq !== _ocrSeq) return;
      const msg = translateCadastreError(err, "圖片辨識逾時，請稍後重試或縮小圖片。");
      setOcrStatus(`⚠️ ${msg}`, { error: true });
      showToast(msg, "error");
    } finally {
      clearTimeout(ocrTimer);
      if (myOcrSeq === _ocrSeq) {
        _ocrAbortController = null;
        _ocrBusy = false;
        if (controls.ocrPickBtn) controls.ocrPickBtn.disabled = false;
        if (controls.ocrPasteBtn) controls.ocrPasteBtn.disabled = false;
        if (controls.ocrFile) controls.ocrFile.value = "";
      }
    }
  }

  async function runCadastreBatchLookup() {
    if (_batchRunning) return;
    await initBatchCadastreDropdowns();
    const city = getCityByCode(controls.batchCity?.value);
    const town = city?.towns?.find(t => t.code === controls.batchTown?.value) || null;
    const section = town?.sections?.find(s => s.code === controls.batchSection?.value) || null;
    const tokens = updateBatchParsedCount();

    if (!city || !town || !section) {
      showToast("請先選擇縣市、行政區與地段", "error");
      return;
    }
    if (!tokens.length) {
      showToast("請先上傳圖片辨識或輸入至少 1 筆地號", "error");
      controls.batchParcels?.focus();
      return;
    }

    let engine = controls.batchEngine?.value || "taiwan";
    if (engine === "tainan" && city.code !== fixedCityCode) {
      engine = "taiwan";
      if (controls.batchEngine) controls.batchEngine.value = "taiwan";
      showToast("外縣市已自動切換為「🇹🇼 全臺極速」引擎", "dup");
    }

    _batchRunning = true;
    _batchAbort = false;
    if (controls.batchRunBtn) controls.batchRunBtn.disabled = true;
    if (controls.batchStopBtn) controls.batchStopBtn.hidden = false;
    setBatchSummary("");
    setBatchProgress(0, `準備查詢 0 / ${tokens.length} 筆…`, true);

    const addedList = [];
    const skippedList = [];
    const failedList = [];
    const addedIds = new Set();
    let done = 0;
    let dirtySave = false;
    const concurrency = engine === "taiwan" ? 3 : 2;
    let cursor = 0;

    async function worker() {
      while (!_batchAbort) {
        const i = cursor++;
        if (i >= tokens.length) return;
        const tok = tokens[i];
        const pNo8 = parcelNo8(tok);
        if (!pNo8) {
          failedList.push(tok);
          done++;
          setBatchProgress(Math.round((done / tokens.length) * 100), `查詢中 ${done} / ${tokens.length}（已加入 ${addedList.length}）`);
          continue;
        }
        const exists = cadastreBookmarks.some(b =>
          (b.cityCode || fixedCityCode) === city.code &&
          b.townCode === town.code &&
          b.section === section.code &&
          b.number === pNo8
        );
        if (exists) {
          skippedList.push(formatParcelShort(tok));
          done++;
          setBatchProgress(Math.round((done / tokens.length) * 100), `查詢中 ${done} / ${tokens.length}（已加入 ${addedList.length}，略過 ${skippedList.length}）`);
          continue;
        }

        try {
          let payload = null;
          if (engine === "taiwan") {
            payload = await requestParcelTaiwan({
              city: city.code,
              office: section.office || "",
              sect: section.code,
              number: pNo8,
            });
          } else {
            payload = await requestParcel({
              city: city.code,
              cityName: city.name,
              town: town.name,
              townCode: town.code,
              section: section.code,
              sectionCode: section.code,
              sectionName: section.name,
              number: pNo8,
            });
          }
          const res = addCadastreBookmark(city, town, section, pNo8, payload, { silent: true, deferRender: true });
          if (res === "added") {
            addedList.push(formatParcelShort(tok));
            const last = cadastreBookmarks[cadastreBookmarks.length - 1];
            if (last?.id) addedIds.add(last.id);
            dirtySave = true;
            if (addedList.length % 5 === 0) {
              saveCadastreBookmarks();
              renderCadastreBookmarks();
              dirtySave = false;
            }
          } else if (res === "exists") {
            skippedList.push(formatParcelShort(tok));
          } else {
            failedList.push(formatParcelShort(tok));
          }
        } catch {
          failedList.push(formatParcelShort(tok));
        }
        done++;
        setBatchProgress(Math.round((done / tokens.length) * 100), `查詢中 ${done} / ${tokens.length}（已加入 ${addedList.length}，查無 ${failedList.length}）`);
      }
    }

    const workers = [];
    for (let w = 0; w < Math.min(concurrency, tokens.length); w++) workers.push(worker());
    await Promise.all(workers);

    if (dirtySave || addedList.length > 0) {
      cadastreLayerMasterVisible = true;
      saveCadastreBookmarks();
      renderCadastreBookmarks();
    }

    const map = getMap();
    if (map && window.L && addedIds.size > 0) {
      const union = L.latLngBounds([]);
      addedIds.forEach(id => {
        const lyr = cadastreBookmarkLayers.get(id);
        if (lyr && typeof lyr.getBounds === "function") {
          try {
            const b = lyr.getBounds();
            if (b && b.isValid()) union.extend(b);
          } catch {}
        }
      });
      if (union.isValid()) map.fitBounds(union, { padding: [40, 40], maxZoom: 19 });
    }

    const stopTag = _batchAbort ? "（已手動中止）" : "";
    const failedHtml = failedList.length
      ? `<div style="margin-top:4px;font-size:11px;">查無／失敗：${escapeHtml(failedList.join(", "))}</div>`
      : "";
    setBatchSummary(
      `<strong>${_batchAbort ? "⏹" : "✅"} 批次完成${stopTag}</strong>：新增收藏 <strong>${addedList.length}</strong> 筆` +
      (skippedList.length ? `、已存在略過 <strong>${skippedList.length}</strong> 筆` : "") +
      (failedList.length ? `、查無／失敗 <strong>${failedList.length}</strong> 筆` : "") +
      failedHtml,
      { warn: failedList.length > 0 || _batchAbort }
    );
    showToast(`批次完成：新增 ${addedList.length} 筆收藏${failedList.length ? `（${failedList.length} 筆查無）` : ""}`);

    _batchRunning = false;
    _batchAbort = false;
    if (controls.batchRunBtn) controls.batchRunBtn.disabled = false;
    if (controls.batchStopBtn) controls.batchStopBtn.hidden = true;
    window.setTimeout(() => setBatchProgress(0, "", false), 1200);
    if (addedList.length > 0 && window.matchMedia("(max-width: 768px)").matches) {
      setPanelOpen(false);
    }
  }

  function bindCadastreOcrBatchEvents() {
    controls.ocrPickBtn?.addEventListener("click", () => controls.ocrFile?.click());
    controls.ocrFile?.addEventListener("change", (e) => {
      const file = e.target?.files?.[0];
      if (file) recognizeCadastreImage(file);
    });
    controls.ocrPasteBtn?.addEventListener("click", async () => {
      if (!navigator.clipboard || typeof navigator.clipboard.read !== "function") {
        showToast("請直接按 Ctrl+V（或 Cmd+V）貼上截圖", "dup");
        return;
      }
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imgType = item.types.find(t => t.startsWith("image/"));
          if (imgType) {
            const blob = await item.getType(imgType);
            recognizeCadastreImage(new File([blob], "clipboard.png", { type: imgType }));
            return;
          }
        }
        showToast("剪貼簿內目前沒有圖片，請先截圖後再試", "dup");
      } catch {
        showToast("請直接按 Ctrl+V 貼上截圖（瀏覽器未授權讀取剪貼簿）", "dup");
      }
    });
    document.addEventListener("paste", (e) => {
      if (isMobileCadastreViewport()) return;
      if (!controls.panel?.classList.contains("is-open")) return;
      const batchPane = document.querySelector(".v2-tab-pane[data-panel='cadastre'][data-pane='batch']");
      if (!batchPane || batchPane.hidden) return;
      const items = e.clipboardData?.items || [];
      for (const item of items) {
        if (item.type && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            recognizeCadastreImage(file);
            return;
          }
        }
      }
    });
    controls.batchCity?.addEventListener("change", () => {
      const city = getCityByCode(controls.batchCity.value);
      if (controls.batchSectionSearch) controls.batchSectionSearch.value = "";
      populateBatchTowns(city);
      if (city && city.code !== fixedCityCode && controls.batchEngine?.value === "tainan") {
        controls.batchEngine.value = "taiwan";
      }
    });
    controls.batchTown?.addEventListener("change", () => {
      const city = getCityByCode(controls.batchCity?.value);
      const town = city?.towns?.find(t => t.code === controls.batchTown.value) || null;
      if (controls.batchSectionSearch) controls.batchSectionSearch.value = "";
      populateBatchSections(town, "");
    });
    controls.batchSectionSearch?.addEventListener("input", () => {
      const city = getCityByCode(controls.batchCity?.value);
      const town = city?.towns?.find(t => t.code === controls.batchTown?.value) || null;
      populateBatchSections(town, controls.batchSectionSearch.value);
    });
    controls.batchParcels?.addEventListener("input", updateBatchParsedCount);
    controls.batchCleanBtn?.addEventListener("click", () => {
      const list = expandCadastreParcelTokens(controls.batchParcels?.value || "");
      if (controls.batchParcels) controls.batchParcels.value = list.join(", ");
      updateBatchParsedCount();
      showToast(list.length ? `已展開並去重整理為 ${list.length} 筆地號` : "無可整理的有效編號", list.length ? "ok" : "dup");
    });
    controls.batchClearBtn?.addEventListener("click", () => {
      if (_batchRunning) {
        showToast("批次查詢進行中，請先按中止", "dup");
        return;
      }
      _ocrSeq += 1;
      _ocrAbortController?.abort();
      _ocrAbortController = null;
      _ocrBusy = false;
      if (controls.ocrPickBtn) controls.ocrPickBtn.disabled = false;
      if (controls.ocrPasteBtn) controls.ocrPasteBtn.disabled = false;
      if (controls.batchParcels) controls.batchParcels.value = "";
      updateBatchParsedCount();
      if (_ocrPreviewObjectUrl) {
        try { URL.revokeObjectURL(_ocrPreviewObjectUrl); } catch {}
        _ocrPreviewObjectUrl = null;
      }
      if (controls.ocrPreviewImg) controls.ocrPreviewImg.src = "";
      if (controls.ocrPreviewWrap) controls.ocrPreviewWrap.hidden = true;
      setOcrStatus("");
      setBatchSummary("");
      setBatchProgress(0, "", false);
      if (controls.ocrFile) controls.ocrFile.value = "";
      showToast("已清空識圖內容與地號清單", "dup");
    });
    controls.batchRunBtn?.addEventListener("click", () => runCadastreBatchLookup());
    controls.batchStopBtn?.addEventListener("click", () => {
      _batchAbort = true;
      showToast("正在中止批次查詢…", "dup");
    });
  }

  function switchToSearchTab() {
    document.querySelectorAll('.v2-tab-btn[data-panel="cadastre"]').forEach(b => {
      const isActive = b.dataset.tab === "search";
      b.classList.toggle("is-active", isActive);
      b.setAttribute("aria-selected", String(isActive));
    });
    document.querySelectorAll('.v2-tab-pane[data-panel="cadastre"]').forEach(pane => {
      const isActive = pane.dataset.pane === "search";
      pane.classList.toggle("is-active", isActive);
      pane.hidden = !isActive;
    });
  }

  function applyTownSelection(town) {
    if (!town || !controls.sectionSearch) {
      resetSections();
      return;
    }
    if (controls.town) controls.town.value = town.code;
    if (controls.section) controls.section.value = "";
    controls.sectionSearch.value = "";
    controls.sectionSearch.disabled = !town.sections.length;
    controls.sectionSearch.placeholder = town.sections.length ? "輸入地段關鍵字，例如 二王、永康" : "此行政區沒有可用地段";
    replaceOptions(controls.sectionSelect, town.sections.map(section => ({
      ...section,
      label: `${section.name}（${section.code}）`,
    })), town.sections.length ? "請從地段清單選取" : "此行政區沒有可用地段");
    if (controls.sectionSelect) controls.sectionSelect.disabled = !town.sections.length;
    setMatchesOpen(false);
    setHint(town.sections.length ? `此行政區有 ${town.sections.length} 個地段。` : "此行政區沒有可用地段。");
  }

  async function lookupParcelFromExternal({ cityName = "臺南市", townName = "", sectionName = "", parcelNo = "" } = {}) {
    let cancelled = false;
    const initLabel = [townName, sectionName, parcelNo].filter(Boolean).join(" ");
    const loader = createLoadingToast(
      initLabel ? `正在查詢「${initLabel} 地號」…` : "正在載入地籍資料…",
      {
        onCancel: () => {
          cancelled = true;
          state.requestSequence += 1;
          setBusy(false);
          setStatus("已取消地籍查詢。");
        },
      }
    );

    try {
      await ensureDropdowns();
      if (cancelled) return { ok: false, reason: "cancelled" };
      switchToSearchTab();
      setFallbackVisible(false);

      const normCity = String(cityName || "臺南市").replace(/^台/, "臺");
      const isTainan = !normCity || fixedCityNames.has(normCity);
      let city = null;
      if (!isTainan) {
        const targetCity = state.cities.find(c => c.name.replace(/^台/, "臺") === normCity);
        if (targetCity) {
          city = targetCity;
          setCadastreSource("taiwan", { persist: false, silent: true });
          if (controls.city) controls.city.value = targetCity.code;
          populateTownsForCity(targetCity);
        }
      }
      if (!city) {
        city = getTainanCity() || state.city;
        if (city) {
          state.city = city;
          if (controls.city) controls.city.value = city.code;
          populateTownsForCity(city, { preserveSelection: true });
        }
      }

      if (!city) {
        setPanelOpen(true);
        setStatus("地籍下拉清單尚未載入，請稍後再試。", { error: true });
        return { ok: false, reason: "city_not_found" };
      }

      const cleanTown = normalizeSectionLookup(townName);
      const targetNorm = normalizeSectionLookup(sectionName);
      let town = cleanTown
        ? (city.towns.find(t => normalizeSectionLookup(t.name) === cleanTown) || null)
        : null;

      if (!town && targetNorm) {
        const hits = city.towns.filter(t => t.sections.some(s => normalizeSectionLookup(s.name) === targetNorm));
        if (hits.length === 1) town = hits[0];
      }

      if (!town) {
        if (controls.parcel) controls.parcel.value = parcelNo || "";
        setPanelOpen(true);
        setStatus("請選擇行政區與地段後查詢。", { error: false });
        return { ok: false, reason: "town_not_found" };
      }

      prepareNextQuery();
      applyTownSelection(town);

      const targetCore = targetNorm.replace(/段$/, "");
      let section = null;
      if (targetNorm) {
        const exactHits = town.sections.filter(s => normalizeSectionLookup(s.name) === targetNorm);
        if (exactHits.length === 1) {
          section = exactHits[0];
        } else if (targetCore.length >= 2) {
          const smallHits = town.sections.filter(s => normalizeSectionLookup(s.name).endsWith(targetCore + "小段"));
          if (smallHits.length === 1) {
            section = smallHits[0];
          } else {
            const subHits = town.sections.filter(s => normalizeSectionLookup(s.name).includes(targetCore));
            if (subHits.length === 1) section = subHits[0];
          }
        }
      }

      if (controls.parcel) controls.parcel.value = parcelNo || "";

      if (section && parcelNo) {
        chooseSection(section);
        const sourceLabel = state.source === "taiwan" ? "全臺地籍" : "臺南地籍";
        loader.setText(`正在查詢「${town.name} ${section.name} ${parcelNo} 地號」（${sourceLabel}）…`);
        const seqBefore = state.requestSequence;
        await submit(new Event("submit", { cancelable: true }));
        if (cancelled || state.requestSequence !== seqBefore + 1) {
          return { ok: false, reason: "cancelled" };
        }
        loader.dismiss();
        const failed = Boolean(controls.status?.classList.contains("is-error"));
        if (failed) {
          setPanelOpen(true);
        } else {
          showToast(`✓ 已套繪「${town.name} ${section.name} ${parcelNo} 地號」`);
        }
        return { ok: !failed, town: town.name, section: section.name, parcelNo };
      }

      setPanelOpen(true);
      if (controls.sectionSearch) {
        controls.sectionSearch.value = targetCore || sectionName || "";
        renderMatches();
      }
      setStatus(`已帶入「${town.name}」與地號「${parcelNo || "--"}」，請點選對應地段後按查詢。`);
      return { ok: false, reason: "section_ambiguous", town: town.name, sectionName, parcelNo };
    } finally {
      loader.dismiss();
    }
  }

  function boot(attempt = 0) {
    if (!getMap() && attempt < 40) {
      window.setTimeout(() => boot(attempt + 1), 100);
      return;
    }
    if (!getMap()) {
      setStatus("地圖尚未完成初始化，請重新整理後再試。", { error: true });
      return;
    }
    syncSourceUi();
    bindEvents();
    renderCadastreBookmarks();
    window.__v2CadastreLookup = lookupParcelFromExternal;
    const map = getMap();
    if (map) {
      map.on("click", () => { if (controls.panel?.classList.contains("is-open")) setPanelOpen(false); });
      map.on("dragstart zoomstart", () => { if (controls.panel?.classList.contains("is-open")) setPanelOpen(false); });
      map.on("zoomend", () => syncAreaLayerVisibility());
    }
  }

  function getCadastreBounds(includeHidden = false) {
    if (!window.L) return null;
    const union = L.latLngBounds([]);
    if (state.overlayLayer && typeof state.overlayLayer.getBounds === "function") {
      try { const b = state.overlayLayer.getBounds(); if (b && b.isValid()) union.extend(b); } catch {}
    }
    if (state.areaLayer && typeof state.areaLayer.getBounds === "function") {
      try { const b = state.areaLayer.getBounds(); if (b && b.isValid()) union.extend(b); } catch {}
    }
    if (!includeHidden) {
      for (const layer of cadastreBookmarkLayers.values()) {
        try {
          if (typeof layer.getBounds === "function") {
            const b = layer.getBounds();
            if (b && b.isValid()) union.extend(b);
          }
        } catch {}
      }
    } else {
      cadastreBookmarks.forEach(bm => {
        if (Array.isArray(bm.imageLayers)) {
          bm.imageLayers.forEach(lyr => {
            if (Array.isArray(lyr?.extent) && lyr.extent.length === 4) {
              const [w, s, e, n] = lyr.extent.map(Number);
              if ([w, s, e, n].every(Number.isFinite)) union.extend([[s, w], [n, e]]);
            }
          });
        }
        if (bm.geojson) {
          try {
            const b = L.geoJSON(bm.geojson).getBounds();
            if (b && b.isValid()) union.extend(b);
          } catch {}
        }
      });
    }
    return union.isValid() ? union : null;
  }
  window.__markerLayerAdapters = window.__markerLayerAdapters || {};
  window.__markerLayerAdapters.cadastre = {
    key: "cadastre",
    label: "地籍套繪",
    icon: "🗺️",
    hasData: () => cadastreBookmarks.length > 0 || Boolean(state.overlayLayer) || Boolean(state.areaLayer),
    count: () => cadastreBookmarks.length + (state.overlayLayer ? 1 : 0) + state.areaFeatures.length,
    visibleCount: () => !cadastreLayerMasterVisible ? 0 : (cadastreBookmarks.filter(b => b.visible !== false).length + (state.overlayLayer ? 1 : 0) + state.areaFeatures.length),
    isVisible: () => cadastreLayerMasterVisible && (cadastreBookmarks.some(b => b.visible !== false) || Boolean(state.overlayLayer) || Boolean(state.areaLayer)),
    setVisible: (v) => {
      cadastreLayerMasterVisible = Boolean(v);
      if (cadastreLayerMasterVisible && !state.overlayLayer && !state.areaLayer && cadastreBookmarks.length > 0 && cadastreBookmarks.every(b => b.visible === false)) {
        cadastreBookmarks.forEach(b => b.visible = true);
        saveCadastreBookmarks();
        renderCadastreBookmarks();
      } else {
        updateCadastreBookmarkLayers();
      }
    },
    getBounds: (includeHidden = false) => getCadastreBounds(includeHidden),
    fitOnly: () => {
      window.__markerLayerAdapters.cadastre.setVisible(true);
      const map = getMap();
      const b = getCadastreBounds(false);
      if (map && b && b.isValid()) map.fitBounds(b, { padding: [50, 50], maxZoom: 19 });
    },
  };

  boot();
})();
