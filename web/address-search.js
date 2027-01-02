(() => {
  "use strict";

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

  const controls = {
    panel: document.getElementById("v2AddressPanel"),
    toggle: document.getElementById("v2AddressToggle"),
    close: document.getElementById("v2AddressClose"),
    input: document.getElementById("addrSearchInput"),
    searchBtn: document.getElementById("addrSearchBtn"),
    status: document.getElementById("addrSearchStatus"),
    results: document.getElementById("addrSearchResults"),
  };
  const ADDRESS_BOOKMARKS_KEY = "tp_address_bookmarks_v1";
  function loadAddressBookmarks() {
    try {
      const raw = JSON.parse(localStorage.getItem(ADDRESS_BOOKMARKS_KEY) || "[]");
      return Array.isArray(raw) ? raw.filter(b => b && b.id && b.addr) : [];
    } catch { return []; }
  }
  function saveAddressBookmarks() {
    try { localStorage.setItem(ADDRESS_BOOKMARKS_KEY, JSON.stringify(addressBookmarks)); } catch {}
    // Also write to IndexedDB (async, non-blocking)
    if (window.__bookmarkDB) window.__bookmarkDB.saveBookmarks("address", addressBookmarks).catch(() => {});
  }
  let addressBookmarks = loadAddressBookmarks();
  let addressBookmarkLayers = new Map();
  let addressSelectedIds = new Set();
  let addressLayerMasterVisible = true;
  window.addEventListener("bookmarksRestored", (e) => {
    if (e?.detail?.type && e.detail.type !== "address") return;
    // Try IndexedDB first, fallback to localStorage
    if (window.__bookmarkDB) {
      window.__bookmarkDB.loadBookmarks("address").then(data => {
        if (Array.isArray(data)) {
          addressBookmarks = data.filter(b => b && b.id && (b.addr || b.address));
          if (addressBookmarks.length) addressLayerMasterVisible = true;
          addressSelectedIds.clear();
          renderAddressBookmarks();
        }
      }).catch(() => {});
    } else {
      addressBookmarks = loadAddressBookmarks();
      if (addressBookmarks.length) addressLayerMasterVisible = true;
      addressSelectedIds.clear();
      renderAddressBookmarks();
    }
  });
  // Async migration: load from IndexedDB if available, update in-memory array
  if (window.__bookmarkDB) {
    window.__bookmarkDB.loadBookmarks("address").then(data => {
      if (Array.isArray(data)) {
        addressBookmarks = data.filter(b => b && b.id && (b.addr || b.address));
        renderAddressBookmarks();
      }
    }).catch(() => {});
  }
  const state = {
    marker: null,
    timer: null,
    platesByKey: new Map(),
  };
  function getMap() { return window.__v2LeafletMap || null; }
  function escapeHtml(v){ return String(v??"").replace(/[&<>'"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[c])); }
  function setStatus(m){ controls.status.textContent = m; }

  // ---- GAS JSONP（與 cadastre-v2.js 相同方式呼叫 GAS）----
  const digitToChinese = {
    "1": "一", "2": "二", "3": "三", "4": "四", "5": "五",
    "6": "六", "7": "七", "8": "八", "9": "九", "10": "十"
  };

  const cityAbbrList = [
    [/^南市/g, "台南市"],
    [/^北市/g, "台北市"],
    [/^高市/g, "高雄市"],
    [/^中市/g, "台中市"],
    [/^桃市/g, "桃園市"],
    [/^基市/g, "基隆市"],
    [/^竹市/g, "新竹市"],
    [/^嘉市/g, "嘉義市"],
    [/^新北(?!市)/g, "新北市"]
  ];

  function cleanAddrWord(s) {
    let str = String(s || "").normalize("NFKC").trim();
    for (const [re, rep] of cityAbbrList) {
      str = str.replace(re, rep);
    }
    str = str.replace(/第([一二三四五六七八九十\d]+)段/g, "$1段");
    str = str.replace(/([1-9]|10)段/g, (_, num) => `${digitToChinese[num]}段`);
    return str;
  }

  const COUNTY_CITY_RE = /(?:[台臺]北市|新北市|桃園市|[台臺]中市|[台臺]南市|高雄市|基隆市|新竹市|嘉義市|新竹縣|苗栗縣|彰化縣|南投縣|雲林縣|嘉義縣|屏東縣|宜蘭縣|花蓮縣|[台臺]東縣|澎湖縣|金門縣|連江縣)/;
  function hasCityOrCounty(s) {
    return COUNTY_CITY_RE.test(String(s || ""));
  }
  function isTainanAddr(s) {
    return /^[台臺]南市/.test(String(s || "").trim());
  }
  function sortTainanFirst(list) {
    if (!Array.isArray(list) || list.length <= 1) return list || [];
    const tainan = [];
    const others = [];
    for (const item of list) {
      const text = typeof item === "string" ? item : (item && (item.address || item.r || ""));
      if (isTainanAddr(text)) tainan.push(item);
      else others.push(item);
    }
    return tainan.concat(others);
  }

  function gasJsonpSingle(params, timeoutMs = 12000){
    return new Promise((resolve, reject)=>{
      const cb = `__gas_${Date.now()}_${Math.random().toString(36).slice(2,6)}`;
      const script = document.createElement("script");
      const timer = setTimeout(()=>{ cleanup(); reject(new Error("GAS 連線逾時")); }, timeoutMs);
      const cleanup = ()=>{
        try{ delete window[cb]; }catch(e){}
        if (script.parentNode) script.remove();
        clearTimeout(timer);
      };
      window[cb] = (data)=>{ cleanup(); resolve(data); };
      const base = String(window.CADASTRE_GAS_URL || "").trim();
      if(!base){ cleanup(); reject(new Error("未設定 GAS 網址")); return; }
      const usp = new URLSearchParams(params);
      usp.set("callback", cb);
      script.src = base + "?" + usp.toString();
      script.onerror = ()=>{ cleanup(); reject(new Error("GAS 連線失敗")); };
      document.head.appendChild(script);
    });
  }

  async function gasJsonp(params){
    try {
      const data = await gasJsonpSingle(params, 12000);
      if (data && (data.ok || Array.isArray(data.results))) return data;
    } catch (e) {
      // 首次超時或失敗時，微休眠後自動重試 1 次（此時伺服器已熱機）
      try {
        await new Promise(r => setTimeout(r, 800));
        return await gasJsonpSingle(params, 10000);
      } catch (err) {
        throw err;
      }
    }
    return null;
  }

  // ---- 國土測繪精確門牌清單（經 GAS 代理，全台版維持全臺 22 縣市自然排序）----
  let addressSearchSeq = 0;
  async function fetchNLSC(q){
    const addr = cleanAddrWord(q);
    if(!addr) return [];
    const data = await gasJsonp({ action: "addr", word: addr });
    const list = (data && Array.isArray(data.results)) ? data.results.slice().reverse() : [];
    if(list.length){
      const seen = new Set();
      const deduped = [];
      for(const s of list){
        const text = String(s || "").trim();
        if(!text || seen.has(text)) continue;
        seen.add(text);
        deduped.push(text);
      }
      return deduped.map((addrStr, i)=>{
        const key = `nlsc_${i}_${addrStr}`;
        const plate = { r: addrStr, d: "", la: null, ln: null, k: key, addr: addrStr };
        state.platesByKey.set(key, plate);
        return plate;
      });
    }
    // 智慧雙軌補強：若 action=addr 清單查無結果，且使用者輸入的是具體門牌號碼，自動升級以 action=addrGeo 定位
    if(/\d+號?$/.test(addr)){
      let geoData = await gasJsonp({ action: "addrGeo", word: addr });
      let geoList = (geoData && Array.isArray(geoData.results)) ? geoData.results.slice() : [];
      if(!geoList.length && (addr.includes("台") || addr.includes("臺"))){
        const altAddr = addr.includes("台") ? addr.replace(/台/g, "臺") : addr.replace(/臺/g, "台");
        geoData = await gasJsonp({ action: "addrGeo", word: altAddr });
        geoList = (geoData && Array.isArray(geoData.results)) ? geoData.results.slice() : [];
      }
      if(geoList.length){
        return geoList.map((item, i)=>{
          const addrStr = item.address || addr;
          const key = `nlsc_geo_${i}_${addrStr}`;
          const plate = { r: addrStr, d: "", la: item.y, ln: item.x, k: key, addr: addrStr };
          state.platesByKey.set(key, plate);
          return plate;
        });
      }
    }
    return [];
  }

  // ---- 國土測繪精確座標（點選地址後，QuerySearch 回傳 LOCATION）----
  async function nlscGeo(addr){
    try{
      const clean = cleanAddrWord(addr);
      const data = await gasJsonp({ action: "addrGeo", word: clean });
      const list = (data && Array.isArray(data.results)) ? data.results : [];
      if(list.length){
        const plain = (s)=>cleanAddrWord(s).replace(/[()\[\]（）\s]+/g,"").replace(/號/g,"");
        const norm = plain(clean);
        const exact = list.find(it=> plain(it.address) === norm) || list[0];
        if(Number.isFinite(exact.x) && Number.isFinite(exact.y)) return { la: exact.y, ln: exact.x };
      }
    }catch(e){ console.warn("NLSC 定位失敗", e.message); }
    return null;
  }

  // ---- 主搜尋：GAS 代理門牌清單 ----
  async function performSearch(){
    const raw = controls.input.value.trim();
    if(!raw){
      addressSearchSeq += 1;
      state.platesByKey.clear();
      controls.results.innerHTML="";
      setStatus("");
      return;
    }
    const seq = ++addressSearchSeq;
    state.platesByKey.clear();
    setStatus("搜尋中…");
    try{
      const plates = await fetchNLSC(raw);
      if (seq !== addressSearchSeq) return;
      if(!plates.length){
        controls.results.innerHTML = `<p class="v2-address-empty">查無「${escapeHtml(raw)}」，請試完整門牌如「竹子脚247之228」或「洋子20號」。</p>`;
        setStatus("查無結果");
        return;
      }
      renderResults(raw, plates);
    }catch(e){
      if (seq !== addressSearchSeq) return;
      console.error(e);
      controls.results.innerHTML = `<p class="v2-address-empty">搜尋失敗：${escapeHtml(e?.message || "連線逾時或服務暫時異常")}</p>`;
      setStatus("搜尋失敗");
    }
  }
  function renderResults(q, plates){
    let html = `<p class="v2-address-section">線上門牌（國土測繪）（${plates.length}）</p>`;
    for(const plate of plates){
      html += `<button type="button" class="v2-address-item" data-plate="${escapeHtml(plate.k)}"><span class="v2-address-item-name">${escapeHtml(plate.r)}</span></button>`;
    }
    controls.results.innerHTML = html;
    setStatus(`找到 ${plates.length} 筆`);
  }
  function ensureMarker(map){
    // Always create marker if not exists
    if(!state.marker){
      const icon = L.divIcon({ className: "address-marker-icon", html: '<div style="width:16px;height:16px;background:#ef4444;border:3px solid #b91c1c;border-radius:50%;box-shadow:0 2px 6px rgba(0,0,0,0.35);"></div>', iconSize: [40,40], iconAnchor: [20,20], popupAnchor: [0,-20] });
      state.marker = L.marker([0,0], { icon, interactive:true, bubblingMouseEvents:true, keyboard:true, zIndexOffset: 1000 });
    }
    // Re‑attach click handler every time (avoids stale marker reference after query rebuild)
    state.marker.off("click").on("click", ()=> {
      if(!map.hasLayer(state.marker)) return;
      const popup = state.marker.getPopup();
      if(popup && popup.isOpen()){
        popup.close();
      } else if(currentAddressPlate){
        state.marker.unbindPopup();
        state.marker.bindPopup(buildAddressPopupContent(currentAddressPlate), {autoPanPadding:[10,10]});
        state.marker.openPopup();
      }
    });
    // Ensure cursor and bringToFront
    if(state.marker.bringToFront) state.marker.bringToFront();
    if(!map.hasLayer(state.marker)) state.marker.addTo(map);
    // Keep popup autoClose behaviour (true = close when clicking map, false = stay open)
    if(state.marker.getPopup()) state.marker.getPopup().options.autoClose = true;
    return state.marker;
  }
  let currentAddressPlate = null;
  function googleNavUrl(lat,lng){ return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lat.toFixed(6)+","+lng.toFixed(6))}`; }
  function buildAddressPopupContent(plate){
    return `<div class="v2-cadastre-popup"><strong>${escapeHtml(plate.r)}</strong><div class="v2-cadastre-popup-actions"><a class="popup-navigation-link" href="${googleNavUrl(plate.la, plate.ln)}" target="_blank" rel="noopener">🗺️ 導航</a><button class="popup-clear-location-button" type="button" data-clear-address-marker>✕ 清除</button><button type="button" data-address-retain style="background:#ecfeff;color:#0f766e;border:1px solid #0f766e;border-radius:5px;min-height:28px;padding:4px 8px;font-weight:800;cursor:pointer;">⭐ 收藏</button></div></div>`;
  }
  function showPlate(map, plate){
    addressLayerMasterVisible = true;
    currentAddressPlate = plate;
    const marker = ensureMarker(map);
    marker.setLatLng([plate.la, plate.ln]);
    if (!map.hasLayer(marker)) marker.addTo(map);
    map.flyTo([plate.la, plate.ln], Math.max(map.getZoom(), 19), {duration:0.5});
    marker.unbindPopup();
    marker.bindPopup(buildAddressPopupContent(plate), {autoPanPadding:[10,10]});
    marker.openPopup();
    const onPopupClose = () => {
      marker.off("popupclose", onPopupClose);
    };
    marker.on("popupclose", onPopupClose);
    window.__notifyMapMarkersChanged?.();
  }
  // 點擊時解析座標（GAS 代理只給地址字串，用 addrGeo 精確定位）
  async function handlePlateClick(plate){
    const map = getMap(); if(!map) return;
    if(!(Number.isFinite(plate.la) && Number.isFinite(plate.ln))){
      setStatus("定位中…");
      const geo = await nlscGeo(plate.addr || plate.r);
      if(geo){ plate.la = geo.la; plate.ln = geo.ln; }
    }
    if(!(Number.isFinite(plate.la) && Number.isFinite(plate.ln))){
      setStatus("無法取得此門牌座標");
      return;
    }
    showPlate(map, plate);
    setPanelOpen(false);
  }
  window.__v2AddressClearMarker = ()=>{
    const map=getMap(); if(!map) return;
    map.closePopup();
    if(state.marker){ map.removeLayer(state.marker); state.marker=null; }
    currentAddressPlate = null;
    window.__notifyMapMarkersChanged?.();
  };
  function renderAddressBookmarks() {
    const list = document.getElementById("v2AddressBookmarks");
    const countEl = document.getElementById("v2AddressCount");
    const countEl2 = document.getElementById("v2AddressBookmarksCount");
    const toggleBtn = document.getElementById("v2AddressBookmarksToggle");
    const deleteBtn = document.getElementById("v2AddressBookmarksDelete");
    const selectAllCb = document.getElementById("v2AddressSelectAll");
    if (!list) return;
    if (countEl) countEl.textContent = String(addressBookmarks.length);
    if (countEl2) countEl2.textContent = String(addressBookmarks.length);
    if (toggleBtn) {
      const allVisible = addressBookmarks.length && addressBookmarks.every(b => b.visible !== false);
      toggleBtn.textContent = allVisible ? "👁️ 全部隱藏" : "🙈 全部顯示";
    }
    if (deleteBtn) deleteBtn.disabled = addressSelectedIds.size === 0;
    if (selectAllCb) selectAllCb.checked = addressSelectedIds.size > 0 && addressSelectedIds.size === addressBookmarks.length;
    if (!addressBookmarks.length) {
      list.innerHTML = '<p style="color:#999;font-size:12px;padding:12px;text-align:center;">尚無收藏，搜尋後點選門牌並按「收藏」即可加入</p>';
      updateAddressBookmarkLayers();
      return;
    }
    list.innerHTML = addressBookmarks.map(b => {
      const hidden = b.visible === false;
      const title = b.addr || b.address || b.custNo || "門牌標記";
      let detail = b.detail || "";
      if (!detail && (b.custNo || b.pole || b.code || b.meterNo || b.inspectTerm)) {
        const parts = [];
        if (b.custNo) parts.push(`電號: ${b.custNo}`);
        if (b.pole) parts.push(`桿名: ${b.pole}`);
        if (b.code) parts.push(`圖號: ${b.code}`);
        if (b.meterNo) parts.push(`表號: ${b.meterNo}`);
        if (b.inspectTerm) parts.push(`期限: ${b.inspectTerm}`);
        detail = parts.join(" · ");
      }
      return `
      <div class="v2-bookmark-item${hidden ? " is-hidden" : ""}" data-id="${escapeHtml(b.id)}">
        <div class="v2-bookmark-item-head">
          <span class="v2-bookmark-item-label">
            <input type="checkbox" data-address-check="${escapeHtml(b.id)}" ${addressSelectedIds.has(b.id)?"checked":""}>
            <span class="v2-bookmark-item-content" style="display:flex;flex-direction:column;gap:1px;min-width:0;overflow:hidden;flex:1;">
              <span class="v2-bookmark-item-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
              ${detail ? `<span class="v2-bookmark-item-sub" style="font-size:11px;color:#64748b;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(detail)}</span>` : ""}
            </span>
          </span>
          <div class="v2-bookmark-item-actions">
            <button type="button" data-address-action="toggle" data-id="${escapeHtml(b.id)}" title="${hidden ? "顯示" : "隱藏"}" aria-label="${hidden ? "顯示" : "隱藏"}">${hidden ? "🙈" : "👁️"}</button>
            <button type="button" data-address-action="remove" data-id="${escapeHtml(b.id)}" title="刪除" aria-label="刪除">🗑️</button>
          </div>
        </div>
      </div>
    `;}).join("");
    updateAddressBookmarkLayers();
  }
  function updateAddressBookmarkLayers() {
    const map = getMap();
    if (!map || !window.L) return;
    for (const layer of addressBookmarkLayers.values()) {
      if (map.hasLayer(layer)) map.removeLayer(layer);
    }
    addressBookmarkLayers.clear();
    if (!addressLayerMasterVisible) {
      if (state.marker && map.hasLayer(state.marker)) map.removeLayer(state.marker);
      window.__notifyMapMarkersChanged?.();
      return;
    }
    if (state.marker && currentAddressPlate && !map.hasLayer(state.marker)) {
      state.marker.addTo(map);
    }
    addressBookmarks.forEach(b => {
      if (b.visible === false) return;
      const latVal = Number.isFinite(b.la) ? b.la : b.lat;
      const lngVal = Number.isFinite(b.ln) ? b.ln : b.lng;
      if (!Number.isFinite(latVal) || !Number.isFinite(lngVal)) return;
      try {
        const title = b.addr || b.address || b.custNo || "門牌標記";
        let detail = b.detail || "";
        if (!detail && (b.custNo || b.pole || b.code || b.meterNo || b.inspectTerm)) {
          const parts = [];
          if (b.custNo) parts.push(`電號: ${b.custNo}`);
          if (b.pole) parts.push(`桿名: ${b.pole}`);
          if (b.code) parts.push(`圖號: ${b.code}`);
          if (b.meterNo) parts.push(`表號: ${b.meterNo}`);
          if (b.inspectTerm) parts.push(`期限: ${b.inspectTerm}`);
          detail = parts.join(" · ");
        }
        const detailHtml = detail ? `<div style="font-size:12px;color:#64748b;margin-top:2px;">${escapeHtml(detail)}</div>` : "";
        const icon = L.divIcon({ className: "address-bookmark-icon", html: '<div style="width:14px;height:14px;background:#ef4444;border:2px solid #991b1b;border-radius:50%;box-shadow:0 1px 3px rgba(0,0,0,0.3);"></div>', iconSize: [32,32], iconAnchor: [16,16], popupAnchor: [0,-16] });
        const layer = L.marker([latVal, lngVal], { icon, interactive:true, bubblingMouseEvents:true, zIndexOffset: 500 }).addTo(map);
        layer.bindPopup(`<div class="v2-cadastre-popup"><strong>${escapeHtml(title)}</strong>${detailHtml}<div class="v2-cadastre-popup-actions" style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;"><a class="popup-navigation-link" href="${googleNavUrl(latVal,lngVal)}" target="_blank" rel="noopener">🗺️ 導航</a><button type="button" data-address-bookmark-hide="${escapeHtml(b.id)}" style="background:#f8fafc;color:#64748b;border:1px solid #cbd5e1;border-radius:5px;min-height:28px;padding:4px 8px;font-weight:800;cursor:pointer;">🙈 隱藏</button><button type="button" data-address-bookmark-remove="${escapeHtml(b.id)}" style="background:#fef2f2;color:#dc2626;border:1px solid #fecaca;border-radius:5px;min-height:28px;padding:4px 8px;font-weight:800;cursor:pointer;">🗑️ 移除</button></div></div>`);
        addressBookmarkLayers.set(b.id, layer);
      } catch {}
    });
    window.__notifyMapMarkersChanged?.();
  }
  function addAddressBookmark(plate) {
    if (!plate || !Number.isFinite(plate.la) || !Number.isFinite(plate.ln)) { showToast("無可收藏的座標", "error"); return; }
    const addrKey = plate.r || plate.addr || "門牌標記";
    const exists = addressBookmarks.some(b => (b.addr === addrKey || b.address === addrKey) && Math.abs((b.la ?? b.lat) - plate.la) < 1e-6 && Math.abs((b.ln ?? b.lng) - plate.ln) < 1e-6);
    if (exists) { showToast(`已收藏過 ${addrKey}`, "dup"); return; }
    const id = `${plate.k || plate.addr}_${Date.now()}`;
    addressLayerMasterVisible = true;
    addressBookmarks.push({ id, addr: addrKey, address: addrKey, la: plate.la, ln: plate.ln, lat: plate.la, lng: plate.ln, visible: true, createdAt: new Date().toISOString() });
    saveAddressBookmarks();
    renderAddressBookmarks();
    showToast(`已收藏 ${addrKey}`);
  }
  function bindAddressBookmarkTabs() {
    document.querySelectorAll(".v2-tab-btn[data-panel='address']").forEach(btn => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.tab;
        document.querySelectorAll(".v2-tab-btn[data-panel='address']").forEach(b => {
          b.classList.toggle("is-active", b.dataset.tab === tab);
          b.setAttribute("aria-selected", String(b.dataset.tab === tab));
        });
        document.querySelectorAll(".v2-tab-pane[data-panel='address']").forEach(pane => {
          const isActive = pane.dataset.pane === tab;
          pane.classList.toggle("is-active", isActive);
          pane.hidden = !isActive;
        });
      });
    });
    const addressListEl = document.getElementById("v2AddressBookmarks");
    addressListEl?.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-address-action]");
      if (btn) {
        e.stopPropagation();
        const id = btn.dataset.id;
        const action = btn.dataset.addressAction;
        const bm = addressBookmarks.find(b => b.id === id);
        if (!bm) return;
        if (action === "toggle") {
          bm.visible = bm.visible === false ? true : false;
          if (bm.visible) addressLayerMasterVisible = true;
          saveAddressBookmarks();
          renderAddressBookmarks();
        } else if (action === "remove") {
          const removed = addressBookmarks.find(b => b.id === id);
          addressBookmarks = addressBookmarks.filter(b => b.id !== id);
          addressSelectedIds.delete(id);
          saveAddressBookmarks();
          renderAddressBookmarks();
          if (removed && currentAddressPlate && (currentAddressPlate.r === removed.addr || currentAddressPlate.addr === removed.addr)) {
            window.__v2AddressClearMarker();
            currentAddressPlate = null;
          }
        }
        return;
      }
      const item = e.target.closest(".v2-bookmark-item");
      if (!item) return;
      // Checkbox / button clicks should not trigger flyto
      if (e.target.closest("[data-address-check]") || e.target.closest("button")) return;
      const id = item.dataset.id;
      const bm = addressBookmarks.find(b => b.id === id);
      const map = getMap();
      if (!bm || !map) return;
      if (bm.visible === false) {
        bm.visible = true;
        addressLayerMasterVisible = true;
        saveAddressBookmarks();
        renderAddressBookmarks();
      } else if (!addressLayerMasterVisible) {
        addressLayerMasterVisible = true;
        updateAddressBookmarkLayers();
      }
      const layer = addressBookmarkLayers.get(id);
      const collapseForMap = () => {
        // 手機上飛過去後把面板收起來，才看得到地圖
        if (window.matchMedia("(max-width: 768px)").matches) setPanelOpen(false);
      };
      const latVal = Number.isFinite(bm.la) ? bm.la : bm.lat;
      const lngVal = Number.isFinite(bm.ln) ? bm.ln : bm.lng;
      if (!Number.isFinite(latVal) || !Number.isFinite(lngVal)) return;
      if (layer) {
        map.flyTo([latVal, lngVal], Math.max(map.getZoom(), 19), { duration: 0.5 });
        setTimeout(() => addressBookmarkLayers.get(id)?.openPopup(), 500);
        collapseForMap();
      } else {
        collapseForMap();
        setTimeout(() => {
          const newLayer = addressBookmarkLayers.get(id);
          if (newLayer) {
            map.flyTo([latVal, lngVal], Math.max(map.getZoom(), 19), { duration: 0.5 });
            setTimeout(() => newLayer.openPopup(), 500);
          } else {
            map.flyTo([latVal, lngVal], Math.max(map.getZoom(), 19), { duration: 0.5 });
          }
        }, 100);
      }
    });
    addressListEl?.addEventListener("mouseenter", (e) => {
      const item = e.target.closest(".v2-bookmark-item");
      if (!item) return;
      const layer = addressBookmarkLayers.get(item.dataset.id);
      if (!layer) return;
      const el = layer.getElement();
      const inner = el?.querySelector('div');
      if (inner) { inner.style.transform = 'scale(1.3)'; inner.style.boxShadow = '0 2px 8px rgba(0,0,0,0.4)'; }
      if (layer.bringToFront) layer.bringToFront();
    }, true);
    addressListEl?.addEventListener("mouseleave", (e) => {
      const item = e.target.closest(".v2-bookmark-item");
      if (!item) return;
      const layer = addressBookmarkLayers.get(item.dataset.id);
      if (!layer) return;
      const el = layer.getElement();
      const inner = el?.querySelector('div');
      if (inner) { inner.style.transform = 'scale(1)'; inner.style.boxShadow = '0 1px 3px rgba(0,0,0,0.3)'; }
    }, true);
    document.getElementById("v2AddressBookmarksToggle")?.addEventListener("click", () => {
      const allVisible = addressBookmarks.every(b => b.visible !== false);
      if (!allVisible) addressLayerMasterVisible = true;
      addressBookmarks.forEach(b => b.visible = !allVisible);
      saveAddressBookmarks();
      renderAddressBookmarks();
    });
    document.addEventListener("click", (e) => {
      const hideBtn = e.target.closest("[data-address-bookmark-hide]");
      if (hideBtn) {
        const id = hideBtn.getAttribute("data-address-bookmark-hide");
        const bm = addressBookmarks.find(b => b.id === id);
        if (!bm) return;
        bm.visible = false;
        saveAddressBookmarks();
        renderAddressBookmarks();
        getMap()?.closePopup();
        return;
      }
      const removeBtn = e.target.closest("[data-address-bookmark-remove]");
      if (!removeBtn) return;
      const id = removeBtn.getAttribute("data-address-bookmark-remove");
      const bm = addressBookmarks.find(b => b.id === id);
      if (!bm) return;
      const label = bm.addr || bm.address || bm.custNo || "門牌標記";
      const doRemove = () => {
        getMap()?.closePopup();
        addressBookmarks = addressBookmarks.filter(b => b.id !== id);
        addressSelectedIds.delete(id);
        saveAddressBookmarks();
        renderAddressBookmarks();
        if (currentAddressPlate && (currentAddressPlate.r === bm.addr || currentAddressPlate.addr === bm.addr || currentAddressPlate.r === bm.address || currentAddressPlate.addr === bm.address)) {
          window.__v2AddressClearMarker();
          currentAddressPlate = null;
        }
        showToast(`已移除收藏：${label}`);
      };
      if (window.GlobalModal?.confirm) {
        window.GlobalModal.confirm(
          `確定要移除此筆門牌收藏（<strong>${escapeHtml(label)}</strong>）嗎？`,
          () => doRemove()
        );
      } else if (window.confirm(`確定要移除此筆門牌收藏（${label}）嗎？`)) {
        doRemove();
      }
    });
    document.addEventListener("click", (e) => {
      const clearBtn = e.target.closest("[data-clear-address-marker]");
      if (clearBtn) {
        e.preventDefault();
        window.__v2AddressClearMarker();
        return;
      }
      const retainBtn = e.target.closest("[data-address-retain]");
      if (!retainBtn) return;
      if (currentAddressPlate) addAddressBookmark(currentAddressPlate);
    });
    document.getElementById("v2AddressSelectAll")?.addEventListener("change", (e) => {
      if (e.target.checked) addressBookmarks.forEach(b => addressSelectedIds.add(b.id));
      else addressSelectedIds.clear();
      renderAddressBookmarks();
    });
    addressListEl?.addEventListener("change", (e) => {
      const cb = e.target.closest("[data-address-check]");
      if (!cb) return;
      if (cb.checked) addressSelectedIds.add(cb.dataset.addressCheck);
      else addressSelectedIds.delete(cb.dataset.addressCheck);
      renderAddressBookmarks();
    });
    document.getElementById("v2AddressBookmarksDelete")?.addEventListener("click", () => {
      if (!addressSelectedIds.size) return;
      const removedList = addressBookmarks.filter(b => addressSelectedIds.has(b.id));
      addressBookmarks = addressBookmarks.filter(b => !addressSelectedIds.has(b.id));
      addressSelectedIds.clear();
      saveAddressBookmarks();
      renderAddressBookmarks();
      if (currentAddressPlate && removedList.some(b =>
        currentAddressPlate.r === b.addr || currentAddressPlate.addr === b.addr ||
        currentAddressPlate.r === b.address || currentAddressPlate.addr === b.address
      )) {
        window.__v2AddressClearMarker();
        currentAddressPlate = null;
      }
    });
    document.getElementById("v2AddressDriveUpload")?.addEventListener("click", () => {
      window.__bookmarkDrive?.upload("address");
    });
    document.getElementById("v2AddressDriveRestore")?.addEventListener("click", () => {
      window.__bookmarkDrive?.restore("address");
    });
    document.getElementById("v2AddressDriveDelete")?.addEventListener("click", () => {
      window.__bookmarkDrive?.deleteCloud("address");
    });
  }

  function closeOtherFloatingPanels(){
    if (typeof window.__closeAllPanelsExcept === "function") {
      window.__closeAllPanelsExcept("address");
      return;
    }
    const s=document.getElementById("mapSearchPanel"), st=document.getElementById("mapSearchToggle"), lp=document.getElementById("layerMenuPanel"), lt=document.getElementById("layerMenuToggle"), cp=document.getElementById("v2CadastrePanel"), ct=document.getElementById("v2CadastreToggle"), sp=document.getElementById("v2SyncPanel"), spt=document.getElementById("v2SyncToggle");
    s?.classList.remove("is-open"); st?.classList.remove("is-active"); st?.setAttribute("aria-expanded","false");
    if(lp) lp.hidden=true; lt?.classList.remove("is-active"); lt?.setAttribute("aria-expanded","false");
    cp?.classList.remove("is-open"); cp?.setAttribute("aria-hidden","true"); ct?.classList.remove("is-active"); ct?.setAttribute("aria-expanded","false");
    sp?.classList.remove("is-open"); sp?.setAttribute("aria-hidden","true"); spt?.classList.remove("is-active"); spt?.setAttribute("aria-expanded","false");
  }
  function setPanelOpen(open){
    if(!controls.panel || !controls.toggle || !controls.input) return;
    if(!controls.panel || !controls.toggle) return;
    if(open && !controls.panel.classList.contains("is-open")){
      const e=new CustomEvent("v2-address-open",{cancelable:true});
      if(!document.dispatchEvent(e)) return;
    }
    controls.panel.classList.toggle("is-open", open);
    controls.panel.setAttribute("aria-hidden", String(!open));
    controls.toggle.classList.toggle("is-active", open);
    controls.toggle.setAttribute("aria-expanded", String(open));
    if(open){
      closeOtherFloatingPanels();
      if (!window.matchMedia?.("(pointer: coarse)").matches) {
        window.setTimeout(() => controls.input?.focus(), 60);
      }
    }
  }
  document.addEventListener("v2-inspection-open", ()=>setPanelOpen(false));
  document.addEventListener("v2-cadastre-open", ()=>setPanelOpen(false));
  document.addEventListener("v2-batch-open", ()=>setPanelOpen(false));
  document.addEventListener("v2-search-open", ()=>setPanelOpen(false));
  document.addEventListener("v2-layer-open", ()=>setPanelOpen(false));
  controls.toggle.addEventListener("click", ()=> setPanelOpen(!controls.panel.classList.contains("is-open")));
  controls.close?.addEventListener("click", ()=> setPanelOpen(false));
  controls.searchBtn?.addEventListener("click", ()=> performSearch());
  controls.input.addEventListener("keydown", e=>{
    if(e.key==="Escape") setPanelOpen(false);
    if(e.key==="Enter") performSearch();
  });
  controls.results.addEventListener("click", e=>{
    const btn=e.target.closest("button.v2-address-item");
    if(!btn || !btn.dataset.plate) return;
    const plate=state.platesByKey.get(btn.dataset.plate);
    if(!plate) return;
    handlePlateClick(plate);
  });
  bindAddressBookmarkTabs();
  function hasTempAddressDup(onlyVisibleBookmarks) {
    if (!state.marker || !currentAddressPlate) return false;
    const lat = Number(currentAddressPlate.la), lng = Number(currentAddressPlate.ln);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    return addressBookmarks.some(b => {
      if (onlyVisibleBookmarks && b.visible === false) return false;
      const bla = Number.isFinite(b.la) ? b.la : b.lat;
      const bln = Number.isFinite(b.ln) ? b.ln : b.lng;
      return Math.abs(bla - lat) < 1e-6 && Math.abs(bln - lng) < 1e-6;
    });
  }
  function getAddressCount() {
    const extra = state.marker && currentAddressPlate && !hasTempAddressDup(false) ? 1 : 0;
    return addressBookmarks.length + extra;
  }
  function getAddressVisibleCount() {
    if (!addressLayerMasterVisible) return 0;
    const visBm = addressBookmarks.filter(b => b.visible !== false).length;
    const extra = state.marker && currentAddressPlate && !hasTempAddressDup(true) ? 1 : 0;
    return visBm + extra;
  }
  function getAddressBounds(includeHidden = false) {
    if (!window.L) return null;
    const coords = [];
    addressBookmarks.forEach(b => {
      if (!includeHidden && b.visible === false) return;
      const lat = Number.isFinite(b.la) ? b.la : b.lat;
      const lng = Number.isFinite(b.ln) ? b.ln : b.lng;
      if (Number.isFinite(lat) && Number.isFinite(lng)) coords.push([lat, lng]);
    });
    if (state.marker && currentAddressPlate && Number.isFinite(Number(currentAddressPlate.la)) && Number.isFinite(Number(currentAddressPlate.ln))) {
      coords.push([Number(currentAddressPlate.la), Number(currentAddressPlate.ln)]);
    }
    return coords.length ? L.latLngBounds(coords) : null;
  }
  window.__markerLayerAdapters = window.__markerLayerAdapters || {};
  window.__markerLayerAdapters.address = {
    key: "address",
    label: "門牌點位",
    icon: "🏠",
    hasData: () => getAddressCount() > 0,
    count: () => getAddressCount(),
    visibleCount: () => getAddressVisibleCount(),
    isVisible: () => addressLayerMasterVisible && getAddressVisibleCount() > 0,
    setVisible: (v) => {
      addressLayerMasterVisible = Boolean(v);
      if (addressLayerMasterVisible && !state.marker && addressBookmarks.length > 0 && addressBookmarks.every(b => b.visible === false)) {
        addressBookmarks.forEach(b => b.visible = true);
        saveAddressBookmarks();
        renderAddressBookmarks();
      } else {
        updateAddressBookmarkLayers();
      }
    },
    getBounds: (includeHidden = false) => getAddressBounds(includeHidden),
    fitOnly: () => {
      window.__markerLayerAdapters.address.setVisible(true);
      const map = getMap();
      const b = getAddressBounds(false);
      if (map && b && b.isValid()) map.fitBounds(b, { padding: [50, 50], maxZoom: 19 });
    },
  };

  renderAddressBookmarks();
  (function bootAddressBookmarks(attempt=0){
    if (!getMap() && attempt<40) { setTimeout(()=>bootAddressBookmarks(attempt+1),100); return; }
    if (getMap()) {
      updateAddressBookmarkLayers();
      const map = getMap();
      map.on("click", ()=> { if(controls.panel?.classList.contains("is-open")) setPanelOpen(false); });
      map.on("dragstart zoomstart", ()=> { if(controls.panel?.classList.contains("is-open")) setPanelOpen(false); });
    }
  })();
})();
