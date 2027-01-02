/**
 * IndexedDB inspection-records storage utility.
 * Uses the existing APP_DATA_STORE_NAME ("appData") object store
 * with key: "inspection-records".
 *
 * Dual-writes to localStorage for backward compatibility.
 */
const INSPECTION_IDB_KEY = "inspection-records";
const IDB_VERSION_LS_KEY = "taipower_idb_version";
let _appDbPromise = null;

function readStoredAppDbVersion() {
  const defaultVer = (typeof window.__photoDbVersion === "function")
    ? window.__photoDbVersion()
    : (Number(window.PHOTO_DB_VERSION) || 3);
  let storedVer = 0;
  try { storedVer = Number(localStorage.getItem(IDB_VERSION_LS_KEY) || 0); } catch {}
  return Math.max(defaultVer, Number.isFinite(storedVer) ? storedVer : 0);
}

function rememberAppDbVersion(v) {
  const num = Number(v);
  if (!Number.isFinite(num) || num <= 0) return;
  try { localStorage.setItem(IDB_VERSION_LS_KEY, String(num)); } catch {}
  if (typeof window.__rememberPhotoDbVersion === "function") {
    try { window.__rememberPhotoDbVersion(num); } catch {}
  } else {
    window.PHOTO_DB_VERSION = num;
  }
}

function openSharedDbOnce(dbName, version, stores) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let blockTimer = null;
    let request;
    try {
      request = (version == null) ? indexedDB.open(dbName) : indexedDB.open(dbName, version);
    } catch (err) {
      reject(err);
      return;
    }
    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      if (blockTimer) { clearTimeout(blockTimer); blockTimer = null; }
      fn(arg);
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      // 升級時建全表：任一入口觸發升級都能補齊缺的表
      if (!db.objectStoreNames.contains(stores.PHOTO_STORE_NAME)) {
        db.createObjectStore(stores.PHOTO_STORE_NAME, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(stores.DRAFT_STORE_NAME)) {
        db.createObjectStore(stores.DRAFT_STORE_NAME, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(stores.APP_DATA_STORE_NAME)) {
        db.createObjectStore(stores.APP_DATA_STORE_NAME, { keyPath: "id" });
      }
    };
    request.onblocked = () => {
      console.warn("共用資料庫升級被阻擋：請關閉其他已開啟本站的分頁後再重整");
      if (!blockTimer) {
        blockTimer = setTimeout(() => {
          finish(reject, new Error("共用資料庫升級被阻擋（逾時 4 秒）"));
        }, 4000);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      rememberAppDbVersion(db.version);
      window.__appDb = db;
      db.onversionchange = () => {
        window.__appDb = null;
        _appDbPromise = null;
        db.close();
      };
      finish(resolve, db);
    };
    request.onerror = () => finish(reject, request.error || new Error("無法開啟 IndexedDB"));
  });
}

async function getAppDb() {
  if (window.__appDb) return window.__appDb;
  if (_appDbPromise) return _appDbPromise;
  const PHOTO_DB_NAME = window.PHOTO_DB_NAME || "taipower_inspection_photos_v2";
  const PHOTO_DB_VERSION = readStoredAppDbVersion();
  const stores = {
    PHOTO_STORE_NAME: window.PHOTO_STORE_NAME || "photos",
    DRAFT_STORE_NAME: window.DRAFT_STORE_NAME || "drafts",
    APP_DATA_STORE_NAME: window.APP_DATA_STORE_NAME || "appData",
  };
  _appDbPromise = openSharedDbOnce(PHOTO_DB_NAME, PHOTO_DB_VERSION, stores)
    .catch((err) => {
      if (err && err.name === "VersionError") {
        // 本機資料庫版本高於預設版號：改以不帶版號重開並記住真實版本
        return openSharedDbOnce(PHOTO_DB_NAME, null, stores);
      }
      throw err;
    })
    .catch((err) => {
      _appDbPromise = null;
      throw err;
    });
  return _appDbPromise;
}

// Expose shared DB handle for bookmark-db.js to reuse
window.__getSharedDb = getAppDb;

async function idbGetInspection() {
  const APP_DATA_STORE_NAME = window.APP_DATA_STORE_NAME || "appData";
  const db = await getAppDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(APP_DATA_STORE_NAME, "readonly");
    const req = tx.objectStore(APP_DATA_STORE_NAME).get(INSPECTION_IDB_KEY);
    tx.oncomplete = () => {
      const rec = req.result;
      if (!rec || !rec.value) { resolve(null); return; }
      const val = rec.value;
      if (typeof val === "object" && val !== null && !val.updatedAt && rec.updatedAt) {
        resolve({ ...val, updatedAt: Number(rec.updatedAt) || 0 });
      } else {
        resolve(val);
      }
    };
    tx.onerror = () => reject(tx.error || req?.error);
  });
}

async function idbPutInspection(value) {
  const APP_DATA_STORE_NAME = window.APP_DATA_STORE_NAME || "appData";
  const db = await getAppDb();
  const ts = (value && Number(value.updatedAt)) ? Number(value.updatedAt) : Date.now();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(APP_DATA_STORE_NAME, "readwrite");
    tx.objectStore(APP_DATA_STORE_NAME).put({ id: INSPECTION_IDB_KEY, value, updatedAt: ts });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Load inspection records from IndexedDB, falling back to localStorage.
 * Migrates to IndexedDB if only localStorage has data.
 */
async function loadInspectionRecords(storageKey, legacyKeys) {
  // Try IndexedDB first
  try {
    const data = await idbGetInspection();
    if (data && Array.isArray(data.folders) && Array.isArray(data.records)) return data;
  } catch {}
  // Fallback: migrate from localStorage
  try {
    let dataStr = localStorage.getItem(storageKey);
    if (!dataStr) {
      dataStr = legacyKeys.map(key => localStorage.getItem(key)).find(Boolean) || null;
    }
    if (dataStr) {
      const parsed = JSON.parse(dataStr);
      if (parsed && Array.isArray(parsed.folders) && Array.isArray(parsed.records)) {
        await saveInspectionRecords(storageKey, parsed);
        return parsed;
      }
    }
  } catch {}
  return null;
}

/**
 * Save inspection records to both IndexedDB and localStorage.
 */
async function saveInspectionRecords(storageKey, data) {
  try { await idbPutInspection(data); } catch {}
  try { localStorage.setItem(storageKey, JSON.stringify(data)); } catch {}
}

// Expose to window for main.js
window.__inspectionDB = { loadInspectionRecords, saveInspectionRecords };
