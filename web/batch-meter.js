/**
 * 批次電表清單標記模組 (Batch Meter Marker Module)
 * 專為台電抄表、換表、抽查、巡檢等任務打造之高階批次定位工具
 *
 * 核心功能：
 * 1. 智慧分流：
 *    - 有路名門牌地址 ➔ 國土測繪 (NLSC) 電子門牌定位用戶住家
 *    - 地號地址（段/小段/號）➔ 台電 CPS 圖號座標秒級反推現場電桿
 *    - 門牌查無結果 ➔ 自動由圖號座標保底定位，確保 100% 定位
 * 2. 視野淨化與醒目標註：
 *    - 自動隱藏底圖設備文字標籤，突顯批次解析之地址定位標記
 *    - 每顆電表浮動顯示專屬清晰標籤（#1 地址/電號/桿名）
 * 3. 電腦到手機無縫轉移：
 *    - 📱 產生 QR Code：手機相機一掃秒開，免登入免傳檔立即開始導航
 *    - ☁️ Google Drive 雲端同步：支援上傳至 Drive 與從 Drive 還原
 *    - ⭐ 轉存門牌收藏：一鍵併入現有門牌收藏體系
 */
(() => {
  "use strict";

/**
 * 批次電表獨立照片儲存與浮水印模組 (Batch Photo IndexedDB Storage Module)
 * 專屬於批次電表巡檢外勤拍照使用，徹底與 localStorage 及系統其他資料庫隔離 (Zero-Pollution)
 */
(() => {
  "use strict";

  const DB_NAME = "taipower_batch_meter_db";
  const DB_VERSION = 1;
  const STORE_NAME = "photos";

  let _dbPromise = null;

  function getDb() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
          store.createIndex("uid", "uid", { unique: false });
          store.createIndex("custNo", "custNo", { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          _dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        _dbPromise = null;
        reject(req.error || new Error("無法開啟批次照片資料庫"));
      };
    });
    return _dbPromise;
  }

  // 格式化當前時間字串：YYYY-MM-DD HH:mm:ss
  function formatNowTime() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  // 取得本地今日日期鍵 YYYY-MM-DD（避免 UTC toISOString 凌晨時差誤判）
  function getTodayLocalDateKey(baseDate = new Date()) {
    const d = baseDate instanceof Date ? baseDate : new Date(baseDate);
    if (Number.isNaN(d.getTime())) return getTodayLocalDateKey(new Date());
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // 解析單張照片的本地拍攝日期鍵 YYYY-MM-DD（無法解析回傳 "unknown"）
  function getBatchPhotoDateKey(photo) {
    if (!photo) return "unknown";
    const timeStr = String(photo.timeStr || photo.meta?.timeStr || "").trim();
    const match = timeStr.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (match) {
      const y = match[1];
      const m = String(Number(match[2])).padStart(2, "0");
      const day = String(Number(match[3])).padStart(2, "0");
      if (Number(m) >= 1 && Number(m) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
        return `${y}-${m}-${day}`;
      }
    }
    const ts = Number(photo.createdAt || photo.meta?.createdAt || 0);
    if (Number.isFinite(ts) && ts > 0) {
      const d = new Date(ts);
      if (!Number.isNaN(d.getTime())) {
        return getTodayLocalDateKey(d);
      }
    }
    return "unknown";
  }

  function formatDateTimeLocal(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    if (Number.isNaN(d.getTime())) return formatNowTime();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function parseExifDateString(str) {
    const m = String(str || "").trim().match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
    if (!m) return null;
    const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
    const hour = Number(m[4]), min = Number(m[5]), sec = Number(m[6]);
    if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const d = new Date(year, month - 1, day, hour, min, sec);
    if (Number.isNaN(d.getTime())) return null;
    return { createdAt: d.getTime(), timeStr: formatDateTimeLocal(d), source: "exif" };
  }

  // 純原生 JPEG EXIF 原拍攝時間讀取（相簿補傳舊照可自動歸類到實際拍照日；讀不到時安全退回）
  async function extractPhotoCaptureDate(fileOrBlob) {
    try {
      if (!fileOrBlob || typeof fileOrBlob.slice !== "function") return null;
      const headSize = Math.min(fileOrBlob.size || 0, 131072);
      if (headSize >= 16) {
        const buf = await fileOrBlob.slice(0, headSize).arrayBuffer();
        const view = new DataView(buf);
        if (view.getUint16(0, false) === 0xFFD8) {
          let offset = 2;
          while (offset + 4 <= view.byteLength) {
            const marker = view.getUint16(offset, false);
            offset += 2;
            if (marker === 0xFFE1) {
              if (offset + 8 > view.byteLength) break;
              const segLen = view.getUint16(offset, false);
              if (
                offset + 8 <= view.byteLength &&
                view.getUint32(offset + 2, false) === 0x45786966 &&
                view.getUint16(offset + 6, false) === 0x0000
              ) {
                const tiffStart = offset + 8;
                const segEnd = Math.min(view.byteLength, offset + segLen);
                if (tiffStart + 8 <= segEnd) {
                  const endianMark = view.getUint16(tiffStart, false);
                  const le = endianMark === 0x4949;
                  if (le || endianMark === 0x4D4D) {
                    const readAscii = (valOffset, count) => {
                      const start = tiffStart + valOffset;
                      if (count <= 0 || start < tiffStart || start + count > segEnd) return "";
                      let out = "";
                      for (let i = 0; i < count; i++) {
                        const ch = view.getUint8(start + i);
                        if (ch === 0) break;
                        out += String.fromCharCode(ch);
                      }
                      return out;
                    };
                    const readIfdTags = (ifdRelOffset) => {
                      const pos = tiffStart + ifdRelOffset;
                      if (pos < tiffStart || pos + 2 > segEnd) return null;
                      const count = view.getUint16(pos, le);
                      const tags = {};
                      for (let i = 0; i < count; i++) {
                        const entry = pos + 2 + i * 12;
                        if (entry + 12 > segEnd) break;
                        const tag = view.getUint16(entry, le);
                        const fieldType = view.getUint16(entry + 2, le);
                        const numValues = view.getUint32(entry + 4, le);
                        if (tag === 0x8769) {
                          tags.exifIfdOffset = view.getUint32(entry + 8, le);
                        } else if ((tag === 0x9003 || tag === 0x9004 || tag === 0x0132) && fieldType === 2 && numValues >= 19) {
                          const valRel = view.getUint32(entry + 8, le);
                          tags[tag] = readAscii(valRel, Math.min(numValues, 32));
                        }
                      }
                      return tags;
                    };
                    const ifd0Rel = view.getUint32(tiffStart + 4, le);
                    const ifd0 = readIfdTags(ifd0Rel);
                    if (ifd0) {
                      let exifTags = null;
                      if (Number.isFinite(ifd0.exifIfdOffset)) {
                        exifTags = readIfdTags(ifd0.exifIfdOffset);
                      }
                      const rawStr = exifTags?.[0x9003] || exifTags?.[0x9004] || ifd0[0x0132] || "";
                      const parsed = parseExifDateString(rawStr);
                      if (parsed) return parsed;
                    }
                  }
                }
              }
              break;
            } else if ((marker & 0xFF00) !== 0xFF00) {
              break;
            } else {
              if (offset + 2 > view.byteLength) break;
              const segLen = view.getUint16(offset, false);
              if (segLen < 2) break;
              offset += segLen;
            }
          }
        }
      }
      const lm = Number(fileOrBlob.lastModified);
      const nowMs = Date.now();
      if (Number.isFinite(lm) && lm > nowMs - 5 * 365 * 86400 * 1000 && lm <= nowMs + 5 * 60 * 1000) {
        return { createdAt: lm, timeStr: formatDateTimeLocal(new Date(lm)), source: "lastModified" };
      }
    } catch {}
    return null;
  }

  // 載入圖片轉為 HTMLImageElement
  function loadImage(fileOrBlob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(fileOrBlob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(err || new Error("圖片載入失敗"));
      };
      img.src = url;
    });
  }

  function wrapWatermarkSegments(ctx, segments, maxWidth) {
    const lines = [];
    let current = "";
    const pushCharWrapped = (str) => {
      let buf = "";
      for (const ch of str) {
        if (buf && ctx.measureText(buf + ch).width > maxWidth) {
          lines.push(buf);
          buf = ch;
        } else {
          buf += ch;
        }
      }
      return buf;
    };
    segments.filter(Boolean).forEach((seg) => {
      const candidate = current ? `${current} | ${seg}` : seg;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = ctx.measureText(seg).width <= maxWidth ? seg : pushCharWrapped(seg);
      }
    });
    if (current) lines.push(current);
    return lines;
  }

  function normalizeWatermarkMode(mode) {
    return (mode === "extend" || mode === "off" || mode === "overlay") ? mode : "overlay";
  }

  function isBatchPhotoClean(photo) {
    return Boolean(photo && (photo.watermarked === false || photo.meta?.watermarked === false));
  }

  function buildWatermarkLayout(ctx, targetW, meta = {}) {
    const formattedCust = formatCustNo(meta.custNo);
    const custNoText = formattedCust ? `電號: ${formattedCust}` : "";
    const timeText = meta.timeStr || formatNowTime();
    const addrText = meta.addr ? `地址: ${meta.addr}` : "";
    const codeText = meta.code ? `圖號: ${meta.code}` : "";
    const poleText = meta.pole ? `設備: ${meta.pole}` : "";
    const gpsText = meta.gps ? `GPS: ${meta.gps}` : "";

    const fontSize = Math.max(13, Math.round(targetW * 0.022));
    const subFontSize = Math.max(12, Math.round(fontSize * 0.88));
    const lineHeight1 = Math.round(fontSize * 1.38);
    const lineHeight2 = Math.round(subFontSize * 1.38);
    const padding = Math.max(10, Math.round(fontSize * 0.75));
    const maxTextW = Math.max(80, targetW - padding * 2);

    const font1 = `600 ${fontSize}px "Microsoft JhengHei", -apple-system, BlinkMacSystemFont, sans-serif`;
    const font2 = `400 ${subFontSize}px "Microsoft JhengHei", -apple-system, BlinkMacSystemFont, sans-serif`;

    ctx.font = font1;
    const lines1 = wrapWatermarkSegments(ctx, ["現場拍照", custNoText, `時間: ${timeText}`], maxTextW);

    ctx.font = font2;
    const addrLines = addrText ? wrapWatermarkSegments(ctx, [addrText], maxTextW) : [];
    const equipLines = wrapWatermarkSegments(ctx, [codeText, poleText, gpsText], maxTextW);
    const lines2 = [...addrLines, ...equipLines];

    const boxH = padding * 2 + lines1.length * lineHeight1 + lines2.length * lineHeight2;
    return {
      timeText,
      font1,
      font2,
      lineHeight1,
      lineHeight2,
      padding,
      lines1,
      lines2,
      boxH
    };
  }

  function drawWatermarkBar(ctx, targetW, baseImgH, mode, layout) {
    const isExtend = mode === "extend";
    const boxTop = isExtend ? baseImgH : Math.max(0, baseImgH - layout.boxH);
    const barHeight = isExtend ? layout.boxH : Math.max(0, baseImgH - boxTop);

    ctx.fillStyle = isExtend ? "#0f172a" : "rgba(0, 0, 0, 0.68)";
    ctx.fillRect(0, boxTop, targetW, barHeight);

    ctx.fillStyle = "#eab308";
    ctx.fillRect(0, boxTop, targetW, 3);

    ctx.textBaseline = "middle";
    let curY = boxTop + layout.padding;

    ctx.font = layout.font1;
    ctx.fillStyle = "#ffffff";
    layout.lines1.forEach((line) => {
      ctx.fillText(line, layout.padding, curY + layout.lineHeight1 * 0.5);
      curY += layout.lineHeight1;
    });

    ctx.font = layout.font2;
    ctx.fillStyle = "#f3f4f6";
    layout.lines2.forEach((line) => {
      ctx.fillText(line, layout.padding, curY + layout.lineHeight2 * 0.5);
      curY += layout.lineHeight2;
    });
  }

  // 拍照當下僅壓縮儲存乾淨原圖（1600px），時間/GPS/設備資訊鎖定於 meta
  async function compressCleanPhoto(fileOrBlob, meta = {}) {
    const img = await loadImage(fileOrBlob);
    const maxSide = 1600;
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;

    const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const timeText = meta.timeStr || formatNowTime();
    const blob = await new Promise((res) => {
      canvas.toBlob((b) => res(b), "image/jpeg", 0.85);
    });

    return {
      blob,
      width: targetW,
      height: targetH,
      size: blob.size,
      timeStr: timeText
    };
  }

  // 壓縮圖片並壓製現場防偽浮水印（保留相容介面）
  async function compressAndWatermark(fileOrBlob, meta = {}) {
    const img = await loadImage(fileOrBlob);
    const maxSide = 1600;
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;

    const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const layout = buildWatermarkLayout(ctx, targetW, meta);
    drawWatermarkBar(ctx, targetW, targetH, "overlay", layout);

    const blob = await new Promise((res) => {
      canvas.toBlob((b) => res(b), "image/jpeg", 0.85);
    });

    return {
      blob,
      width: targetW,
      height: targetH,
      size: blob.size,
      timeStr: layout.timeText
    };
  }

  // 單次輸出動態旋轉＋浮水印合成：先轉乾淨底圖，再正向水平壓字；舊版已燒錄照片自動跳過壓字
  async function renderBatchPhotoVariant(photo, options = {}) {
    if (!photo || !photo.blob) return null;
    const mode = normalizeWatermarkMode(options.watermarkMode ?? "overlay");
    const targetOrientation = options.targetOrientation || null;
    const shouldWatermark = (mode === "overlay" || mode === "extend") && isBatchPhotoClean(photo);
    const recMeta = options.recordMeta || {};
    const pMeta = photo.meta || {};
    const mergedMeta = {
      custNo: pMeta.custNo ?? photo.custNo ?? recMeta.custNo ?? "",
      addr: pMeta.addr ?? recMeta.addr ?? "",
      code: pMeta.code ?? recMeta.code ?? "",
      pole: pMeta.pole ?? recMeta.pole ?? "",
      gps: pMeta.gps ?? "",
      timeStr: photo.timeStr || pMeta.timeStr || ""
    };

    const img = await loadImage(photo.blob);
    const srcW = img.naturalWidth || img.width || Number(photo.width) || 0;
    const srcH = img.naturalHeight || img.height || Number(photo.height) || 0;
    if (!srcW || !srcH) {
      return { blob: photo.blob, width: 0, height: 0, rotated: false, watermarked: false };
    }

    const needsRotate = targetOrientation === "portrait"
      ? (srcW > srcH)
      : (targetOrientation === "landscape" ? (srcH > srcW) : false);

    if (!needsRotate && !shouldWatermark) {
      return { blob: photo.blob, width: srcW, height: srcH, rotated: false, watermarked: false };
    }

    const imgW = needsRotate ? srcH : srcW;
    const imgH = needsRotate ? srcW : srcH;

    let layout = null;
    let totalH = imgH;
    if (shouldWatermark) {
      const measureCanvas = document.createElement("canvas");
      const measureCtx = measureCanvas.getContext("2d");
      layout = buildWatermarkLayout(measureCtx, imgW, mergedMeta);
      if (mode === "extend") {
        totalH = imgH + layout.boxH;
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = imgW;
    canvas.height = totalH;
    const ctx = canvas.getContext("2d");

    if (needsRotate) {
      ctx.save();
      ctx.translate(srcH, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(img, 0, 0, srcW, srcH);
      ctx.restore();
    } else {
      ctx.drawImage(img, 0, 0, srcW, srcH);
    }

    if (shouldWatermark && layout) {
      drawWatermarkBar(ctx, imgW, imgH, mode, layout);
    }

    const blob = await new Promise((res) => {
      canvas.toBlob((b) => res(b || photo.blob), "image/jpeg", 0.88);
    });
    return {
      blob,
      width: canvas.width,
      height: canvas.height,
      rotated: needsRotate,
      watermarked: shouldWatermark
    };
  }

  function resolvePhotoOrderValue(photo) {
    const v = photo?.sortOrder ?? photo?.meta?.sortOrder;
    if (v === undefined || v === null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function sortBatchPhotos(list) {
    return [...(list || [])].sort((a, b) => {
      const oa = resolvePhotoOrderValue(a);
      const ob = resolvePhotoOrderValue(b);
      if (oa !== null && ob !== null && oa !== ob) return oa - ob;
      if (oa !== null && ob === null) return -1;
      if (oa === null && ob !== null) return 1;
      const ta = Number(a?.createdAt || a?.meta?.createdAt || 0);
      const tb = Number(b?.createdAt || b?.meta?.createdAt || 0);
      if (ta !== tb) return ta - tb;
      const rank = (t) => (t === "meter" ? 0 : t === "scene" ? 1 : 2);
      const ra = rank(a?.type);
      const rb = rank(b?.type);
      if (ra !== rb) return ra - rb;
      return String(a?.id || "").localeCompare(String(b?.id || ""));
    });
  }

  function resolveBatchPhotoUid(photo) {
    if (photo && photo.uid) return photo.uid;
    const parts = String(photo?.id || "").split("_");
    parts.pop();
    return parts.join("_");
  }

  // 模組公開 API
  const BatchPhotoDB = {
    sortPhotos: sortBatchPhotos,
    resolveUid: resolveBatchPhotoUid,
    isPhotoClean: isBatchPhotoClean,
    renderPhotoVariant: renderBatchPhotoVariant,
    getPhotoDateKey: getBatchPhotoDateKey,
    getTodayDateKey: getTodayLocalDateKey,
    extractPhotoCaptureDate: extractPhotoCaptureDate,

    // 儲存照片 (相容舊版 "meter"/"scene" 並支援多張拍照自動編號；預設乾淨留底、輸出動態合成浮水印)
    async savePhoto(uid, custNo, type, fileOrBlob, meta = {}) {
      if (!uid) throw new Error("缺少唯一識別碼 (UID)");
      const rawType = String(type || "auto").trim();
      const isLegacy = rawType === "meter" || rawType === "scene";
      const slotKey = isLegacy
        ? rawType
        : ("p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
      const createdAt = Number(meta.createdAt) || Date.now();
      const rawOrder = meta.sortOrder;
      const hasOrder = rawOrder !== undefined && rawOrder !== null && rawOrder !== "" && Number.isFinite(Number(rawOrder));
      const soloPage = Boolean(meta.soloPage);

      const { skipAutoRefresh, ...cleanMeta } = meta || {};
      const mergedMeta = { ...cleanMeta, uid, custNo, type: slotKey, createdAt, watermarked: false, soloPage };
      if (hasOrder) mergedMeta.sortOrder = Number(rawOrder);
      const processed = await compressCleanPhoto(fileOrBlob, mergedMeta);
      mergedMeta.timeStr = processed.timeStr;

      const record = {
        id: `${uid}_${slotKey}`,
        uid,
        custNo: custNo || "",
        type: slotKey,
        blob: processed.blob,
        width: processed.width,
        height: processed.height,
        size: processed.size,
        createdAt,
        timeStr: processed.timeStr,
        watermarked: false,
        soloPage,
        meta: mergedMeta
      };
      if (hasOrder) record.sortOrder = Number(rawOrder);

      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = async () => {
          if (!skipAutoRefresh) {
            try {
              if (typeof window.__refreshBatchPhotoSlots === "function") {
                await window.__refreshBatchPhotoSlots(uid);
              } else if (typeof refreshBatchPhotoSlotsForUid === "function") {
                await refreshBatchPhotoSlotsForUid(uid);
              }
            } catch (e) {}
          }
          resolve(record);
        };
        tx.onerror = () => reject(tx.error);
      });
    },

    // 取得單張照片 (支援完整 id 或舊版 slot type)
    async getPhoto(uid, idOrType) {
      if (!idOrType) return null;
      const key = String(idOrType);
      const targetId = (uid && !key.startsWith(`${uid}_`)) ? `${uid}_${key}` : key;
      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(targetId);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    },

    // 依拍照時間排序取得指定電表的所有照片陣列
    async getPhotoListForUid(uid) {
      if (!uid) return [];
      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        if (store.indexNames.contains("uid")) {
          const req = store.index("uid").getAll(uid);
          req.onsuccess = () => resolve(sortBatchPhotos(req.result || []));
          req.onerror = () => reject(req.error);
        } else {
          const req = store.getAll();
          req.onsuccess = () => {
            const list = (req.result || []).filter(p => resolveBatchPhotoUid(p) === uid);
            resolve(sortBatchPhotos(list));
          };
          req.onerror = () => reject(req.error);
        }
      });
    },

    // 相容舊版介面：取得指定電表照片 { meter, scene, list }
    async getPhotosForUid(uid) {
      const list = await this.getPhotoListForUid(uid);
      return {
        meter: list.find(p => p.type === "meter") || list[0] || null,
        scene: list.find(p => p.type === "scene") || list[1] || null,
        list
      };
    },

    // 取得資料庫中全部照片記錄清單
    async getAllPhotos() {
      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    },

    // 刪除指定照片 (支援完整 id 或舊版 slot type)
    async deletePhoto(uid, idOrType) {
      if (!idOrType) return;
      const key = String(idOrType);
      const targetId = (uid && !key.startsWith(`${uid}_`)) ? `${uid}_${key}` : key;
      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(targetId);
        tx.oncomplete = async () => {
          try {
            if (uid && typeof window.__refreshBatchPhotoSlots === "function") {
              await window.__refreshBatchPhotoSlots(uid);
            } else if (uid && typeof refreshBatchPhotoSlotsForUid === "function") {
              await refreshBatchPhotoSlotsForUid(uid);
            }
          } catch (e) {}
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      });
    },

    // 刪除指定電表之所有照片（不限張數）
    async deletePhotosForUid(uid) {
      if (!uid) return;
      const list = await this.getPhotoListForUid(uid);
      if (!list.length) return;
      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        list.forEach(p => store.delete(p.id));
        tx.oncomplete = async () => {
          try {
            if (typeof window.__refreshBatchPhotoSlots === "function") {
              await window.__refreshBatchPhotoSlots(uid);
            }
          } catch (e) {}
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      });
    },

    // 清空批次照片資料庫全部內容
    async clearAllPhotos() {
      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = async () => {
          try {
            if (typeof window.__refreshAllBatchPhotoSlots === "function") {
              await window.__refreshAllBatchPhotoSlots();
            }
          } catch (e) {}
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      });
    },

    // 批次匯入照片 (供雲端 Drive / ZIP 還原時使用)
    async importPhotoEntries(entries = []) {
      if (!Array.isArray(entries) || !entries.length) return 0;
      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        let count = 0;
        for (const entry of entries) {
          if (entry && entry.id && entry.blob) {
            store.put(entry);
            count++;
          }
        }
        tx.oncomplete = () => resolve(count);
        tx.onerror = () => reject(tx.error);
      });
    },

    // 更新單張照片之排版／順序屬性（不更動原圖 blob 與拍攝時間）
    async updatePhotoMeta(uid, photoId, patch = {}) {
      if (!photoId) return null;
      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(photoId);
        let updated = null;
        getReq.onsuccess = () => {
          const rec = getReq.result;
          if (!rec) return;
          const nextMeta = { ...(rec.meta || {}) };
          if (Object.prototype.hasOwnProperty.call(patch, "soloPage")) {
            rec.soloPage = Boolean(patch.soloPage);
            nextMeta.soloPage = rec.soloPage;
          }
          if (Object.prototype.hasOwnProperty.call(patch, "sortOrder")) {
            if (patch.sortOrder === null || patch.sortOrder === undefined) {
              delete rec.sortOrder;
              delete nextMeta.sortOrder;
            } else {
              rec.sortOrder = Number(patch.sortOrder);
              nextMeta.sortOrder = rec.sortOrder;
            }
          }
          rec.meta = nextMeta;
          updated = rec;
          store.put(rec);
        };
        tx.oncomplete = async () => {
          const targetUid = uid || (updated ? resolveBatchPhotoUid(updated) : "");
          if (targetUid) {
            try {
              if (typeof window.__refreshBatchPhotoSlots === "function") {
                await window.__refreshBatchPhotoSlots(targetUid);
              }
            } catch {}
          }
          resolve(updated);
        };
        tx.onerror = () => reject(tx.error);
      });
    },

    // 依指定 ID 陣列寫入確定性自訂排序 (sortOrder = 0, 1, 2...)
    async reorderPhotos(uid, orderedIds = []) {
      if (!uid || !Array.isArray(orderedIds) || !orderedIds.length) return [];
      const currentList = await this.getPhotoListForUid(uid);
      const byId = new Map(currentList.map(p => [p.id, p]));
      const finalList = [];
      orderedIds.forEach(id => {
        if (byId.has(id)) {
          finalList.push(byId.get(id));
          byId.delete(id);
        }
      });
      byId.forEach(p => finalList.push(p));

      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        finalList.forEach((rec, idx) => {
          rec.sortOrder = idx;
          rec.meta = { ...(rec.meta || {}), sortOrder: idx };
          store.put(rec);
        });
        tx.oncomplete = async () => {
          try {
            if (typeof window.__refreshBatchPhotoSlots === "function") {
              await window.__refreshBatchPhotoSlots(uid);
            }
          } catch {}
          resolve(finalList);
        };
        tx.onerror = () => reject(tx.error);
      });
    },

    // 統計指定清單（或全部）照片張數與位元組用量
    async getStorageStats(validUids = null) {
      const all = await this.getAllPhotos();
      const uidSet = validUids instanceof Set ? validUids : (Array.isArray(validUids) ? new Set(validUids) : null);
      let count = 0;
      let bytes = 0;
      (all || []).forEach(p => {
        if (!p || !p.blob) return;
        const pUid = resolveBatchPhotoUid(p);
        if (uidSet && !uidSet.has(pUid)) return;
        count++;
        bytes += Number(p.size || p.blob.size) || 0;
      });
      return { count, bytes };
    },

    // 依 UID 前綴計算專屬照片張數（僅讀索引 count，不載入 Blob）
    async countPhotosByPrefix(prefix) {
      const pfx = String(prefix || "");
      if (!pfx) return 0;
      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        if (store.indexNames.contains("uid") && typeof IDBKeyRange !== "undefined") {
          const range = IDBKeyRange.bound(pfx, pfx + "\uffff");
          const req = store.index("uid").count(range);
          req.onsuccess = () => resolve(Number(req.result) || 0);
          req.onerror = () => reject(req.error);
        } else {
          let count = 0;
          const req = store.openCursor();
          req.onsuccess = (e) => {
            const cursor = e.target.result;
            if (!cursor) { resolve(count); return; }
            if (resolveBatchPhotoUid(cursor.value).startsWith(pfx)) count++;
            cursor.continue();
          };
          req.onerror = () => reject(req.error);
        }
      });
    },

    // 依 UID 前綴刪除專屬照片（使用索引鍵游標刪除，不讀 Blob 避免手機記憶體爆量殘留）
    async deletePhotosByPrefix(prefix) {
      const pfx = String(prefix || "");
      if (!pfx) return 0;
      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        let deleted = 0;
        if (store.indexNames.contains("uid") && typeof IDBKeyRange !== "undefined") {
          const range = IDBKeyRange.bound(pfx, pfx + "\uffff");
          const req = store.index("uid").openKeyCursor(range);
          req.onsuccess = (e) => {
            const cursor = e.target.result;
            if (!cursor) return;
            store.delete(cursor.primaryKey);
            deleted++;
            cursor.continue();
          };
          req.onerror = () => reject(req.error);
        } else {
          const req = store.openCursor();
          req.onsuccess = (e) => {
            const cursor = e.target.result;
            if (!cursor) return;
            if (resolveBatchPhotoUid(cursor.value).startsWith(pfx)) {
              cursor.delete();
              deleted++;
            }
            cursor.continue();
          };
          req.onerror = () => reject(req.error);
        }
        tx.oncomplete = () => resolve(deleted);
        tx.onerror = () => reject(tx.error || new Error("IndexedDB 刪除交易失敗"));
        tx.onabort = () => reject(tx.error || new Error("IndexedDB 刪除交易遭中止"));
      });
    },

    // 清空個人非分享照片（保留進行中的派工分享照片）
    async clearOwnPhotos() {
      const db = await getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        let deleted = 0;
        req.onsuccess = () => {
          const rows = req.result || [];
          rows.forEach((row) => {
            const rUid = resolveBatchPhotoUid(row);
            if (!rUid.startsWith("share_") && row && row.id) {
              store.delete(row.id);
              deleted++;
            }
          });
        };
        tx.oncomplete = () => resolve(deleted);
        tx.onerror = () => reject(tx.error);
      });
    }
  };

  window.BatchPhotoDB = BatchPhotoDB;
})();



  function showToast(msg, type) {
    const el = document.createElement("div");
    el.textContent = msg;
    Object.assign(el.style, {
      position: "fixed", bottom: "80px", left: "50%", transform: "translateX(-50%)",
      padding: "10px 20px", borderRadius: "8px", fontSize: "14px", fontWeight: "700",
      color: "#fff", zIndex: "99999", opacity: "0", transition: "opacity 0.3s ease",
      pointerEvents: "none", maxWidth: "90vw", textAlign: "center",
      background: type === "error" ? "#dc2626" : type === "dup" ? "#d97706" : "#0f766e",
      boxShadow: "0 4px 12px rgba(0,0,0,0.25)"
    });
    document.body.appendChild(el);
    requestAnimationFrame(() => { el.style.opacity = "1"; });
    setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 300); }, 2400);
  }

  function escapeHtml(v) {
    return String(v ?? "").replace(/[&<>'"]/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
    }[c]));
  }

  function getMap() {
    const candidate = window.__v2LeafletMap || window.map;
    return candidate && typeof candidate.getPane === "function" ? candidate : null;
  }

  // 導航連結：100% 與台南巡檢設備、門牌導航一致，直接以 WGS84 精確座標傳入 Google Maps
  function googleNavUrl(lat, lng) {
    const nLat = Number(lat);
    const nLng = Number(lng);
    const query = (Number.isFinite(nLat) && Number.isFinite(nLng))
      ? `${nLat.toFixed(6)},${nLng.toFixed(6)}`
      : `${lat},${lng}`;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }

  // 門牌與設備導航統一依座標導航，徹底確保現場點位精準直達
  function googleAddrNavUrl(addr, lat, lng) {
    return googleNavUrl(lat, lng);
  }

  // 依位數格式化電號顯示（11位: 00-00-0000-00-0、9位: 00-0000-00-0、8位: 00-0000-00）
  // 僅供介面顯示使用，底層原始資料完全不變動
  function formatCustNo(val) {
    if (!val) return "";
    const s = String(val).trim();
    const digits = s.replace(/\D/g, "");
    if (digits.length === 11) {
      return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4, 8)}-${digits.slice(8, 10)}-${digits.slice(10, 11)}`;
    } else if (digits.length === 9) {
      return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6, 8)}-${digits.slice(8, 9)}`;
    } else if (digits.length === 8) {
      return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6, 8)}`;
    }
    return s;
  }

  // 取得該筆記錄之完整自訂欄位清單（過濾掉頂部已常駐顯示之核心基礎欄位）
  function getAllCustomFields(r) {
    if (!r) return [];
    const list = [];
    const seen = new Set();
    const skipKeys = new Set([
      "電號", "custno", "用電地址", "地址", "addr", "address",
      "土木設備", "桿名", "設備", "pole", "圖號座標", "圖號", "code", "定位型態"
    ]);

    if (r.extra && typeof r.extra === "object") {
      for (const [k, v] of Object.entries(r.extra)) {
        const cleanK = String(k || "").trim();
        const cleanV = String(v ?? "").trim();
        if (!cleanK || !cleanV) continue;
        if (skipKeys.has(cleanK.toLowerCase()) || skipKeys.has(cleanK)) continue;
        seen.add(cleanK);
        list.push({ key: cleanK, val: cleanV });
      }
    }

    // 補齊可能未在 extra 但已解析出之 meterNo 或 inspectTerm
    if (r.meterNo && !seen.has("電表表號") && !seen.has("表號")) {
      list.push({ key: "電表表號", val: String(r.meterNo).trim() });
    }
    if (r.inspectTerm && !seen.has("檢定期限") && !seen.has("檢定")) {
      list.push({ key: "檢定期限", val: String(r.inspectTerm).trim() });
    }

    return list;
  }

  async function ensureXLSX() {
    if (window.XLSX) return window.XLSX;
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.sheetjs.com/xlsx-0.20.1/package/dist/xlsx.full.min.js";
      script.onload = () => resolve(window.XLSX);
      script.onerror = () => reject(new Error("無法載入 Excel 處理模組"));
      document.head.appendChild(script);
    });
  }

  // 判定是否為「地號」或無門牌林班地（例如：永就段911號、新化段太子廟小段2334號、中山路歸仁北段1426之96號、玉井事業區第106林班）
  function isLandParcelAddress(addr) {
    if (!addr) return false;
    const s = String(addr).normalize("NFKC").trim();
    if (/(?:林班|事業區)/.test(s)) return true;
    // 含有「段」、「小段」或「地號」，且「沒有」路、街、大道
    if (/(?:段|小段|地號)/.test(s)) {
      if (!/(?:路|街|大道)/.test(s)) return true;
    }
    // 含有縣市區後直接接地段號（無一般路名）
    if (!/(?:路|街|巷|弄|大道)/.test(s) && /(?:段|小段)/.test(s)) {
      return true;
    }
    // 混合路名＋非數字段名（僅檢查「號」之前，避免誤傷「號一樓左半段」「號前半段」等附記）
    const beforeNo = s.includes("號") ? s.slice(0, s.indexOf("號")) : s;
    if (/[^一二三四五六七八九十\d第]段(?![路街巷弄])/.test(beforeNo)) {
      return true;
    }
    return false;
  }

  // 解析地號地址之縣市／行政區／地段／地號，供 Popup 與卡片「🗺️ 查地號」按鈕按需連動地籍圖查詢
  function parseLandParcelInfo(addr) {
    if (!addr || !isLandParcelAddress(addr)) return null;
    const clean = cleanAddrStr(addr);
    if (!clean || /(?:林班|事業區)/.test(clean)) return null;

    let s = clean
      .replace(/^\d{3,6}(?=[\u4e00-\u9fff])/, "")
      .replace(/[（(][^()（）]*[)）]/g, "")
      .replace(/\s+/g, "");

    const { county, district } = extractCountyDistrict(s);
    const cityName = (county || "台南市").replace(/^台/, "臺");
    const townName = district || "";

    if (county && s.startsWith(county)) s = s.slice(county.length);
    if (townName && s.startsWith(townName)) s = s.slice(townName.length);
    // 僅在「里」後方不緊接「段」時才移除里名，避免誤截「佳里段」
    s = s.replace(/^[\u4e00-\u9fff]{1,4}?里(?:\d+鄰)?(?!段)/, "");

    const m = s.match(/([\u4e00-\u9fff]{1,10}?段(?:[\u4e00-\u9fff一二三四五六七八九十]{1,10}?小段)?)(?:地號)?(\d{1,4})(?:[-之](\d{1,4}))?(?:地?號)?/);
    if (!m) return null;

    let sectionName = m[1];
    const rm = sectionName.match(/(?:路|街|大道)(.+)$/);
    if (rm) sectionName = rm[1];

    const p1Num = Number.parseInt(m[2], 10);
    if (!Number.isFinite(p1Num) || p1Num <= 0) return null;
    const p2Num = m[3] ? Number.parseInt(m[3], 10) : 0;
    const parcelNo = (Number.isFinite(p2Num) && p2Num > 0) ? `${p1Num}-${p2Num}` : String(p1Num);

    return { cityName, townName, sectionName, parcelNo };
  }

  window.__lookupBatchCadastre = function (uid) {
    const r = state.records.find(x => x.uid === uid);
    if (!r) return;
    const info = parseLandParcelInfo(r.addr);
    if (!info) {
      showToast("此地址無法解析地段與地號", "error");
      return;
    }
    if (typeof window.__v2CadastreLookup !== "function") {
      showToast("地籍查詢模組尚未就緒，請稍後再試", "error");
      return;
    }
    if (typeof window.__closeFloatingPanels === "function") {
      window.__closeFloatingPanels();
    }
    getMap()?.closePopup();
    window.__v2CadastreLookup(info);
  };

  // 電子門牌經緯度查詢（支援 Adapter 與 GAS JSONP 雙通道，含冷啟動保護與自動重試）
  function gasJsonpDoorplateSingle(addr, timeoutMs = 12000) {
    return new Promise((resolve) => {
      const gasBase = String(window.CADASTRE_GAS_URL || "").trim();
      if (!gasBase) return resolve(null);
      const cb = `__bm_gas_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const script = document.createElement("script");
      const timer = setTimeout(() => { cleanup(); resolve(null); }, timeoutMs);
      const cleanup = () => {
        try { delete window[cb]; } catch (e) {}
        if (script.parentNode) script.remove();
        clearTimeout(timer);
      };
      window[cb] = (data) => {
        cleanup();
        resolve(data);
      };
      script.onerror = () => { cleanup(); resolve(null); };
      const usp = new URLSearchParams({ action: "addrGeo", word: addr, callback: cb });
      script.src = gasBase + "?" + usp.toString();
      document.head.appendChild(script);
    });
  }

  // 批次門牌查詢能力偵測（null=未測、true=支援、false=舊版GAS自動降級）
  let gasBatchApiSupported = null;

  function buildDoorplateBatchChunks(entries, maxItems = 12, maxUrlLen = 1900) {
    const gasBase = String(window.CADASTRE_GAS_URL || "").trim();
    const baseLen = gasBase.length + 90; // 預留 action、words= 與 callback 參數長度
    const chunks = [];
    let current = [];
    let currentEncodedLen = 0;

    for (const entry of entries) {
      const safeWord = String(entry.queryAddr || "").replace(/\|/g, "");
      if (!safeWord) continue;
      const encLen = encodeURIComponent(safeWord).length + 3; // +3 預留 %7C 分隔符
      if (
        current.length > 0 &&
        (current.length >= maxItems || (baseLen + currentEncodedLen + encLen) > maxUrlLen)
      ) {
        chunks.push(current);
        current = [];
        currentEncodedLen = 0;
      }
      current.push({ cacheKey: entry.cacheKey, queryAddr: safeWord });
      currentEncodedLen += encLen;
    }
    if (current.length > 0) chunks.push(current);
    return chunks;
  }

  function gasJsonpDoorplateBatch(words, timeoutMs = 25000) {
    return new Promise((resolve) => {
      const gasBase = String(window.CADASTRE_GAS_URL || "").trim();
      if (!gasBase || !Array.isArray(words) || words.length === 0) {
        return resolve({ status: "error" });
      }
      const cb = `__bm_gasb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const script = document.createElement("script");
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ status: "error" });
      }, timeoutMs);
      const cleanup = () => {
        try { delete window[cb]; } catch (e) {}
        if (script.parentNode) script.remove();
        clearTimeout(timer);
      };
      window[cb] = (data) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (data && data.ok === true && data.items && typeof data.items === "object") {
          gasBatchApiSupported = true;
          return resolve({
            status: "ok",
            items: data.items,
            cacheHits: Number(data.cacheHits) || 0
          });
        }
        if (data && data.ok === false && /只支援|INVALID_ACTION/i.test(String(data.error || ""))) {
          gasBatchApiSupported = false;
          return resolve({ status: "unsupported" });
        }
        resolve({ status: "error" });
      };
      script.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ status: "error" });
      };
      const usp = new URLSearchParams({ action: "addrGeoBatch", words: words.join("|"), callback: cb });
      script.src = gasBase + "?" + usp.toString();
      document.head.appendChild(script);
    });
  }

  function hasNonEmptyDoorplateResults(data) {
    return Boolean(data && (data.ok || Array.isArray(data.results)) && Array.isArray(data.results) && data.results.length > 0);
  }

  function isValidDoorplateResponse(data) {
    return Boolean(data && (data.ok || Array.isArray(data.results)));
  }

  function gasJsonpDoorplateAutoComplete(word, timeoutMs = 8000) {
    return new Promise((resolve) => {
      const gasBase = String(window.CADASTRE_GAS_URL || "").trim();
      if (!gasBase || !word) return resolve([]);
      const cb = `__bm_gasa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const script = document.createElement("script");
      const timer = setTimeout(() => { cleanup(); resolve([]); }, timeoutMs);
      const cleanup = () => {
        try { delete window[cb]; } catch (e) {}
        if (script.parentNode) script.remove();
        clearTimeout(timer);
      };
      window[cb] = (data) => {
        cleanup();
        if (data && data.ok !== false && Array.isArray(data.results)) {
          resolve(data.results.map(String).filter(Boolean));
        } else {
          resolve([]);
        }
      };
      script.onerror = () => { cleanup(); resolve([]); };
      const usp = new URLSearchParams({ action: "addr", word, callback: cb });
      script.src = gasBase + "?" + usp.toString();
      document.head.appendChild(script);
    });
  }

  function buildAutoCompleteQueries(queryAddr) {
    const out = [];
    const push = (w) => {
      const s = String(w || "").trim();
      if (s && !out.includes(s)) out.push(s);
    };
    const { county, district } = extractCountyDistrict(queryAddr);
    const village = extractVillage(queryAddr);
    const street = extractStreetOrVillage(queryAddr);
    const lane = extractLane(queryAddr);
    const alley = extractAlley(queryAddr);
    const num = extractDoorplateNumber(queryAddr);
    const hasRoad = /(?:路|街|大道)/.test(street);

    if (!hasRoad && (village || street) && num) {
      const hamlet = street || village.replace(/里$/, "");
      const base = (county || "台南市") + district + hamlet;
      if (num.sub) {
        push(`${base}${num.parent}之${num.sub}`);
        push(`${base}${num.parent}號之${num.sub}`);
      } else {
        push(`${base}${num.parent}號`);
      }
    } else if (hasRoad) {
      const acPrefix = county ? "" : "台南市";
      if (alley) {
        const idx = queryAddr.indexOf("弄");
        if (idx !== -1) push(acPrefix + queryAddr.slice(0, idx + 1));
      } else if (lane) {
        const idx = queryAddr.indexOf("巷");
        if (idx !== -1) push(acPrefix + queryAddr.slice(0, idx + 1));
      } else if (num && num.sub) {
        push(acPrefix + queryAddr.replace(/(\d+)-(\d+)號$/, "$1號之$2"));
      } else {
        push(acPrefix + queryAddr);
      }
    }
    return out.slice(0, 2);
  }

  function pickBestAutoCompleteCandidate(queryAddr, acList) {
    if (!Array.isArray(acList) || acList.length === 0) return "";
    const pseudoItems = acList
      .map(addr => String(addr || "").trim())
      .filter(Boolean)
      .map(address => ({ address, x: 120.3, y: 23.0 }));
    const matched = findBestDoorplateMatch(queryAddr, pseudoItems, null);
    return matched ? matched.address : "";
  }

  async function gasJsonpDoorplate(queryAddr, rawAddr = "") {
    const isExactHit = (d) =>
      hasNonEmptyDoorplateResults(d) && hasExactFullDoorplateMatch(queryAddr, d.results);
    const isParentHit = (d) =>
      hasNonEmptyDoorplateResults(d) && hasVerifiedDoorplateMatch(queryAddr, d.results);

    const variants = [];
    const pushVariant = (w) => {
      const s = String(w || "").trim();
      if (s && !variants.includes(s)) variants.push(s);
    };

    // 第 1 順位：乾淨無郵遞區號標準主門牌（台南市...）
    pushVariant(queryAddr);
    // 第 2 順位：台 ↔ 臺 異體字交換（可繞開 NLSC 異體字索引差異，例如「台」僅回 154號之3、「臺」回完整含正門牌 154號）
    if (queryAddr.includes("台")) {
      pushVariant(queryAddr.replace(/台/g, "臺"));
    } else if (queryAddr.includes("臺")) {
      pushVariant(queryAddr.replace(/臺/g, "台"));
    }
    // 第 3 順位：優先確保 3 碼郵遞區號變體一定進入前 3 次嘗試（無縣市者優先補「台南市」）
    const { county } = extractCountyDistrict(queryAddr);
    const zipVariant = buildZipDoorplateQuery(queryAddr);
    if (!county) {
      pushVariant("台南市" + queryAddr);
    }
    if (zipVariant) pushVariant(zipVariant);
    // 後備順位（若前 3 順位不足時補入）
    const cleanRaw = rawAddr ? cleanAddrStr(rawAddr) : "";
    if (cleanRaw && cleanRaw.includes("號")) pushVariant(cleanRaw);
    if (queryAddr.includes("號")) pushVariant(queryAddr + "1樓");

    const tries = variants.slice(0, 3);
    const timeouts = [12000, 10000, 8000];
    const delays = [0, 800, 500];
    let lastData = null;
    let bestParentResults = [];

    for (let i = 0; i < tries.length; i++) {
      if (delays[i] > 0) await new Promise(r => setTimeout(r, delays[i]));
      const d = await gasJsonpDoorplateSingle(tries[i], timeouts[i]);
      if (isExactHit(d)) {
        return { data: d, hadTransportError: false };
      }
      if (isParentHit(d)) {
        bestParentResults = mergeDoorplateResults(bestParentResults, trimDoorplateResults(d.results));
      }
      if (d) lastData = d;
    }

    // 第 2 階段救援：前 3 次 QuerySearch 皆未達「完整門牌完全相符」時，以國土測繪 AutoComplete（action=addr）
    // 反查官方正式索引門牌字串，再回查 QuerySearch（並自動嘗試去「鄰」字串以繞開 NLSC 鄰別偏差）
    const acQueries = buildAutoCompleteQueries(queryAddr);
    for (let i = 0; i < acQueries.length; i++) {
      if (i > 0) await new Promise(r => setTimeout(r, 200));
      const acList = await gasJsonpDoorplateAutoComplete(acQueries[i], 8000);
      const officialAddr = pickBestAutoCompleteCandidate(queryAddr, acList);
      if (officialAddr) {
        const d1 = await gasJsonpDoorplateSingle(officialAddr, 10000);
        if (isExactHit(d1)) {
          return { data: d1, hadTransportError: false };
        }
        if (isParentHit(d1)) {
          bestParentResults = mergeDoorplateResults(bestParentResults, trimDoorplateResults(d1.results));
        }
        if (d1) lastData = d1;
        if (/[０-９\d]+鄰/.test(officialAddr)) {
          const noLin = officialAddr.replace(/[０-９\d]+鄰/g, "");
          const d2 = await gasJsonpDoorplateSingle(noLin, 10000);
          if (isExactHit(d2)) {
            return { data: d2, hadTransportError: false };
          }
          if (isParentHit(d2)) {
            bestParentResults = mergeDoorplateResults(bestParentResults, trimDoorplateResults(d2.results));
          }
          if (d2) lastData = d2;
        }
        break;
      }
    }

    // 若國土測繪確實無正門牌、僅存在同母號子門牌，保留合併後之子門牌候選（交由上層 300m 檢核）
    if (bestParentResults.length > 0) {
      return { data: { ok: true, results: bestParentResults }, hadTransportError: false };
    }
    return { data: lastData, hadTransportError: !isValidDoorplateResponse(lastData) };
  }

  // 建立門牌與桿號查詢快取，避免重複地址反覆呼叫網路
  const doorplateCache = new Map();
  const doorplateInFlight = new Map();
  const poleSearchCache = new Map();

  function trimDoorplateResults(results) {
    if (!Array.isArray(results)) return [];
    const out = [];
    for (let i = 0; i < results.length && out.length < 25; i++) {
      const it = results[i];
      const x = it && it.x !== null && it.x !== "" ? Number(it.x) : NaN;
      const y = it && it.y !== null && it.y !== "" ? Number(it.y) : NaN;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        out.push({ x, y, address: String((it && it.address) || "") });
      }
    }
    return out;
  }

  // 持久層門牌快取（v4 獨立 IndexedDB：禁止僅命中子門牌即提早快取／結束，必須先嘗試「臺」與 AutoComplete；自動刪除舊版 v1/v2/v3）
  const DoorplateGeoCache = (() => {
    const DB_NAME = "taipower_doorplate_cache_v4";
    const DB_VERSION = 1;
    const STORE = "doorplates";
    const TTL_MS = 90 * 24 * 60 * 60 * 1000;
    const MAX_ENTRIES = 20000;
    let dbPromise = null;

    try {
      if (typeof indexedDB !== "undefined" && indexedDB && typeof indexedDB.deleteDatabase === "function") {
        indexedDB.deleteDatabase("taipower_doorplate_cache_v1");
        indexedDB.deleteDatabase("taipower_doorplate_cache_v2");
        indexedDB.deleteDatabase("taipower_doorplate_cache_v3");
      }
    } catch {}

    function open() {
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((resolve) => {
        try {
          if (typeof indexedDB === "undefined" || !indexedDB) return resolve(null);
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE)) {
              const store = db.createObjectStore(STORE, { keyPath: "key" });
              store.createIndex("updatedAt", "updatedAt", { unique: false });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
          req.onblocked = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
      return dbPromise;
    }

    async function get(key) {
      if (!key) return null;
      const db = await open();
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE, "readonly");
          const req = tx.objectStore(STORE).get(key);
          req.onsuccess = () => {
            const rec = req.result;
            if (!rec || !Array.isArray(rec.results) || rec.results.length === 0) return resolve(null);
            if (!Number.isFinite(rec.updatedAt) || (Date.now() - rec.updatedAt) >= TTL_MS) return resolve(null);
            const trimmed = trimDoorplateResults(rec.results);
            resolve(trimmed.length > 0 ? trimmed : null);
          };
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }

    async function set(key, results) {
      if (!key) return false;
      const trimmed = trimDoorplateResults(results);
      if (trimmed.length === 0) return false;
      const db = await open();
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE, "readwrite");
          tx.objectStore(STORE).put({ key, results: trimmed, updatedAt: Date.now() });
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    }

    async function count() {
      const db = await open();
      if (!db) return 0;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE, "readonly");
          const req = tx.objectStore(STORE).count();
          req.onsuccess = () => resolve(Number(req.result) || 0);
          req.onerror = () => resolve(0);
        } catch {
          resolve(0);
        }
      });
    }

    async function clear() {
      const db = await open();
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE, "readwrite");
          tx.objectStore(STORE).clear();
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    }

    async function pruneIfNeeded() {
      const db = await open();
      if (!db) return 0;
      const total = await count();
      const excess = total - MAX_ENTRIES;
      if (excess <= 0) return 0;
      return new Promise((resolve) => {
        try {
          let deleted = 0;
          const tx = db.transaction(STORE, "readwrite");
          const idx = tx.objectStore(STORE).index("updatedAt");
          const req = idx.openCursor();
          req.onsuccess = () => {
            const cursor = req.result;
            if (cursor && deleted < excess) {
              cursor.delete();
              deleted++;
              cursor.continue();
            }
          };
          tx.oncomplete = () => resolve(deleted);
          tx.onerror = () => resolve(deleted);
        } catch {
          resolve(0);
        }
      });
    }

    return { open, get, set, count, clear, pruneIfNeeded };
  })();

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

  const chineseDigitMap = { "零": 0, "〇": 0, "一": 1, "二": 2, "兩": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9 };
  function chineseNumToArabic(cn) {
    const s = String(cn || "");
    if (!s) return s;
    const idx = s.indexOf("十");
    if (idx !== -1) {
      const tens = idx === 0 ? 1 : (chineseDigitMap[s[0]] || 0);
      const ones = idx === s.length - 1 ? 0 : (chineseDigitMap[s[s.length - 1]] || 0);
      const val = tens * 10 + ones;
      return val > 0 ? String(val) : s;
    }
    if (s.length === 1 && s in chineseDigitMap) return String(chineseDigitMap[s]);
    return s;
  }

  function cleanAddrStr(s) {
    let str = String(s || "").normalize("NFKC")
      .replace(/\uf310/g, "廍")
      .replace(/\uf461|𦰡/g, "那")
      .replace(/\uf46d/g, "刣")
      .replace(/[–—−]/g, "-")
      .replace(/[台臺]/g, "台")
      .replace(/[腳脚]/g, "腳")
      .replace(/[峰峯]/g, "峰")
      .replace(/[庄庒莊]/g, "庄")
      .replace(/[藔寮]/g, "寮")
      .replace(/[袓祖]/g, "祖")
      .replace(/[裏裡]/g, "裡")
      .replace(/[墻牆]/g, "牆")
      .replace(/[内內]/g, "內")
      .replace(/[邨村]/g, "村")
      .replace(/[塩鹽]/g, "鹽")
      .replace(/[効效]/g, "效")
      .replace(/[鷄雞]/g, "雞")
      .replace(/[宝寶]/g, "寶")
      .replace(/[双雙]/g, "雙")
      .replace(/[万萬]/g, "萬")
      .replace(/[丰豐]/g, "豐")
      .replace(/口碑/g, "口埤")
      .replace(/[館舘]/g, "館")
      .replace(/[廓廍]/g, "廍")
      .replace(/[溝沟]/g, "溝")
      .replace(/[灣湾]/g, "灣")
      .replace(/[()\[\]（）\s]+/g, "");

    // 台電常見縣市簡稱正規化 (如 南市 -> 台南市, 北市 -> 台北市)
    for (const [re, rep] of cityAbbrList) {
      str = str.replace(re, rep);
    }

    // 修正倒裝區名＋縣市（例如「新化區台南市山腳里…」→「台南市新化區山腳里…」）
    str = str.replace(/^([\u4e00-\u9fff]{1,3}區)(台南市)/, "$2$1");
    // 修正重複「台南」（例如「台南市台南安定區…」→「台南市安定區…」、「台南市永康區台南中正路…」→「台南市永康區中正路…」）
    str = str.replace(/^台南市台南(?=[\u4e00-\u9fff]{1,3}區)/, "台南市");
    str = str.replace(/^(台南市[\u4e00-\u9fff]{1,3}區)台南(?![市區])/, "$1");
    // 修正台南市 2 字區名漏寫「區」（僅限緊接路／街／巷／弄／里／大道，不動「學甲寮段」「歸仁南段」「北安路」）
    str = str.replace(
      /^台南市(中西|安平|安南|永康|歸仁|新化|左鎮|玉井|楠西|南化|仁德|關廟|龍崎|官田|麻豆|佳里|西港|七股|將軍|學甲|北門|新營|後壁|白河|東山|六甲|下營|柳營|鹽水|善化|大內|山上|新市|安定)(?!區|寮段|段|南段|北段|東段|西段)(?=[\u4e00-\u9fff]+(?:路|街|巷|弄|里|大道))/,
      "台南市$1區"
    );

    // 支援「第1段 / 第一段」去除「第」字
    str = str.replace(/第([一二三四五六七八九十\d]+)段/g, "$1段");
    // 將阿拉伯數字段 (1段~10段) 自動轉換為國字段 (一段~十段)，100% 契合內政部國土測繪圖資
    str = str.replace(/([1-9]|10)段/g, (_, num) => `${digitToChinese[num]}段`);
    // 將國字巷／弄（如「一弄」「二十一巷」）轉為阿拉伯數字（如「1弄」「21巷」），契合 NLSC 查詢與比對
    str = str.replace(/([一二三四五六七八九十]+)(巷|弄)/g, (_, cn, unit) => `${chineseNumToArabic(cn)}${unit}`);

    return str;
  }

  // 臺南市 37 區 3 碼郵遞區號對照表（供補查變體使用，繞開國土測繪偶發錯路索引與 GAS 舊快取）
  const TAINAN_DISTRICT_ZIP = {
    "中西區": "700", "東區": "701", "南區": "702", "北區": "704", "安平區": "708", "安南區": "709",
    "永康區": "710", "歸仁區": "711", "新化區": "712", "左鎮區": "713", "玉井區": "714", "楠西區": "715",
    "南化區": "716", "仁德區": "717", "關廟區": "718", "龍崎區": "719", "官田區": "720", "麻豆區": "721",
    "佳里區": "722", "西港區": "723", "七股區": "724", "將軍區": "725", "學甲區": "726", "北門區": "727",
    "新營區": "730", "後壁區": "731", "白河區": "732", "東山區": "733", "六甲區": "734", "下營區": "735",
    "柳營區": "736", "鹽水區": "737", "善化區": "741", "大內區": "742", "山上區": "743", "新市區": "744",
    "安定區": "745"
  };

  function normalizeDoorplateQueryKey(addr) {
    let s = cleanAddrStr(addr);
    if (!s) return "";
    // 1. 去除開頭 3~6 碼郵遞區號（首輪統一以乾淨縣市區路號查詢；補查階段自動改送 3 碼郵遞區號變體）
    s = s.replace(/^\d{3,6}(?=[\u4e00-\u9fff])/, "");
    // 2. 合併門牌多號寫法（例如「213‧215號」→「213號」，不影響「-」「之」子門牌）
    s = s.replace(/(\d+)[‧・、，,]\d+號/g, "$1號");
    // 3. 含「號」標準門牌：保留到「號」及緊接其後的子門牌（如 47號之1 / 47-1號 / 47之1號），
    //    排除樓層/室別/公用附記（如 60號一樓 / 60號3F / 60號B1 / 60號之12樓 / 60號公用）
    const mNo = s.match(/^(.*?\d+(?:[-－之]\d+)?號)(?:([-－之]\d+)(?![\d樓層Ff室]))?/);
    if (mNo) {
      const base = mNo[1];
      const subAfterNo = mNo[2] || "";
      s = /\d+[-－之]\d+號$/.test(base) ? base : (base + subAfterNo);
    } else {
      s = s.replace(/(?:地下[一二三四五六七八九十\d]*[樓層]?|[Bb]\d+|[一二三四五六七八九十\d]+(?:[-－至到、][一二三四五六七八九十\d]+)?[樓層Ff]|頂樓|夾層|騎樓|公用|公設|電梯|梯間).*$/g, "");
    }
    return s.trim();
  }

  function buildZipDoorplateQuery(queryAddr) {
    const bare = String(queryAddr || "").replace(/^\d{3,6}(?=[\u4e00-\u9fff])/, "").trim();
    if (!bare) return "";
    const { county, district } = extractCountyDistrict(bare);
    if ((!county || county === "台南市") && district && TAINAN_DISTRICT_ZIP[district]) {
      return TAINAN_DISTRICT_ZIP[district] + bare;
    }
    return "";
  }

  function toDoorplateCacheKey(queryAddr) {
    let k = String(queryAddr || "");
    k = k.replace(/^\d{3,6}(?=[\u4e00-\u9fff])/, "");
    k = k.replace(/(\d+)號[-－之](\d+)$/, "$1-$2號");
    k = k.replace(/(\d+)[-－之](\d+)號$/, "$1-$2號");
    return k;
  }

  window.__BatchDoorplateCache = {
    clear: () => DoorplateGeoCache.clear(),
    clearMemory: () => { doorplateCache.clear(); doorplateInFlight.clear(); },
    count: () => DoorplateGeoCache.count(),
    resetBatchApiSupport: () => { gasBatchApiSupported = null; },
    getBatchApiSupported: () => gasBatchApiSupported,
    normalizeDoorplateQueryKey,
    buildZipDoorplateQuery,
    toDoorplateCacheKey,
    cleanAddrStr,
    extractCountyDistrict,
    extractVillage,
    extractStreetOrVillage,
    isLandParcelAddress,
    parseLandParcelInfo,
    findBestDoorplateMatch,
    hasVerifiedDoorplateMatch,
    hasExactFullDoorplateMatch
  };

  function extractCountyDistrict(addr) {
    const norm = cleanAddrStr(addr).replace(/^\d{3,6}(?=[\u4e00-\u9fff])/, "");
    let county = "";
    let district = "";

    const cm = norm.match(/(台北市|新北市|桃園市|台中市|台南市|高雄市|基隆市|新竹市|嘉義市|新竹縣|苗栗縣|彰化縣|南投縣|雲林縣|嘉義縣|屏東縣|宜蘭縣|花蓮縣|台東縣|澎湖縣|金門縣|連江縣)/);
    if (cm) {
      county = cm[1];
      const rest = norm.slice(cm.index + cm[1].length);
      if (county.endsWith("市")) {
        const dm = rest.match(/^([\u4e00-\u9fff]{1,3}?區)/);
        if (dm) district = dm[1];
      } else {
        const dm = rest.match(/^([\u4e00-\u9fff]{1,3}?區)/) || rest.match(/^([\u4e00-\u9fff]{1,3}?[鄉鎮市])/);
        if (dm) district = dm[1];
      }
    } else {
      const dm = norm.match(/^([\u4e00-\u9fff]{1,3}?區)/) || norm.match(/^([\u4e00-\u9fff]{1,3}?[鄉鎮市])/);
      if (dm) district = dm[1];
    }
    return { county, district };
  }

  function stripCountyDistrict(normAddr) {
    let s = String(normAddr || "").replace(/^\d{3,6}(?=[\u4e00-\u9fff])/, "");
    const { county, district } = extractCountyDistrict(s);
    if (county && s.startsWith(county)) s = s.slice(county.length);
    if (district && s.startsWith(district)) s = s.slice(district.length);
    return s;
  }

  function extractVillage(addr) {
    const s = stripCountyDistrict(cleanAddrStr(addr));
    const m = s.match(/^([\u4e00-\u9fff]{1,5}?里)(?:\d+鄰)?/);
    return m ? m[1] : "";
  }

  function extractStreetOrVillage(addr) {
    let s = stripCountyDistrict(cleanAddrStr(addr));
    s = s.replace(/^[\u4e00-\u9fff]{1,5}?里(?:\d+鄰)?/, "");
    s = s.replace(/\d.*$/, "");
    return s;
  }

  function extractSection(addr) {
    const m = cleanAddrStr(addr).match(/([一二三四五六七八九十\d]+段)/);
    return m ? m[1] : "";
  }

  function extractLane(addr) {
    const s = cleanAddrStr(addr).replace(/\d+鄰/g, "");
    const m = s.match(/(\d+)巷/);
    return m ? m[1] : "";
  }

  function extractAlley(addr) {
    const s = cleanAddrStr(addr).replace(/\d+鄰/g, "");
    const m = s.match(/(\d+)弄/);
    return m ? m[1] : "";
  }

  function extractDoorplateNumber(addr) {
    let s = cleanAddrStr(addr).replace(/\d+鄰/g, "");
    // 1. 帶子號：例如 47-1號、47號之1、47號-1、47之1號
    const mSub = s.match(/(\d+)(?:號[-－之]|[-－之])(\d+)(?:號)?/);
    if (mSub) {
      return { parent: mSub[1], sub: mSub[2], full: `${mSub[1]}-${mSub[2]}` };
    }
    // 2. 標準單號：例如 47號、311號 (排除 363巷、36弄 等巷弄干擾)
    const mSingle = s.match(/(\d+)號/);
    if (mSingle) {
      return { parent: mSingle[1], sub: "", full: mSingle[1] };
    }
    // 3. 無「號」字保底：取末尾數字 (例如 洋子20)
    const mTrailing = s.match(/(\d+)(?:[-－之](\d+))?$/);
    if (mTrailing) {
      return { parent: mTrailing[1], sub: mTrailing[2] || "", full: mTrailing[2] ? `${mTrailing[1]}-${mTrailing[2]}` : mTrailing[1] };
    }
    return null;
  }

  function canonicalAddr(s) {
    let str = cleanAddrStr(s);
    str = str.replace(/[^區鄉鎮市]+?里(?:\d+鄰)?/g, "");
    str = str.replace(/(\d+)號[-－之](\d+)(?:號)?/g, "$1-$2號");
    str = str.replace(/(\d+)[-－之](\d+)號?/g, "$1-$2號");
    str = str.replace(/[號].*?(?:[一二三四五六七八九十\d]+(?:[-－至到、][一二三四五六七八九十\d]+)?(?:樓|層|[Ff])).*$/g, "號");
    str = str.replace(/(?:[一二三四五六七八九十\d]+(?:[-－至到、][一二三四五六七八九十\d]+)?(?:樓|層|[Ff])).*$/g, "");
    str = str.replace(/號.*$/g, "");
    return str;
  }

  function canonicalStreetLaneNo(s) {
    let str = stripCountyDistrict(cleanAddrStr(s));
    str = str.replace(/^[\u4e00-\u9fff]{1,5}?里(?:\d+鄰)?/, "");
    str = str.replace(/(\d+)號[-－之](\d+)(?:號)?/g, "$1-$2號");
    str = str.replace(/(\d+)[-－之](\d+)號?/g, "$1-$2號");
    str = str.replace(/[號].*?(?:[一二三四五六七八九十\d]+(?:[-－至到、][一二三四五六七八九十\d]+)?(?:樓|層|[Ff])).*$/g, "號");
    str = str.replace(/(?:[一二三四五六七八九十\d]+(?:[-－至到、][一二三四五六七八九十\d]+)?(?:樓|層|[Ff])).*$/g, "");
    str = str.replace(/號.*$/g, "");
    return str;
  }

  function getDistanceKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function findBestDoorplateMatch(rawAddr, results, expectedPt) {
    if (!Array.isArray(results) || results.length === 0) return null;
    const { county, district } = extractCountyDistrict(rawAddr);
    const targetCanonical = canonicalAddr(rawAddr);
    const targetStreetNo = canonicalStreetLaneNo(rawAddr);
    const targetVillage = extractVillage(rawAddr);
    const targetStreet = extractStreetOrVillage(rawAddr);
    const targetSection = extractSection(rawAddr);
    const targetLane = extractLane(rawAddr);
    const targetAlley = extractAlley(rawAddr);
    const targetNum = extractDoorplateNumber(rawAddr);

    if (!targetNum) return null;

    // 無路名僅含「里」的鄉村門牌（例如「安定區港口里404-3號」「歸仁區看西里18號」）：
    // 必須同里，且候選不可為路／街／大道門牌（避免誤配「看西里10鄰成功五街18號」；允許「港口里15鄰港口404號之3」）
    function isVillageCompatible(itemAddr) {
      if (targetStreet === "" && targetVillage) {
        if (!itemAddr.includes(targetVillage)) return false;
        const itemStreet = extractStreetOrVillage(itemAddr);
        if (/(?:路|街|大道)/.test(itemStreet)) return false;
      }
      return true;
    }

    // 嚴格巷弄與路段階層相容性檢查：
    // 1. 若原始地址沒寫「段」，候選門牌不可跨段；若有寫「段」，必須完全相同
    // 2. 若原始地址沒寫「巷」，候選門牌嚴禁為巷內門牌；若有寫「巷」，巷號必須完全相符
    // 3. 若原始地址沒寫「弄」，候選門牌嚴禁為弄內門牌；若有寫「弄」，弄號必須完全相符
    function isLaneAlleySectionCompatible(itemAddr) {
      if (targetSection && extractSection(itemAddr) !== targetSection) return false;
      const itemLane = extractLane(itemAddr);
      if (targetLane === "" && itemLane !== "") return false;
      if (targetLane !== "" && itemLane !== targetLane) return false;
      const itemAlley = extractAlley(itemAddr);
      if (targetAlley === "" && itemAlley !== "") return false;
      if (targetAlley !== "" && itemAlley !== targetAlley) return false;
      return true;
    }

    // 1. 第一優先：同縣市區、路/地名相符，且標準化門牌完全相符（或路巷弄號完全相符）
    for (const item of results) {
      if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
      const itemAddr = cleanAddrStr(item.address);
      if (county && !itemAddr.includes(county)) continue;
      if (district && !itemAddr.includes(district)) continue;
      if (!isVillageCompatible(itemAddr)) continue;
      if (!isLaneAlleySectionCompatible(itemAddr)) continue;

      if (canonicalAddr(item.address) === targetCanonical || canonicalStreetLaneNo(item.address) === targetStreetNo) {
        if (expectedPt && getDistanceKm(item.y, item.x, expectedPt.lat, expectedPt.lng) > 0.3) {
          console.warn(`[Batch] 門牌與現場電桿相差 ${getDistanceKm(item.y, item.x, expectedPt.lat, expectedPt.lng).toFixed(2)} km，自動以電桿現場為準`);
          return null; // 回傳 null 自動觸發保底使用現場電桿圖號定位
        }
        return item;
      }
    }

    // 2. 第二優先：路名、段數、巷、弄嚴格相符，且完整號碼一致（例如「158號之3」比對「158-3號」）
    for (const item of results) {
      if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
      const itemAddr = cleanAddrStr(item.address);
      if (county && !itemAddr.includes(county)) continue;
      if (district && !itemAddr.includes(district)) continue;
      if (!isVillageCompatible(itemAddr)) continue;
      if (targetStreet && !itemAddr.includes(targetStreet)) continue;
      if (!isLaneAlleySectionCompatible(itemAddr)) continue;

      const itemNum = extractDoorplateNumber(item.address);
      if (itemNum && itemNum.full === targetNum.full) {
        if (expectedPt && getDistanceKm(item.y, item.x, expectedPt.lat, expectedPt.lng) > 0.3) {
          continue;
        }
        return item;
      }
    }

    // 3. 第三優先：母號相同（例如查詢 91號，回傳 91號之1），巷弄階層嚴格相符，且距離現場電桿 <= 300 公尺
    for (const item of results) {
      if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
      const itemAddr = cleanAddrStr(item.address);
      if (county && !itemAddr.includes(county)) continue;
      if (district && !itemAddr.includes(district)) continue;
      if (!isVillageCompatible(itemAddr)) continue;
      if (targetStreet && !itemAddr.includes(targetStreet)) continue;
      if (!isLaneAlleySectionCompatible(itemAddr)) continue;

      const itemNum = extractDoorplateNumber(item.address);
      if (itemNum && itemNum.parent === targetNum.parent) {
        if (expectedPt && getDistanceKm(item.y, item.x, expectedPt.lat, expectedPt.lng) > 0.3) {
          continue;
        }
        return item;
      }
    }

    // 4. 嚴格安全原則：母號若不相同（如查 9號 卻只有 43號），或偏差逾 300 公尺，嚴禁採用別家門牌！
    return null;
  }

  // 寫入快取前必須先確認回傳候選中確實有路名與門牌相符項目（絕不把錯路垃圾結果寫入快取）
  function hasVerifiedDoorplateMatch(queryAddr, results) {
    if (!Array.isArray(results) || results.length === 0) return false;
    return Boolean(findBestDoorplateMatch(queryAddr, results, null));
  }

  // 檢查候選中是否已包含「完整門牌號碼完全相符」之項目（區分「精確地址偏離>300m」與「僅命中遙遠子門牌如 57號之10」）
  function hasExactFullDoorplateMatch(queryAddr, results) {
    if (!Array.isArray(results) || results.length === 0) return false;
    const { county, district } = extractCountyDistrict(queryAddr);
    const targetCanonical = canonicalAddr(queryAddr);
    const targetStreetNo = canonicalStreetLaneNo(queryAddr);
    const targetVillage = extractVillage(queryAddr);
    const targetStreet = extractStreetOrVillage(queryAddr);
    const targetSection = extractSection(queryAddr);
    const targetLane = extractLane(queryAddr);
    const targetAlley = extractAlley(queryAddr);
    const targetNum = extractDoorplateNumber(queryAddr);
    if (!targetNum) return false;

    for (const item of results) {
      if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
      const itemAddr = cleanAddrStr(item.address);
      if (county && !itemAddr.includes(county)) continue;
      if (district && !itemAddr.includes(district)) continue;
      if (targetStreet === "" && targetVillage) {
        if (!itemAddr.includes(targetVillage)) continue;
        if (/(?:路|街|大道)/.test(extractStreetOrVillage(itemAddr))) continue;
      }
      if (targetSection && extractSection(itemAddr) !== targetSection) continue;
      const itemLane = extractLane(itemAddr);
      if ((targetLane === "" && itemLane !== "") || (targetLane !== "" && itemLane !== targetLane)) continue;
      const itemAlley = extractAlley(itemAddr);
      if ((targetAlley === "" && itemAlley !== "") || (targetAlley !== "" && itemAlley !== targetAlley)) continue;

      if (canonicalAddr(item.address) === targetCanonical || canonicalStreetLaneNo(item.address) === targetStreetNo) {
        return true;
      }
      if (targetStreet && !itemAddr.includes(targetStreet)) continue;
      const itemNum = extractDoorplateNumber(item.address);
      if (itemNum && itemNum.full === targetNum.full) return true;
    }
    return false;
  }

  function mergeDoorplateResults(baseList, extraList) {
    const out = [];
    const seen = new Set();
    for (const list of [baseList, extraList]) {
      if (!Array.isArray(list)) continue;
      for (const it of list) {
        if (!it || !Number.isFinite(it.x) || !Number.isFinite(it.y)) continue;
        const sig = `${it.address}|${it.x}|${it.y}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        out.push(it);
      }
    }
    return out.slice(0, 25);
  }

  // 當僅命中遙遠子門牌（>300m）時，透過 AutoComplete 檢查最多 3 個候選門牌以救回 300m 內之正確住戶／鄰近子門牌
  async function rescueDoorplateByAutoComplete(queryAddr, expectedPt) {
    const acQueries = buildAutoCompleteQueries(queryAddr);
    const candidates = [];
    const seenCand = new Set();
    for (let i = 0; i < acQueries.length && candidates.length < 3; i++) {
      if (i > 0) await new Promise(r => setTimeout(r, 180));
      const acList = await gasJsonpDoorplateAutoComplete(acQueries[i], 8000);
      for (const rawCand of acList) {
        const addr = String(rawCand || "").trim();
        if (!addr || seenCand.has(addr)) continue;
        const hit = findBestDoorplateMatch(queryAddr, [{ address: addr, x: 120.3, y: 23.0 }], null);
        if (hit) {
          seenCand.add(addr);
          candidates.push(addr);
          if (candidates.length >= 3) break;
        }
      }
    }

    let collected = [];
    for (let i = 0; i < candidates.length; i++) {
      if (i > 0) await new Promise(r => setTimeout(r, 180));
      const candAddr = candidates[i];
      const tries = [candAddr];
      if (/[０-９\d]+鄰/.test(candAddr)) {
        tries.push(candAddr.replace(/[０-９\d]+鄰/g, ""));
      }
      for (const word of tries) {
        const d = await gasJsonpDoorplateSingle(word, 10000);
        if (hasNonEmptyDoorplateResults(d)) {
          const trimmed = trimDoorplateResults(d.results);
          collected = mergeDoorplateResults(collected, trimmed);
          if (findBestDoorplateMatch(queryAddr, collected, expectedPt)) {
            return collected;
          }
        }
        await new Promise(r => setTimeout(r, 120));
      }
    }
    return collected;
  }

  async function geocodeDoorplateWithMeta(addr, expectedPt, opts = {}) {
    const queryAddr = normalizeDoorplateQueryKey(addr);
    if (!queryAddr) {
      return { geo: null, fromNetwork: false, fromCache: false, hadTransportError: false };
    }
    const cacheKey = toDoorplateCacheKey(queryAddr);
    const runMissSet = opts && opts.runMissSet ? opts.runMissSet : null;
    const runRescueTriedSet = opts && opts.runRescueTriedSet ? opts.runRescueTriedSet : null;

    const tryRescueIfParentMismatch = async (cachedResults) => {
      if (!expectedPt || hasExactFullDoorplateMatch(queryAddr, cachedResults)) return null;
      if (runRescueTriedSet && runRescueTriedSet.has(cacheKey)) return null;
      if (runRescueTriedSet) runRescueTriedSet.add(cacheKey);
      if (opts && typeof opts.beforeNetwork === "function") {
        await opts.beforeNetwork();
      }
      const rescued = await rescueDoorplateByAutoComplete(queryAddr, expectedPt);
      if (rescued.length > 0 && hasVerifiedDoorplateMatch(queryAddr, rescued)) {
        const merged = mergeDoorplateResults(cachedResults, rescued);
        doorplateCache.set(cacheKey, merged);
        DoorplateGeoCache.set(cacheKey, merged);
        return findBestDoorplateMatch(queryAddr, merged, expectedPt);
      }
      return null;
    };

    // 1. 記憶體快取命中（仍完整執行 300m 電桿距離檢核；若僅命中遙遠子門牌則啟動 AutoComplete 救援）
    if (doorplateCache.has(cacheKey)) {
      const cachedResults = doorplateCache.get(cacheKey);
      let item = findBestDoorplateMatch(queryAddr, cachedResults, expectedPt);
      let rescuedNet = false;
      if (!item && expectedPt && !hasExactFullDoorplateMatch(queryAddr, cachedResults)) {
        item = await tryRescueIfParentMismatch(cachedResults);
        rescuedNet = true;
      }
      return {
        geo: item ? { lat: item.y, lng: item.x, fullAddr: item.address || queryAddr } : null,
        fromNetwork: rescuedNet,
        fromCache: !rescuedNet,
        hadTransportError: false
      };
    }

    // 2. 本次批次內已確認查無（絕不寫入持久快取，下次執行仍會重新查詢）
    if (runMissSet && runMissSet.has(cacheKey)) {
      return { geo: null, fromNetwork: false, fromCache: true, hadTransportError: false };
    }

    // 3. IndexedDB 持久快取命中
    const idbResults = await DoorplateGeoCache.get(cacheKey);
    if (Array.isArray(idbResults) && idbResults.length > 0) {
      doorplateCache.set(cacheKey, idbResults);
      let item = findBestDoorplateMatch(queryAddr, idbResults, expectedPt);
      let rescuedNet = false;
      if (!item && expectedPt && !hasExactFullDoorplateMatch(queryAddr, idbResults)) {
        item = await tryRescueIfParentMismatch(idbResults);
        rescuedNet = true;
      }
      return {
        geo: item ? { lat: item.y, lng: item.x, fullAddr: item.address || queryAddr } : null,
        fromNetwork: rescuedNet,
        fromCache: !rescuedNet,
        hadTransportError: false
      };
    }

    // 4. 進行中請求合併（同棟多戶/多樓層併發時共用單一網路請求）
    if (doorplateInFlight.has(cacheKey)) {
      const shared = await doorplateInFlight.get(cacheKey);
      const item = findBestDoorplateMatch(queryAddr, shared.results, expectedPt);
      return {
        geo: item ? { lat: item.y, lng: item.x, fullAddr: item.address || queryAddr } : null,
        fromNetwork: false,
        fromCache: true,
        hadTransportError: shared.hadTransportError
      };
    }

    // 5. 優先管道：GAS JSONP 經由代理向內政部國土測繪圖資查詢（無 CORS 限制）
    const reqPromise = (async () => {
      try {
        if (opts && typeof opts.beforeNetwork === "function") {
          await opts.beforeNetwork();
        }
        const { data, hadTransportError } = await gasJsonpDoorplate(queryAddr, addr);
        const trimmed = (data && (data.ok || Array.isArray(data.results)))
          ? trimDoorplateResults(data.results)
          : [];
        if (trimmed.length > 0 && hasVerifiedDoorplateMatch(queryAddr, trimmed)) {
          doorplateCache.set(cacheKey, trimmed);
          DoorplateGeoCache.set(cacheKey, trimmed);
        } else if (!hadTransportError && runMissSet) {
          // 僅於「確定回應無符合門牌」時加入本輪 miss 集合；絕不寫入持久快取
          runMissSet.add(cacheKey);
        }
        return { results: trimmed, hadTransportError };
      } catch (e) {
        console.warn("門牌查詢失敗：", e.message);
        return { results: [], hadTransportError: true };
      } finally {
        doorplateInFlight.delete(cacheKey);
      }
    })();
    doorplateInFlight.set(cacheKey, reqPromise);

    const live = await reqPromise;
    let item = findBestDoorplateMatch(queryAddr, live.results, expectedPt);
    if (!item && expectedPt && live.results.length > 0 && !hasExactFullDoorplateMatch(queryAddr, live.results)) {
      item = await tryRescueIfParentMismatch(live.results);
    }
    return {
      geo: item ? { lat: item.y, lng: item.x, fullAddr: item.address || queryAddr } : null,
      fromNetwork: true,
      fromCache: false,
      hadTransportError: live.hadTransportError
    };
  }

  async function geocodeDoorplate(addr, expectedPt) {
    const res = await geocodeDoorplateWithMeta(addr, expectedPt);
    return res.geo;
  }

  function parseOriginalSeqNo(val) {
    const s = String(val ?? "").trim().replace(/^#\s*/, "").replace(/,/g, "");
    if (!/^\d{1,7}$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function extractOriginalSeqFromExtra(extra) {
    if (!extra || typeof extra !== "object") return null;
    const raw = extra["序號"] ?? extra["原序號"] ?? extra["編號"] ?? extra["項次"] ?? extra["流水號"] ?? extra["No"] ?? extra["NO"] ?? extra["no"] ?? extra["Seq"] ?? extra["seq"];
    return parseOriginalSeqNo(raw);
  }

  // 自動解析 Excel 複製出來的文字 (TSV/CSV/Tab 分隔)
  function parseBatchInputText(text) {
    if (!text || typeof text !== "string") return [];

    const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (!lines.length) return [];

    const firstLine = lines[0];
    const isTab = firstLine.includes("\t");
    const delimiter = isTab ? "\t" : (firstLine.includes(",") ? "," : /\s+/);

    const rows = lines.map(l => {
      if (delimiter instanceof RegExp) {
        return l.trim().split(delimiter);
      }
      return l.split(delimiter).map(c => c.trim().replace(/^["']|["']$/g, ""));
    });

    let headerIdx = -1;
    let seqCol = -1;
    let custNoCol = -1;
    let addrCol = -1;
    let poleCol = -1;
    let codeCol = -1;
    let meterNoCol = -1;
    let termCol = -1;

    for (let i = 0; i < Math.min(3, rows.length); i++) {
      const row = rows[i];
      const joined = row.join(" ");
      if (/(?:序號|編號|項次|電號|地址|圖號|座標|表號|土木|桿|設備)/.test(joined)) {
        headerIdx = i;
        row.forEach((col, cIdx) => {
          const c = col.replace(/\s+/g, "");
          if (/^(?:序號|原序號|編號|項次|流水號|no\.?|seq|seqno)$/i.test(c)) seqCol = cIdx;
          else if (c.includes("電號")) custNoCol = cIdx;
          else if (c.includes("地址")) addrCol = cIdx;
          else if (c.includes("桿") || c.includes("土木") || c.includes("設備") || c.includes("變壓器") || c.includes("亭置") || c.includes("開關") || c.includes("箱體") || c.includes("支號")) poleCol = cIdx;
          else if (c.includes("圖號") || c.includes("座標")) codeCol = cIdx;
          else if (c.includes("表號")) meterNoCol = cIdx;
          else if (c.includes("檢定") || c.includes("期限")) termCol = cIdx;
        });
        break;
      }
    }

    const dataRows = headerIdx !== -1 ? rows.slice(headerIdx + 1) : rows;
    const records = [];
    let autoSeq = 0;
    const usedSeqs = new Set();

    for (const r of dataRows) {
      if (!r || !r.length) continue;

      let custNo = "";
      let addr = "";
      let pole = "";
      let code = "";
      let meterNo = "";
      let inspectTerm = "";

      if (custNoCol !== -1 && r[custNoCol]) custNo = r[custNoCol];
      if (addrCol !== -1 && r[addrCol]) addr = r[addrCol];
      if (poleCol !== -1 && r[poleCol]) pole = r[poleCol];
      if (codeCol !== -1 && r[codeCol]) code = r[codeCol];
      if (meterNoCol !== -1 && r[meterNoCol]) meterNo = r[meterNoCol];
      if (termCol !== -1 && r[termCol]) inspectTerm = r[termCol];

      // 智慧備援推斷
      if (addrCol === -1 || !addr) {
        for (const col of r) {
          if (/(?:市|縣|區|鄉|鎮|路|街|巷|段)/.test(col) && col.length >= 4) {
            addr = col;
            break;
          }
        }
      }

      if (codeCol === -1 || !code) {
        for (const col of r) {
          const m = col.match(/[A-HJ-Z]\d{4}[A-HJ-Z]{2}\d{2,4}/i);
          if (m) {
            code = m[0].toUpperCase();
            break;
          }
        }
      }

      if (custNoCol === -1 || !custNo) {
        for (const col of r) {
          if (/^\d{11}$/.test(col)) {
            custNo = col;
            break;
          }
        }
      }

      // 智慧備援推斷桿名 (土木設備)
      if (poleCol === -1 || !pole) {
        for (let colIdx = 0; colIdx < r.length; colIdx++) {
          if (colIdx === seqCol || colIdx === custNoCol || colIdx === addrCol || colIdx === codeCol || colIdx === meterNoCol || colIdx === termCol) continue;
          const col = r[colIdx];
          if (!col || typeof col !== "string") continue;
          const s = col.trim();
          if (s.length < 2 || s.length > 25) continue;
          if (/^\d+$/.test(s) || /^[A-Za-z0-9]+$/.test(s)) continue;
          if (/^\d{2,3}[/-]\d{2}$/.test(s)) continue;
          if (/亭置|變場|變壓器|配電|開關箱|開關|高幹|高分|配電室/.test(s)) {
            pole = s;
            break;
          }
          if (/[\u4e00-\u9fa5]/.test(s) && (/\d/.test(s) || /[左右分幹支號]/.test(s))) {
            if (!/(?:市|縣|區|鄉|鎮).*?[路街巷弄號]/.test(s)) {
              pole = s;
              break;
            }
          }
        }
      }

      // 標準化圖號座標
      code = code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();

      // 擷取所有原始欄位存入 extra 物件，作為動態多條件篩選之依據
      const extra = {};
      if (headerIdx !== -1 && rows[headerIdx]) {
        rows[headerIdx].forEach((hName, cIdx) => {
          const key = (hName || "").trim();
          if (key && r[cIdx] !== undefined) {
            extra[key] = String(r[cIdx]).trim();
          }
        });
      }
      if (pole && !extra["土木設備"]) extra["土木設備"] = pole;
      if (inspectTerm && !extra["檢定期限"]) extra["檢定期限"] = inspectTerm;

      if (custNo || addr || code) {
        const origSeq = (seqCol !== -1 && r[seqCol] !== undefined) ? parseOriginalSeqNo(r[seqCol]) : null;
        let seq = null;
        if (origSeq !== null && !usedSeqs.has(origSeq)) {
          seq = origSeq;
        } else {
          do { autoSeq += 1; } while (usedSeqs.has(autoSeq));
          seq = autoSeq;
        }
        usedSeqs.add(seq);
        records.push({
          seqNo: seq,
          uid: "bm_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8) + "_" + seq,
          inspected: false,
          notFound: false,
          notFoundNote: "",
          custNo,
          addr,
          pole,
          code,
          meterNo,
          inspectTerm,
          extra,
          lat: null,
          lng: null,
          locType: null, // "doorplate" | "grid" | "fallback"
          locLabel: ""
        });
      }
    }

    return records;
  }

  // 範例資料（示範去識別化假資料，包含11位、9位、8位電號，地址為實際可精準定位之新化區門牌）
  const SAMPLE_TEXT = `電號\t契約\t型式\t相別\t電表表號\t檢定期限\t用電地址\t土木設備\t圖號座標
10000000001\t15\t28\tD\t00000001\t115/04\t台南市新化區中正路８４７號\t新化54\tQ0999GB1201
10000000002\t15\t27\tD\t00000002\t115/12\t台南市新化區正新北路１６號\t新北4\tQ0998GC7900
100000003\t15\t20\tD\t00000003\t116/05\t台南市新化區正新北路２號\t協興4\tQ0998GD57
10000004\t15\t25\tD\t00000004\t116/05\t台南市新化區太平街１７號\t朝天5左2\tQ1098CA40
10000000005\t15\t25\tD\t00000005\t115/12\t台南市新化區太平街９９之７號\t太平13\tQ0997FE64
10000000006\t16\t28\tD\t00000006\t116/01\t台南市新化區中山路３３０號\t亭置式變場\tQ1097BB13
10000000007\t15\t20\tD\t00000007\t116/10\t台南市新化區忠孝路１３７號\t正新7左4\tQ0997GD55
10000000008\t15\t20\tD\t00000008\t116/09\t台南市新化區正新路１４２號\t窄港3\tQ0996FD37
10000000009\t15\t25\tD\t00000009\t115/05\t台南市新化區信義路４４３巷４５號\t信義8左2\tQ0996EE51
10000000010\t16\t20\tD\t00000010\t116/09\t台南市新化區中山路５１８號\t亭置式變場\tQ0997EB5501`;

  // 模組狀態
  const A4_AUTO_ROTATE_LS_KEY = "tp_batch_a4_auto_rotate_v1";
  const BATCH_WATERMARK_MODE_LS_KEY = "tp_batch_watermark_mode_v1";
  const BATCH_LIST_VIEW_MODE_LS_KEY = "tp_batch_list_view_mode_v1";
  function resolveDefaultListViewMode() {
    try {
      const saved = localStorage.getItem(BATCH_LIST_VIEW_MODE_LS_KEY);
      if (saved === "compact" || saved === "full") return saved;
    } catch {}
    return window.innerWidth <= 768 ? "compact" : "full";
  }
  const BATCH_LIST_PAGE_SIZE = 80;
  let _batchListFilteredItems = [];
  let _batchListRenderedCount = 0;
  let _batchListObserver = null;
  let _batchPhotosByUidCache = new Map();
  const _expandedBatchCardUids = new Set();

  const BATCH_LABEL_MODES = ["auto", "pins", "hidden"];
  const BATCH_LABEL_MODE_KEY = "tp_batch_label_mode_v1";
  function readSavedBatchLabelMode() {
    try {
      const v = localStorage.getItem(BATCH_LABEL_MODE_KEY);
      return BATCH_LABEL_MODES.includes(v) ? v : "auto";
    } catch (e) {
      return "auto";
    }
  }
  const _initialBatchLabelMode = readSavedBatchLabelMode();
  const state = {
    records: [],
    layerGroup: null,
    isProcessing: false,
    labelMode: _initialBatchLabelMode, // 批次標籤模式: "auto"(自動) | "pins"(只圖標) | "hidden"(全隱藏)
    showLabels: _initialBatchLabelMode !== "hidden", // 是否顯示批次定位標記（全隱藏模式為 false）
    bgLabelsHidden: true,   // 是否已隱藏底圖設備標籤
    activeFilters: {},      // 當前多條件篩選狀態: { [colKey]: Set([selectedValues]) }
    filterDisplayMode: "hide", // 篩選地圖顯示模式: "hide"(只看符合) | "highlight"(高亮顯示全部)
    hideInspected: true,    // 是否隱藏已跑/已巡檢點位 (符合現場巡檢跑過隱藏之直覺體驗)
    patrolStatusFilter: "all", // 巡檢進度篩選: "all" | "pending" | "done" (可與 photoStatusFilter 疊加，支援「已跑＋未拍」)
    photoStatusFilter: "all", // 拍照狀態快速篩選: "all" | "no_photo" | "has_photo" | "today_photo" | "not_found"
    quickSearchQuery: "",   // 批次清單單行快速搜尋關鍵字（支援免 "-" 搜電號）
    orphanPhotoCount: 0,    // 殘留幽靈個人相片數（不屬於當前清單且非 share_）
    orphanPhotoBytes: 0,    // 殘留幽靈個人相片總容量
    listViewMode: resolveDefaultListViewMode(), // "compact" (手機外勤精簡) | "full" (完整大卡片)
    a4AutoRotate: (() => { try { return localStorage.getItem(A4_AUTO_ROTATE_LS_KEY) === "1"; } catch { return false; } })(),
    watermarkMode: (() => {
      try {
        const v = localStorage.getItem(BATCH_WATERMARK_MODE_LS_KEY);
        return (v === "extend" || v === "off" || v === "overlay") ? v : "overlay";
      } catch { return "overlay"; }
    })(),
    isReadOnlyShare: false, // 是否處於受控派工巡查分享模式 (可拍照/A4/打包/上傳成果至雲端，禁止匯出母檔與刪除，雲端刪檔即作廢)
    shareHash: "",          // 當前載入之分享雜湊標識
    shareTitle: "",         // 派工任務自訂名稱
    shareCreatedAt: "",     // 派工建立時間
  };

  const SHARE_REGISTRY_LS_KEY = "tp_share_registry_v1";
  function getShareInspectedKey(shareHash) {
    return "tp_share_inspected_" + String(shareHash || "");
  }
  function getShareNotFoundKey(shareHash) {
    return "tp_share_not_found_" + String(shareHash || "");
  }
  function getShareUidPrefix(shareHash) {
    return "share_" + String(shareHash || "") + "_";
  }
  function readShareRegistry() {
    try {
      const obj = JSON.parse(localStorage.getItem(SHARE_REGISTRY_LS_KEY) || "{}");
      return (obj && typeof obj === "object" && !Array.isArray(obj)) ? obj : {};
    } catch {
      return {};
    }
  }
  function writeShareRegistry(reg) {
    try { localStorage.setItem(SHARE_REGISTRY_LS_KEY, JSON.stringify(reg || {})); } catch {}
  }
  function touchShareRegistry(shareHash, shareTitle = "") {
    if (!shareHash) return;
    const reg = readShareRegistry();
    reg[shareHash] = {
      title: String(shareTitle || reg[shareHash]?.title || ""),
      lastOpenedAt: Date.now()
    };
    writeShareRegistry(reg);
  }
  async function purgeShareLocalData(shareHash) {
    if (!shareHash) return 0;
    try { localStorage.removeItem(getShareInspectedKey(shareHash)); } catch {}
    try { localStorage.removeItem(getShareNotFoundKey(shareHash)); } catch {}
    try { sessionStorage.removeItem("tp_guest_inspected_" + shareHash); } catch {}
    const reg = readShareRegistry();
    if (reg[shareHash]) {
      delete reg[shareHash];
      writeShareRegistry(reg);
    }
    if (window.BatchPhotoDB && typeof window.BatchPhotoDB.deletePhotosByPrefix === "function") {
      try {
        return await window.BatchPhotoDB.deletePhotosByPrefix(getShareUidPrefix(shareHash));
      } catch (err) {
        console.error("清除派工暫存相片失敗：", err);
        throw err;
      }
    }
    return 0;
  }
  async function cleanupExpiredShareData(maxDays = 30, activeShareHash = "") {
    const cutoff = Date.now() - Math.max(1, maxDays) * 86400000;
    const reg = readShareRegistry();
    let changed = false;
    for (const [h, info] of Object.entries(reg)) {
      if (activeShareHash && h === activeShareHash) continue;
      const ts = Number(info?.lastOpenedAt || 0);
      if (ts > 0 && ts < cutoff) {
        await purgeShareLocalData(h);
        changed = true;
      }
    }
    if (!window.BatchPhotoDB) return;
    try {
      const allPhotos = await window.BatchPhotoDB.getAllPhotos();
      const orphanHashes = new Set();
      (allPhotos || []).forEach(p => {
        const u = window.BatchPhotoDB.resolveUid ? window.BatchPhotoDB.resolveUid(p) : String(p?.uid || "");
        if (!u.startsWith("share_")) return;
        const parts = u.split("_");
        const h = parts[1];
        if (!h || (activeShareHash && h === activeShareHash)) return;
        const createdAt = Number(p?.createdAt || p?.meta?.createdAt || 0);
        if (!reg[h] && createdAt > 0 && createdAt < cutoff) {
          orphanHashes.add(h);
        }
      });
      for (const h of orphanHashes) {
        await purgeShareLocalData(h);
      }
    } catch {}
    if (changed) writeShareRegistry(readShareRegistry());
  }

  let _batchExportProgressTimer = null;
  function setBatchExportProgress(percent, text) {
    const box = controls.exportProgress || document.getElementById("batchExportProgress");
    const fill = controls.exportProgressFill || document.getElementById("batchExportProgressFill");
    const textEl = controls.exportProgressText || document.getElementById("batchExportProgressText");
    if (!box) return;
    box.hidden = false;
    if (fill) fill.style.width = `${Math.max(0, Math.min(100, Number(percent) || 0))}%`;
    if (textEl) textEl.textContent = text || "";
    clearTimeout(_batchExportProgressTimer);
    _batchExportProgressTimer = setTimeout(() => hideBatchExportProgress(), 120000);
  }
  function hideBatchExportProgress() {
    clearTimeout(_batchExportProgressTimer);
    const box = controls.exportProgress || document.getElementById("batchExportProgress");
    const fill = controls.exportProgressFill || document.getElementById("batchExportProgressFill");
    const textEl = controls.exportProgressText || document.getElementById("batchExportProgressText");
    if (!box) return;
    box.hidden = true;
    if (fill) fill.style.width = "0%";
    if (textEl) textEl.textContent = "";
  }
  function isInAppSocialBrowser() {
    try {
      const ua = navigator.userAgent || "";
      return /Line\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(ua);
    } catch {
      return false;
    }
  }

  const controls = {
    panel: null,
    toggle: null,
    close: null,
    tabs: null,
    input: null,
    startBtn: null,
    sampleBtn: null,
    fileBtn: null,
    fileInput: null,
    progress: null,
    progressText: null,
    progressFill: null,
    totalCount: null,
    doorplateCount: null,
    gridCount: null,
    tabCountBadge: null,
    list: null,
    fitBoundsBtn: null,
    exportBtn: null,
    clearAllBtn: null,
    shareBtn: null,
    toggleBgLabelsBtn: null,
    toggleLabelsBtn: null,
    filterBtn: null,
    filterBadge: null,
    filterActiveBar: null,
    filterVisibleCount: null,
    filterTotalCount: null,
    filterResetQuickBtn: null,
    filterModeQuickBtn: null,
    filterDrawer: null,
    filterBackdrop: null,
    filterCloseBtn: null,
    filterResetAllBtn: null,
    filterBody: null,
    filterApplyBtn: null,
    filterMatchCount: null,
    driveUploadBtn: null,
    driveRestoreBtn: null,
    driveDeleteBtn: null,
    clearInputBtn: null,
    clearInputBtnTop: null,
    downloadJsonBtn: null,
    restoreJsonBtn: null,
    jsonFileInput: null,
    viewModeBtn: null,
    shareUploadResultBtn: null,
    exportProgress: null,
    exportProgressFill: null,
    exportProgressText: null,
    shareExitSection: null,
    exitShareBtn: null,
    quickSearchInput: null,
    quickSearchClearBtn: null,
    quickSearchCount: null,
  };

  function initControls() {
    controls.panel = document.getElementById("v2BatchMeterPanel");
    controls.toggle = document.getElementById("v2BatchMeterToggle");
    controls.close = document.getElementById("v2BatchMeterClose");
    controls.tabs = document.querySelectorAll('.v2-tab-btn[data-panel="batch"]');
    controls.input = document.getElementById("batchMeterInput");
    controls.startBtn = document.getElementById("batchMeterStartBtn");
    controls.sampleBtn = document.getElementById("batchMeterSampleBtn");
    controls.fileBtn = document.getElementById("batchMeterFileBtn");
    controls.fileInput = document.getElementById("batchMeterFileInput");
    controls.clearInputBtn = document.getElementById("batchMeterClearInputBtn");
    controls.clearInputBtnTop = document.getElementById("batchMeterClearInputBtnTop");
    controls.progress = document.getElementById("batchMeterProgress");
    controls.progressText = document.getElementById("batchMeterProgressText");
    controls.progressFill = document.getElementById("batchMeterProgressFill");
    controls.totalCount = document.getElementById("batchTotalCount");
    controls.doorplateCount = document.getElementById("batchDoorplateCount");
    controls.gridCount = document.getElementById("batchGridCount");
    controls.tabCountBadge = document.getElementById("v2BatchCount");
    controls.list = document.getElementById("batchMeterList");
    controls.fitBoundsBtn = document.getElementById("batchFitBoundsBtn");
    controls.exportBtn = document.getElementById("batchMeterExportBtn");
    controls.clearAllBtn = document.getElementById("batchClearAllBtn");
    controls.shareBtn = document.getElementById("batchShareBtn");

    controls.toggleBgLabelsBtn = document.getElementById("batchToggleBgLabelsBtn");
    controls.toggleLabelsBtn = document.getElementById("batchToggleLabelsBtn");
    controls.filterBtn = document.getElementById("batchFilterBtn");
    controls.mapSelectBtn = document.getElementById("batchMapSelectBtn");
    controls.filterBadge = document.getElementById("batchFilterBadge");
    controls.filterActiveBar = document.getElementById("batchFilterActiveBar");
    controls.filterVisibleCount = document.getElementById("batchFilterVisibleCount");
    controls.filterTotalCount = document.getElementById("batchFilterTotalCount");
    controls.filterResetQuickBtn = document.getElementById("batchFilterResetQuickBtn");
    controls.filterModeQuickBtn = document.getElementById("batchFilterModeQuickBtn");

    controls.filterDrawer = document.getElementById("batchFilterDrawer");
    controls.filterBackdrop = document.getElementById("batchFilterBackdrop");
    controls.filterCloseBtn = document.getElementById("batchFilterCloseBtn");
    controls.filterResetAllBtn = document.getElementById("batchFilterResetAllBtn");
    controls.filterBody = document.getElementById("batchFilterBody");
    controls.filterApplyBtn = document.getElementById("batchFilterApplyBtn");
    controls.filterMatchCount = document.getElementById("batchFilterMatchCount");

    controls.patrolBar = document.getElementById("batchPatrolBar");
    controls.pendingCount = document.getElementById("batchPendingCount");
    controls.doneCount = document.getElementById("batchDoneCount");
    controls.toggleHideDoneBtn = document.getElementById("batchToggleHideDoneBtn");
    controls.toggleDoneText = document.getElementById("batchToggleDoneText");
    controls.toggleDoneIcon = document.getElementById("batchToggleDoneIcon");
    controls.viewModeBtn = document.getElementById("batchViewModeBtn");

    controls.driveUploadBtn = document.getElementById("batchDriveUploadBtn");
    controls.driveRestoreBtn = document.getElementById("batchDriveRestoreBtn");
    controls.driveDeleteBtn = document.getElementById("batchDriveDeleteBtn");
    controls.templateBtn = document.getElementById("batchMeterTemplateBtn");
    controls.a4ReportBtn = document.getElementById("batchA4ReportBtn");
    controls.exportZipBtn = document.getElementById("batchExportZipBtn");
    controls.shareUploadResultBtn = document.getElementById("batchShareUploadResultBtn");
    controls.exportProgress = document.getElementById("batchExportProgress");
    controls.exportProgressFill = document.getElementById("batchExportProgressFill");
    controls.exportProgressText = document.getElementById("batchExportProgressText");
    controls.shareExitSection = document.getElementById("batchShareExitSection");
    controls.exitShareBtn = document.getElementById("batchExitShareBtn");
    controls.a4AutoRotateWrap = document.getElementById("batchA4AutoRotateWrap");
    controls.a4AutoRotateChk = document.getElementById("batchA4AutoRotateChk");
    controls.watermarkModeWrap = document.getElementById("batchWatermarkModeWrap");
    controls.watermarkModeBtns = controls.watermarkModeWrap
      ? Array.from(controls.watermarkModeWrap.querySelectorAll(".batch-wm-mode-btn"))
      : [];
    if (controls.a4AutoRotateChk) {
      controls.a4AutoRotateChk.checked = Boolean(state.a4AutoRotate);
      controls.a4AutoRotateWrap?.classList.toggle("is-checked", Boolean(state.a4AutoRotate));
    }
    updateWatermarkModeUI();
    controls.downloadJsonBtn = document.getElementById("batchDownloadJsonBtn");
    controls.restoreJsonBtn = document.getElementById("batchRestoreJsonBtn");
    controls.jsonFileInput = document.getElementById("batchJsonFileInput");
    controls.patrolFilterGroup = document.getElementById("batchPatrolFilterGroup");
    controls.photoFilterRow = document.getElementById("batchPhotoFilterRow");
    controls.photoStorageStat = document.getElementById("batchPhotoStorageStat");
    controls.quickSearchInput = document.getElementById("batchQuickSearchInput");
    controls.quickSearchClearBtn = document.getElementById("batchQuickSearchClearBtn");
    controls.quickSearchCount = document.getElementById("batchQuickSearchCount");
    applyListViewMode(state.listViewMode, { persist: false });
  }

  function applyListViewMode(mode, { persist = true } = {}) {
    const isCompact = mode === "compact";
    state.listViewMode = isCompact ? "compact" : "full";
    if (persist) {
      try { localStorage.setItem(BATCH_LIST_VIEW_MODE_LS_KEY, state.listViewMode); } catch {}
    }
    if (controls.list) {
      controls.list.classList.toggle("is-compact", isCompact);
    }
    if (controls.viewModeBtn) {
      controls.viewModeBtn.classList.toggle("is-active", isCompact);
      controls.viewModeBtn.setAttribute("aria-pressed", String(isCompact));
      controls.viewModeBtn.textContent = isCompact ? "☰ 精簡" : "🗂️ 完整";
      controls.viewModeBtn.title = isCompact
        ? "目前為精簡列表（一頁顯示多戶，點擊 ▾ 可展開單戶）；點擊切回完整大卡片"
        : "目前為完整大卡片；點擊切換精簡列表";
    }
    if (!isCompact) {
      hydrateAllMountedBatchCards();
    }
  }

  // 關閉其他面板 (使用全域互斥管理器)
  function closeOtherPanels() {
    if (window.__closeAllPanelsExcept) {
      window.__closeAllPanelsExcept("batch");
    } else {
      const s = document.getElementById("mapSearchPanel"), st = document.getElementById("mapSearchToggle");
      const lp = document.getElementById("layerMenuPanel"), lt = document.getElementById("layerMenuToggle");
      const cp = document.getElementById("v2CadastrePanel"), ct = document.getElementById("v2CadastreToggle");
      const ap = document.getElementById("v2AddressPanel"), at = document.getElementById("v2AddressToggle");
      const sp = document.getElementById("v2SyncPanel"), spt = document.getElementById("v2SyncToggle");
      s?.classList.remove("is-open"); st?.classList.remove("is-active"); st?.setAttribute("aria-expanded", "false");
      if (lp) lp.hidden = true; lt?.classList.remove("is-active"); lt?.setAttribute("aria-expanded", "false");
      cp?.classList.remove("is-open"); cp?.setAttribute("aria-hidden", "true"); ct?.classList.remove("is-active"); ct?.setAttribute("aria-expanded", "false");
      ap?.classList.remove("is-open"); ap?.setAttribute("aria-hidden", "true"); at?.classList.remove("is-active"); at?.setAttribute("aria-expanded", "false");
      sp?.classList.remove("is-open"); sp?.setAttribute("aria-hidden", "true"); spt?.classList.remove("is-active"); spt?.setAttribute("aria-expanded", "false");
    }
  }

  function setPanelOpen(open) {
    if (!controls.panel || !controls.toggle) return;
    if (open && !controls.panel.classList.contains("is-open")) {
      const e = new CustomEvent("v2-batch-open", { cancelable: true });
      if (!document.dispatchEvent(e)) return;
    }
    controls.panel.classList.toggle("is-open", open);
    controls.panel.setAttribute("aria-hidden", String(!open));
    controls.toggle.classList.toggle("is-active", open);
    controls.toggle.setAttribute("aria-expanded", String(open));
    if (open) {
      closeOtherPanels();
      syncBgLabelsBtnWithMap();
    } else {
      closeFilterDrawer();
    }
  }

  function switchTab(tabName) {
    controls.tabs.forEach(btn => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll('.v2-tab-pane[data-panel="batch"]').forEach(pane => {
      const active = pane.dataset.pane === tabName;
      pane.classList.toggle("is-active", active);
      pane.hidden = !active;
    });
  }


  // 本機電桿資料庫高速索引 (台南 points.json，23.8 萬筆現場設備)
  let localCodeIndex = null;
  let localNameIndex = null;
  function getLocalEquipmentIndexes() {
    if (localCodeIndex && localNameIndex) return { codeIndex: localCodeIndex, nameIndex: localNameIndex };
    const points = window.state?.points;
    if (Array.isArray(points) && points.length > 0) {
      localCodeIndex = new Map();
      localNameIndex = new Map();
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        if (p.code) {
          const c = String(p.code).toUpperCase().replace(/[^A-Z0-9]/g, "");
          if (!localCodeIndex.has(c)) localCodeIndex.set(c, p);
        }
        if (p.name) {
          const n = String(p.name).trim();
          if (!localNameIndex.has(n)) localNameIndex.set(n, p);
        }
      }
      return { codeIndex: localCodeIndex, nameIndex: localNameIndex };
    }
    return null;
  }

  function findLocalEquipmentPoint(code, name) {
    const indexes = getLocalEquipmentIndexes();
    if (!indexes) return null;
    if (code) {
      const c = String(code).toUpperCase().replace(/[^A-Z0-9]/g, "");
      const found = indexes.codeIndex.get(c);
      if (found) return found;
    }
    if (name) {
      const n = String(name).trim();
      const found = indexes.nameIndex.get(n);
      if (found) return found;
    }
    return null;
  }

  // --- 底圖設備標籤隱藏與顯示控制 ---
  function hideBackgroundPoleLabels() {
    const btn = document.getElementById("toggleLabelsBtn");
    if (btn && !btn.classList.contains("is-hidden")) {
      btn.click();
    }
    updateBgLabelsBtnUI(true);
  }

  function showBackgroundPoleLabels() {
    const btn = document.getElementById("toggleLabelsBtn");
    if (btn && btn.classList.contains("is-hidden")) {
      btn.click();
    }
    updateBgLabelsBtnUI(false);
  }

  function toggleBackgroundPoleLabels() {
    const btn = document.getElementById("toggleLabelsBtn");
    if (btn) {
      btn.click();
      const isHidden = btn.classList.contains("is-hidden");
      updateBgLabelsBtnUI(isHidden);
      showToast(isHidden ? "🚫 已為您隱藏設備標籤與點位" : "👁️ 已還原設備標籤與點位");
    }
  }

  function syncBgLabelsBtnWithMap() {
    const btn = document.getElementById("toggleLabelsBtn");
    const isHidden = btn ? btn.classList.contains("is-hidden") : false;
    updateBgLabelsBtnUI(isHidden);
  }

  function updateBgLabelsBtnUI(hidden) {
    state.bgLabelsHidden = hidden;
    if (!controls.toggleBgLabelsBtn) return;
    if (hidden) {
      controls.toggleBgLabelsBtn.textContent = "🚫 設備標籤";
      controls.toggleBgLabelsBtn.title = "底圖台電設備標籤：已隱藏（點擊顯示）";
      controls.toggleBgLabelsBtn.classList.add("is-hidden-state");
      controls.toggleBgLabelsBtn.classList.remove("is-active");
    } else {
      controls.toggleBgLabelsBtn.textContent = "👁️ 設備標籤";
      controls.toggleBgLabelsBtn.title = "底圖台電設備標籤：顯示中（點擊隱藏）";
      controls.toggleBgLabelsBtn.classList.remove("is-hidden-state");
      controls.toggleBgLabelsBtn.classList.add("is-active");
    }
  }

  function normalizeBatchSearchText(val) {
    return String(val == null ? "" : val).normalize("NFKC").toLowerCase().trim();
  }

  function normalizeBatchSearchCompact(val) {
    return normalizeBatchSearchText(val).replace(/[-_\s\u3000]+/g, "");
  }

  function recordMatchesQuickSearch(r, rawQuery) {
    const qRaw = normalizeBatchSearchText(rawQuery);
    if (!qRaw) return true;
    const qCompact = normalizeBatchSearchCompact(rawQuery);
    const seqNum = r.seqNo != null ? String(r.seqNo).trim() : "";
    if (qRaw.startsWith("#")) {
      const seqToken = qCompact.replace(/^#+/, "");
      return Boolean(seqToken) && seqNum === seqToken;
    }
    if (seqNum && qCompact && seqNum === qCompact) {
      return true;
    }
    const custFormatted = formatCustNo(r.custNo || "");
    const extraVals = r.extra && typeof r.extra === "object" ? Object.values(r.extra) : [];
    const fields = [r.custNo, custFormatted, r.addr, r.code, r.pole, r.notFoundNote, r.dispatchBatch, ...extraVals];
    for (let i = 0; i < fields.length; i++) {
      const val = fields[i];
      if (val == null || val === "") continue;
      if (normalizeBatchSearchText(val).includes(qRaw)) return true;
      if (qCompact && normalizeBatchSearchCompact(val).includes(qCompact)) return true;
    }
    return false;
  }

  function syncQuickSearchFeedback(visibleCount) {
    const hasQuickSearch = Boolean(String(state.quickSearchQuery || "").trim());
    if (controls.quickSearchCount) {
      controls.quickSearchCount.hidden = !hasQuickSearch;
      if (hasQuickSearch) controls.quickSearchCount.textContent = `${visibleCount} 筆`;
    }
    if (controls.quickSearchClearBtn) {
      controls.quickSearchClearBtn.hidden = !hasQuickSearch;
    }
    if (!controls.list) return;
    let emptyEl = controls.list.querySelector("#batchQuickSearchEmpty");
    if (hasQuickSearch && state.records.length > 0 && visibleCount === 0) {
      if (!emptyEl) {
        emptyEl = document.createElement("div");
        emptyEl.id = "batchQuickSearchEmpty";
        emptyEl.className = "batch-quick-search-empty";
        emptyEl.textContent = "找不到符合此關鍵字或電號的資料（可嘗試只輸入電號後幾碼）";
        controls.list.appendChild(emptyEl);
      }
    } else if (emptyEl) {
      emptyEl.remove();
    }
  }

  function clearQuickSearchInput(rerender = false) {
    state.quickSearchQuery = "";
    if (controls.quickSearchInput) controls.quickSearchInput.value = "";
    if (controls.quickSearchCount) controls.quickSearchCount.hidden = true;
    if (controls.quickSearchClearBtn) controls.quickSearchClearBtn.hidden = true;
    controls.list?.querySelector("#batchQuickSearchEmpty")?.remove();
    if (rerender) applyBatchCardVisibility();
  }

  function matchesPatrolStatusFilter(r) {
    const pf = state.patrolStatusFilter || "all";
    if (pf === "pending") return !r.inspected;
    if (pf === "done") return Boolean(r.inspected);
    return true;
  }

  function updatePatrolFilterUI() {
    const active = state.patrolStatusFilter || "all";
    const pendingBtn = document.getElementById("batchPatrolPendingBtn");
    const doneBtn = document.getElementById("batchPatrolDoneBtn");
    if (pendingBtn) {
      const isAct = active === "pending";
      pendingBtn.classList.toggle("is-active", isAct);
      pendingBtn.setAttribute("aria-pressed", String(isAct));
    }
    if (doneBtn) {
      const isAct = active === "done";
      doneBtn.classList.toggle("is-active", isAct);
      doneBtn.setAttribute("aria-pressed", String(isAct));
    }
  }

  function shouldHideRecordCard(r) {
    if (!r) return true;
    const keepAllInHighlight = state.filterDisplayMode === "highlight" && hasActiveConditionFilter();
    if (r.filteredOut && !keepAllInHighlight) return true;
    const hasQuickSearch = Boolean(String(state.quickSearchQuery || "").trim());
    if (hasQuickSearch && !recordMatchesQuickSearch(r, state.quickSearchQuery)) return true;
    if (!matchesPatrolStatusFilter(r)) return true;
    const pf = state.photoStatusFilter || "all";
    const cnt = r._photoCount || 0;
    if (pf === "no_photo") {
      if (cnt > 0) return true;
      if (!hasQuickSearch && state.patrolStatusFilter === "all" && state.hideInspected !== false && r.inspected && !r._keepVisibleWhileEditing) return true;
      return false;
    }
    if (pf === "has_photo") {
      return cnt === 0;
    }
    if (pf === "today_photo") {
      return !r._hasTodayPhoto;
    }
    if (pf === "not_found") {
      return !r.notFound;
    }
    if (!hasQuickSearch && state.patrolStatusFilter === "all" && state.hideInspected !== false && r.inspected && !r._keepVisibleWhileEditing) return true;
    return false;
  }

  function applyBatchCardVisibility() {
    renderVisibleBatchListChunks();
  }

  function updatePhotoFilterUI() {
    const row = controls.photoFilterRow || document.getElementById("batchPhotoFilterRow");
    if (!row) return;
    const active = state.photoStatusFilter || "all";
    const keepAllInHighlight = state.filterDisplayMode === "highlight" && hasActiveConditionFilter();
    const allUnfiltered = keepAllInHighlight
      ? (state.records || [])
      : (state.records || []).filter(r => !r.filteredOut);
    const base = allUnfiltered.filter(r => matchesPatrolStatusFilter(r));
    const visibleBase = (state.patrolStatusFilter === "all" && state.hideInspected !== false)
      ? base.filter(r => !r.inspected || r._keepVisibleWhileEditing)
      : base;
    let noCount = 0, hasCount = 0, todayCount = 0;
    base.forEach(r => {
      const cnt = r._photoCount || 0;
      if (cnt > 0) {
        hasCount++;
        if (r._hasTodayPhoto) todayCount++;
      }
    });
    noCount = visibleBase.filter(r => (r._photoCount || 0) === 0).length;
    const nfCount = allUnfiltered.filter(r => r.notFound).length;
    const elAll = document.getElementById("batchPfAll");
    const elNo = document.getElementById("batchPfNo");
    const elHas = document.getElementById("batchPfHas");
    const elToday = document.getElementById("batchPfToday");
    const elNf = document.getElementById("batchPfNotFound");
    if (elAll) elAll.textContent = String(visibleBase.length);
    if (elNo) elNo.textContent = String(noCount);
    if (elHas) elHas.textContent = String(hasCount);
    if (elToday) elToday.textContent = String(todayCount);
    if (elNf) elNf.textContent = String(nfCount);
    row.querySelectorAll(".batch-photo-filter-pill").forEach(btn => {
      btn.classList.toggle("is-active", btn.dataset.photoFilter === active);
    });
  }

  function formatBatchStorageBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return "0 MB";
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  async function purgeOwnOrphanBatchPhotos() {
    if (!window.BatchPhotoDB || state.isReadOnlyShare) return 0;
    try {
      const allPhotos = await window.BatchPhotoDB.getAllPhotos();
      const validUids = new Set((state.records || []).map(r => r.uid));
      const orphans = (allPhotos || []).filter((p) => {
        const pUid = window.BatchPhotoDB.resolveUid(p);
        return pUid && !pUid.startsWith("share_") && !validUids.has(pUid);
      });
      for (const p of orphans) {
        const pUid = window.BatchPhotoDB.resolveUid(p);
        try { await window.BatchPhotoDB.deletePhoto(pUid, p.id); } catch {}
      }
      return orphans.length;
    } catch {
      return 0;
    }
  }

  function updateBatchPhotoStorageStat() {
    const el = controls.photoStorageStat || document.getElementById("batchPhotoStorageStat");
    if (!el) return;
    let totalPhotos = 0;
    let totalBytes = 0;
    (state.records || []).forEach(r => {
      totalPhotos += Number(r._photoCount) || 0;
      totalBytes += Number(r._photoBytes) || 0;
    });
    const baseText = totalPhotos > 0
      ? `📷 本批照片用量：${totalPhotos} 張 / ${formatBatchStorageBytes(totalBytes)}`
      : "📷 本批照片用量：尚無照片（0 張）";

    if (!state.isReadOnlyShare && state.orphanPhotoCount > 0) {
      el.innerHTML = `
        <div>${escapeHtml(baseText)}</div>
        <div class="batch-orphan-photo-row">
          <span>⚠️ 另有 <strong>${state.orphanPhotoCount}</strong> 張先前清單殘留相片（${escapeHtml(formatBatchStorageBytes(state.orphanPhotoBytes))}）</span>
          <button id="batchCleanOrphanPhotosBtn" type="button" class="batch-orphan-clean-btn" title="僅清除不屬於目前清單的舊個人殘留照片">🧹 清理殘留</button>
        </div>
      `;
      el.querySelector("#batchCleanOrphanPhotosBtn")?.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const count = state.orphanPhotoCount;
        const sizeLabel = formatBatchStorageBytes(state.orphanPhotoBytes);
        const doClean = async () => {
          const removed = await purgeOwnOrphanBatchPhotos();
          await refreshAllBatchPhotoSlots();
          showToast(`🧹 已清除 ${removed} 張先前清單殘留相片！`);
        };
        if (window.GlobalModal && window.GlobalModal.confirm) {
          window.GlobalModal.confirm(
            `確定清除 <strong>${count} 張</strong>先前清單殘留的幽靈相片（約 ${escapeHtml(sizeLabel)}）？<br><small style="color:#64748b;">※ 目前清單已拍照片與進行中的派工分享照片完全不受影響。</small>`,
            () => { doClean(); }
          );
        } else if (window.confirm(`確定清除 ${count} 張先前清單殘留相片（約 ${sizeLabel}）？`)) {
          doClean();
        }
      });
    } else {
      el.textContent = baseText;
    }
  }

  let _pendingFlyPopupSeq = 0;

  function hasActiveConditionFilter() {
    return Boolean(state.records && state.records.some(r => r.filteredOut));
  }

  function shouldHideMarkerGroup(marker) {
    const group = marker?._batchClusterGroup;
    if (!group || !group.length) return false;
    const keepAllOnMap = state.filterDisplayMode === "highlight" && hasActiveConditionFilter();
    let activeGroup = keepAllOnMap ? group : group.filter(item => !item.r.filteredOut);
    if (_dispatchSelectActive && _dispatchHideAssigned) {
      activeGroup = activeGroup.filter(item => !item.r.dispatchBatch);
    }
    if (!activeGroup.length) return true;
    const hasOpenPopup = Boolean(marker.isPopupOpen && marker.isPopupOpen());
    const hasEditingHold = activeGroup.some(item => item.r._keepVisibleWhileEditing);
    const hasTempPeek = activeGroup.some(item => item.r._tempInspectPeek);
    if (hasOpenPopup || hasEditingHold || hasTempPeek) return false;
    const patrolGroup = activeGroup.filter(item => matchesPatrolStatusFilter(item.r));
    if (!patrolGroup.length) return true;
    const pf = state.photoStatusFilter || "all";
    if (pf === "has_photo") {
      return !patrolGroup.some(item => (item.r._photoCount || 0) > 0);
    }
    if (pf === "today_photo") {
      return !patrolGroup.some(item => Boolean(item.r._hasTodayPhoto));
    }
    if (pf === "not_found") {
      return !patrolGroup.some(item => Boolean(item.r.notFound));
    }
    if (pf === "no_photo") {
      return !patrolGroup.some(item => (item.r._photoCount || 0) === 0 && !(state.patrolStatusFilter === "all" && state.hideInspected !== false && item.r.inspected));
    }
    if (state.patrolStatusFilter !== "all" || state.hideInspected === false) return false;
    return patrolGroup.every(item => item.r.inspected);
  }

  function clearTempInspectPeeks(exceptUid = null) {
    (state.records || []).forEach(r => {
      if (!r._tempInspectPeek || r.uid === exceptUid) return;
      if (r.marker?.isPopupOpen && r.marker.isPopupOpen()) return;
      r._tempInspectPeek = false;
      updateMarkerInspectedUI(r);
    });
  }

  function releaseEditingHold(exceptUid = null) {
    (state.records || []).forEach(r => {
      if (!r._keepVisibleWhileEditing || r.uid === exceptUid) return;
      if (r.marker?.isPopupOpen && r.marker.isPopupOpen()) return;
      r._keepVisibleWhileEditing = false;
      updateCardInspectedUI(r);
      updateMarkerInspectedUI(r);
      updatePopupInspectedUI(r);
    });
  }

  window.__finishEditingBatchPhoto = function(uid) {
    const rec = state.records.find(r => r.uid === uid);
    if (!rec) return;
    rec._keepVisibleWhileEditing = false;
    updateCardInspectedUI(rec);
    updatePopupInspectedUI(rec);
    if (rec.marker?.isPopupOpen && rec.marker.isPopupOpen() && state.hideInspected !== false) {
      const group = rec.marker._batchClusterGroup || [{ r: rec }];
      if (group.every(g => g.r.inspected && !g.r._keepVisibleWhileEditing)) {
        getMap()?.closePopup();
      }
    }
    updateMarkerInspectedUI(rec);
    if (state.hideInspected !== false && rec.inspected) {
      showToast(`✓ 已完成並隱藏 #${rec.seqNo}`);
    }
  };

  // ============================================================
  // 地圖標籤視野裁切 (Viewport Culling)
  // 僅將目前螢幕可視範圍（加 25% 平移緩衝區）內的 Marker 與 Tooltip 掛載至 DOM
  // 視窗外的數百上千個節點自動脫離 DOM，大幅消除縮放拖曳卡頓並維持 60 FPS
  // ============================================================
  let _lastCullingStats = "";

  // 密集點位自動隱藏地址標籤：視窗內超過門檻且尚未放大到街道等級時，只保留數字圖標
  // （小批次維持原本常駐標籤；放大到 BATCH_LABEL_ALWAYS_ZOOM 以上一律顯示）
  const BATCH_LABEL_DENSE_LIMIT = 150;
  const BATCH_LABEL_ALWAYS_ZOOM = 17;
  let _batchDenseLabelsHidden = false;
  let _batchDenseHintShown = false;

  function batchLabelsAllowedNow() {
    return state.showLabels !== false && state.labelMode !== "pins" && !_batchDenseLabelsHidden;
  }

  // 依目前密度狀態同步單一 Marker 的地址標籤開關（僅在真正需要顯示時才動態綁定 Tooltip）
  function syncBatchMarkerTooltip(marker) {
    if (!marker) return;
    const shouldShow = batchLabelsAllowedNow() || (marker.isPopupOpen && marker.isPopupOpen());
    let tooltip = marker.getTooltip && marker.getTooltip();
    if (shouldShow) {
      if (!tooltip && marker._batchLabelHtml) {
        marker.bindTooltip(marker._batchLabelHtml, {
          permanent: true, // 常駐標籤；實際於需要時才延遲綁定以降低千點掛載成本
          direction: "top",
          offset: [0, -14],
          className: "batch-meter-map-tooltip"
        });
        tooltip = marker.getTooltip();
      }
      if (tooltip && !marker.isTooltipOpen()) {
        marker.openTooltip();
      }
    } else if (tooltip && marker.isTooltipOpen()) {
      marker.closeTooltip();
    }
  }

  // 只在已跑或找不到狀態真的改變時才寫入 DOM class，避免每次裁切都觸發大量樣式重算
  function applyBatchMarkerDoneClass(marker, isAllDone, force = false, hasNotFound = null) {
    const group = marker?._batchClusterGroup;
    const nf = hasNotFound === null ? Boolean(group && group.some(item => item.r.notFound)) : Boolean(hasNotFound);
    const pin = (force || marker._batchDoneApplied !== isAllDone || marker._batchNotFoundApplied !== nf)
      ? marker.getElement()?.querySelector(".batch-marker-pin")
      : null;
    if (pin) {
      pin.classList.toggle("is-all-done", isAllDone);
      pin.classList.toggle("is-not-found", nf);
      marker._batchDoneApplied = isAllDone;
      marker._batchNotFoundApplied = nf;
    }
    const tooltipEl = marker.getTooltip?.()?.getElement?.();
    if (tooltipEl && (force || marker._batchTooltipDoneApplied !== isAllDone || marker._batchTooltipNotFoundApplied !== nf)) {
      tooltipEl.classList.toggle("is-all-done", isAllDone);
      tooltipEl.classList.toggle("is-not-found", nf);
      marker._batchTooltipDoneApplied = isAllDone;
      marker._batchTooltipNotFoundApplied = nf;
    }
  }

  // 篩選「✨ 高亮顯示全部」視覺分層：符合條件放大發光置頂，不符合條件半透明淡化置底
  function applyBatchMarkerFilterVisual(marker, filterVisual, force = false) {
    if (!marker) return;
    const isHl = filterVisual === "highlight";
    const isDim = filterVisual === "dim";
    if (force || marker._batchFilterVisual !== filterVisual) {
      const pin = marker.getElement()?.querySelector(".batch-marker-pin");
      if (pin) {
        pin.classList.toggle("is-filter-highlight", isHl);
        pin.classList.toggle("is-filter-dim", isDim);
        marker._batchFilterVisual = filterVisual;
      }
      const nextZ = isHl ? 1000 : (isDim ? -200 : 0);
      if (marker._batchFilterZOffset !== nextZ && typeof marker.setZIndexOffset === "function") {
        marker.setZIndexOffset(nextZ);
        marker._batchFilterZOffset = nextZ;
      }
    }
    const tooltipEl = marker.getTooltip?.()?.getElement?.();
    if (tooltipEl && (force || marker._batchTooltipFilterVisual !== filterVisual)) {
      tooltipEl.classList.toggle("is-filter-highlight", isHl);
      tooltipEl.classList.toggle("is-filter-dim", isDim);
      marker._batchTooltipFilterVisual = filterVisual;
    }
  }

  // --- 分批派工：地圖拉框／連點選取模式 (方案 B，保留原始序號) ---
  let _dispatchSelectActive = false;
  let _dispatchHideAssigned = false;
  const _dispatchSelectedUids = new Set();
  let _dispatchDrawMode = "box"; // "box" | "pan"
  let _dispatchBoxRectLayer = null;
  let _dispatchDragOrigin = null;
  let _dispatchBarEl = null;
  let _dispatchListenersBound = false;
  let _suppressNextMarkerClickUntil = 0;

  function persistBatchRecordsToStorage() {
    if (state.isReadOnlyShare) return;
    try {
      localStorage.setItem("tp_batch_meter_bookmarks_v1", JSON.stringify(getCleanRecords()));
    } catch {}
  }

  function hasAnyDispatchedRecords() {
    return !state.isReadOnlyShare && Boolean(state.records && state.records.some(r => Boolean(r.dispatchBatch)));
  }

  function getNextAutoDispatchBatchName() {
    let maxN = 0;
    (state.records || []).forEach(r => {
      const m = String(r.dispatchBatch || "").trim().match(/^第(\d+)批$/);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxN) maxN = n;
      }
    });
    return `第${maxN + 1}批`;
  }

  function assignDispatchBatchToRecords(targetRecs, rawName) {
    const recs = Array.isArray(targetRecs) ? targetRecs : [];
    const name = String(rawName || "").trim().slice(0, 40) || getNextAutoDispatchBatchName();
    if (!recs.length) return name;
    recs.forEach(r => {
      if (r) r.dispatchBatch = name;
    });
    persistBatchRecordsToStorage();
    renderBatchList();
    updateFilterStatusUI();
    if (state.activeFilters && state.activeFilters["派工批次"]) {
      applyFilters();
    } else {
      updateBatchViewportCulling();
    }
    if (_dispatchSelectActive) {
      syncDispatchBarUI();
    }
    return name;
  }

  function unassignDispatchBatchFromRecords(targetRecs) {
    const recs = Array.isArray(targetRecs) ? targetRecs : [];
    if (!recs.length) return;
    const hadDispatchFilter = Boolean(state.activeFilters && state.activeFilters["派工批次"]);
    recs.forEach(r => {
      if (r) r.dispatchBatch = "";
    });
    if (!hasAnyDispatchedRecords()) {
      if (state.activeFilters && state.activeFilters["派工批次"]) {
        delete state.activeFilters["派工批次"];
      }
      _dispatchHideAssigned = false;
    }
    persistBatchRecordsToStorage();
    renderBatchList();
    updateFilterStatusUI();
    if (hadDispatchFilter) {
      applyFilters();
    } else {
      updateBatchViewportCulling();
    }
    if (_dispatchSelectActive) {
      syncDispatchBarUI();
    }
  }

  function clearDispatchBatchTags(specificBatchName = null) {
    const targetName = specificBatchName ? String(specificBatchName).trim() : null;
    (state.records || []).forEach(r => {
      if (!targetName || r.dispatchBatch === targetName) {
        r.dispatchBatch = "";
      }
    });
    if (state.activeFilters && state.activeFilters["派工批次"]) {
      delete state.activeFilters["派工批次"];
    }
    if (!hasAnyDispatchedRecords()) {
      _dispatchHideAssigned = false;
    }
    persistBatchRecordsToStorage();
    applyFilters();
    renderBatchList();
    updateBatchViewportCulling();
    if (_dispatchSelectActive) {
      syncDispatchBarUI();
    }
  }

  function isRecordSelectableOnMap(r) {
    if (!r || !Number.isFinite(r.lat) || !Number.isFinite(r.lng)) return false;
    if (_dispatchSelectActive && _dispatchHideAssigned && r.dispatchBatch) return false;
    if (state.filterDisplayMode !== "highlight" && r.filteredOut) return false;
    if (!matchesPatrolStatusFilter(r)) return false;
    const pf = state.photoStatusFilter || "all";
    if (pf === "has_photo") return (r._photoCount || 0) > 0;
    if (pf === "today_photo") return Boolean(r._hasTodayPhoto);
    if (pf === "not_found") return Boolean(r.notFound);
    if (pf === "no_photo" && ((r._photoCount || 0) > 0 || (state.patrolStatusFilter === "all" && state.hideInspected !== false && r.inspected))) return false;
    if (state.patrolStatusFilter === "all" && state.hideInspected !== false && r.inspected && !r._keepVisibleWhileEditing && !r._tempInspectPeek) return false;
    return true;
  }

  function applyBatchMarkerDispatchVisual(marker, isSelected, force = false) {
    if (!marker) return;
    const group = marker._batchClusterGroup || [];
    const selectable = group.map(item => item.r).filter(isRecordSelectableOnMap);
    const isAssignedDim = Boolean(
      _dispatchSelectActive &&
      !_dispatchHideAssigned &&
      !isSelected &&
      selectable.length > 0 &&
      selectable.every(r => Boolean(r.dispatchBatch))
    );
    if (force || marker._batchDispatchSelected !== isSelected || marker._batchDispatchAssigned !== isAssignedDim) {
      const pin = marker.getElement()?.querySelector(".batch-marker-pin");
      if (pin) {
        pin.classList.toggle("is-dispatch-selected", isSelected);
        pin.classList.toggle("is-dispatch-assigned", isAssignedDim);
        marker._batchDispatchSelected = isSelected;
        marker._batchDispatchAssigned = isAssignedDim;
      }
      if (typeof marker.setZIndexOffset === "function") {
        const baseZ = Number(marker._batchFilterZOffset) || 0;
        const targetZ = isSelected ? 1200 : baseZ;
        if (marker._batchEffectiveZOffset !== targetZ) {
          marker.setZIndexOffset(targetZ);
          marker._batchEffectiveZOffset = targetZ;
        }
      }
    }
    const tooltipEl = marker.getTooltip?.()?.getElement?.();
    if (tooltipEl && (force || marker._batchTooltipDispatchSelected !== isSelected)) {
      tooltipEl.classList.toggle("is-dispatch-selected", isSelected);
      marker._batchTooltipDispatchSelected = isSelected;
    }
  }

  // 取得同座標群組中目前可顯示／可圈選的子集合（若全部暫時隱藏則退回完整群組）
  function getActiveClusterItems(marker) {
    const group = marker?._batchClusterGroup;
    if (!Array.isArray(group) || !group.length) return [];
    const visible = group.filter(item => isRecordSelectableOnMap(item.r));
    return visible.length > 0 ? visible : group;
  }

  // 動態同步同座標群組紅角標 (+N)、主序號與地圖標籤，確保圖面數字與篩選／已跑隱藏／可圈選筆數完全一致
  function applyBatchMarkerClusterBadge(marker, force = false) {
    if (!marker) return;
    const activeItems = getActiveClusterItems(marker);
    if (!activeItems.length) return;
    const activeList = activeItems.map(item => item.r);
    const primaryRec = activeList[0];
    const badgeKey = activeList.map(r => r.seqNo).join(",");

    if (marker._batchLabelAppliedKey !== badgeKey) {
      const dominantDistrict = typeof state._dominantDistrict === "string"
        ? state._dominantDistrict
        : getBatchDominantDistrict(state.records);
      const labelHtml = buildBatchMarkerLabelHtml(activeItems, dominantDistrict);
      marker._batchLabelHtml = labelHtml;
      marker._batchLabelAppliedKey = badgeKey;
      if (marker.getTooltip?.()) {
        marker.setTooltipContent(labelHtml);
      }
    }

    if (!force && marker._batchBadgeAppliedKey === badgeKey) return;
    const pin = marker.getElement()?.querySelector(".batch-marker-pin");
    if (!pin) return;
    const mainEl = pin.querySelector(".batch-marker-pin-main");
    if (mainEl && primaryRec) mainEl.textContent = String(primaryRec.seqNo);
    if (primaryRec) pin.classList.toggle("is-wide-seq", String(primaryRec.seqNo).length >= 4);
    if (activeList.length > 1) {
      let badgeEl = pin.querySelector(".batch-marker-pin-badge");
      if (!badgeEl) {
        badgeEl = document.createElement("span");
        badgeEl.className = "batch-marker-pin-badge";
        pin.appendChild(badgeEl);
      }
      badgeEl.textContent = `+${activeList.length - 1}`;
      pin.classList.add("is-cluster");
      const hasDoorplate = activeList.some(r => r.locType === "doorplate");
      const clusterTypeName = hasDoorplate ? "同門牌/住址" : "共用變壓器/桿位";
      pin.title = `⚡ ${clusterTypeName}: 共 ${activeList.length} 只電表 (#${activeList.map(r => r.seqNo).join(",")})`;
    } else {
      pin.querySelector(".batch-marker-pin-badge")?.remove();
      pin.classList.remove("is-cluster");
      if (primaryRec) {
        pin.title = `#${primaryRec.seqNo} ${primaryRec.addr || primaryRec.code || ""}`;
      }
    }
    marker._batchBadgeAppliedKey = badgeKey;
  }

  function getDispatchFilterPillInfo() {
    const condActive = hasActiveConditionFilter();
    const isHighlight = condActive && state.filterDisplayMode === "highlight";
    const extras = [];
    const pfPatrol = state.patrolStatusFilter || "all";
    if (pfPatrol === "done") extras.push("僅已跑");
    else if (pfPatrol === "pending") extras.push("僅待跑");
    const pfPhoto = state.photoStatusFilter || "all";
    if (pfPhoto === "no_photo") extras.push("未拍");
    else if (pfPhoto === "has_photo") extras.push("有照");
    else if (pfPhoto === "today_photo") extras.push("今日照");
    else if (pfPhoto === "not_found") extras.push("找不到");

    if (!condActive && !extras.length) return null;

    let text = "";
    let title = "";
    if (isHighlight) {
      text = extras.length ? `✨ 高亮篩選·${extras.join("·")}` : "✨ 高亮篩選";
      title = "目前為條件篩選高亮模式（畫面上所有點位皆可圈選）";
    } else if (condActive) {
      const total = (state.records || []).length;
      const matched = (state.records || []).filter(r => !r.filteredOut).length;
      text = extras.length ? `🌪️ 篩選中·${extras.join("·")}` : "🌪️ 篩選中";
      title = `目前啟用條件篩選「僅顯示符合」（${matched}/${total} 筆），圈選只會計入符合條件的電表`;
    } else {
      text = `🌪️ 篩選：${extras.join("·")}`;
      title = `目前啟用清單狀態篩選（${extras.join("、")}），圈選只會計入目前顯示的電表`;
    }
    return { text, title, isHighlight };
  }

  function toggleDispatchMarkerGroup(marker) {
    if (!_dispatchSelectActive || !marker) return;
    const group = marker._batchClusterGroup || [];
    const selectable = group.map(item => item.r).filter(isRecordSelectableOnMap);
    if (!selectable.length) return;
    const allSelected = selectable.every(r => _dispatchSelectedUids.has(r.uid));
    if (allSelected) {
      selectable.forEach(r => _dispatchSelectedUids.delete(r.uid));
    } else {
      selectable.forEach(r => _dispatchSelectedUids.add(r.uid));
    }
    syncDispatchBarUI();
    updateBatchViewportCulling();
  }

  let _dispatchListModalEl = null;

  function getDispatchSelectedRecords() {
    return (state.records || []).filter(r => _dispatchSelectedUids.has(r.uid));
  }

  function cleanTsvCell(v) {
    return String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();
  }

  // 做法 A：純原始匯入欄位 TSV（供直接 Ctrl+V 貼到 Excel，不含定位型態／經緯度／導航網址）
  function buildSelectedTsvText(records) {
    const recs = Array.isArray(records) ? records : [];
    const skipExtra = new Set([
      "序號", "編號", "電號", "用電地址", "地址", "addr", "address",
      "土木設備", "土木設備(桿名)", "桿名", "設備", "pole",
      "圖號座標", "圖號", "code", "定位型態",
      "電表表號", "電表號碼", "表號", "檢定期限", "檢驗期別"
    ]);
    const extraKeys = [];
    const seenExtra = new Set();
    let hasMeterNo = false;
    let hasInspectTerm = false;

    recs.forEach(r => {
      if (r.meterNo) hasMeterNo = true;
      if (r.inspectTerm || r.extra?.["檢定期限"]) hasInspectTerm = true;
      if (r.extra && typeof r.extra === "object") {
        Object.keys(r.extra).forEach(rawK => {
          const k = String(rawK || "").trim();
          if (!k || seenExtra.has(k) || skipExtra.has(k) || skipExtra.has(k.toLowerCase())) return;
          seenExtra.add(k);
          extraKeys.push(k);
        });
      }
    });

    const headers = ["序號", "電號", ...extraKeys];
    if (hasMeterNo) headers.push("電表表號");
    if (hasInspectTerm) headers.push("檢定期限");
    headers.push("用電地址", "土木設備", "圖號座標");

    const lines = [headers.map(cleanTsvCell).join("\t")];
    recs.forEach(r => {
      const cols = [r.seqNo ?? "", r.custNo || ""];
      extraKeys.forEach(k => cols.push(r.extra?.[k] ?? ""));
      if (hasMeterNo) cols.push(r.meterNo || "");
      if (hasInspectTerm) cols.push(r.inspectTerm || r.extra?.["檢定期限"] || "");
      cols.push(r.addr || "", r.pole || "", r.code || "");
      lines.push(cols.map(cleanTsvCell).join("\t"));
    });
    return lines.join("\r\n");
  }

  function closeDispatchSelectedListModal() {
    if (_dispatchListModalEl) {
      _dispatchListModalEl.hidden = true;
    }
  }

  function ensureDispatchListModalEl() {
    if (_dispatchListModalEl && document.body.contains(_dispatchListModalEl)) return _dispatchListModalEl;
    const wrap = document.createElement("div");
    wrap.id = "batchDispatchListModal";
    wrap.className = "bm-dispatch-modal-backdrop";
    wrap.hidden = true;
    wrap.innerHTML = `
      <div class="bm-dispatch-modal" role="dialog" aria-modal="true" aria-labelledby="bmDispatchListTitle">
        <header class="bm-dispatch-modal-head">
          <strong id="bmDispatchListTitle" class="bm-dispatch-modal-title">📋 已圈選電表清單（<span id="bmDispatchModalCount">0</span> 筆）</strong>
          <button type="button" id="bmDispatchModalCloseBtn" class="bm-dispatch-modal-close" aria-label="關閉清單視窗" title="關閉（保留地圖圈選）">×</button>
        </header>
        <div class="bm-dispatch-modal-actions">
          <button type="button" id="bmDispatchCopyTsvBtn" class="bm-dispatch-act-btn is-copy">📋 複製貼 Excel</button>
          <button type="button" id="bmDispatchExportXlsxBtn" class="bm-dispatch-act-btn is-xlsx">📥 匯出 Excel (.xlsx)</button>
          <button type="button" id="bmDispatchMarkAssignedBtn" class="bm-dispatch-act-btn is-mark">🏷️ 標記已派工</button>
          <button type="button" id="bmDispatchToShareBtn" class="bm-dispatch-act-btn is-share">🔗 分批分享連結</button>
        </div>
        <p class="bm-dispatch-modal-hint">複製格式保留原始匯入欄位與原序號，可直接到 Excel 按 <strong>Ctrl+V</strong> 貼上；點右側 <strong>✕</strong> 可單筆剔除。</p>
        <div id="bmDispatchListTableWrap" class="bm-dispatch-table-wrap"></div>
      </div>
    `;
    document.body.appendChild(wrap);

    wrap.addEventListener("click", (e) => {
      if (e.target === wrap) closeDispatchSelectedListModal();
    });
    wrap.querySelector("#bmDispatchModalCloseBtn")?.addEventListener("click", closeDispatchSelectedListModal);

    async function copyRecordsTsvWithFeedback(recs, btnEl, defaultLabel = "📋 複製貼 Excel") {
      if (!Array.isArray(recs) || !recs.length) return false;
      const tsv = buildSelectedTsvText(recs);
      let ok = false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(tsv);
          ok = true;
        }
      } catch {}
      if (!ok) {
        try {
          const ta = document.createElement("textarea");
          ta.value = tsv;
          ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;";
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand("copy");
          ta.remove();
        } catch {}
      }
      if (ok) {
        if (btnEl) {
          const orig = btnEl.dataset.origLabel || defaultLabel;
          btnEl.dataset.origLabel = orig;
          btnEl.textContent = `✓ 已複製 ${recs.length} 筆！可直接 Ctrl+V`;
          btnEl.classList.add("is-copied");
          setTimeout(() => {
            btnEl.textContent = btnEl.dataset.origLabel || defaultLabel;
            btnEl.classList.remove("is-copied");
          }, 2400);
        }
        showToast(`📋 已複製 ${recs.length} 筆（原欄位 TSV），請至 Excel 按 Ctrl+V 貼上！`);
      } else {
        showToast("複製失敗，請改用「匯出 Excel」下載檔案", "error");
      }
      return ok;
    }

    wrap.querySelector("#bmDispatchCopyTsvBtn")?.addEventListener("click", async () => {
      const recs = getDispatchSelectedRecords();
      if (!recs.length) return;
      await copyRecordsTsvWithFeedback(recs, wrap.querySelector("#bmDispatchCopyTsvBtn"), "📋 複製貼 Excel");
    });

    wrap.querySelector("#bmDispatchExportXlsxBtn")?.addEventListener("click", () => {
      const recs = getDispatchSelectedRecords();
      if (!recs.length) return;
      exportToExcel(recs, { filenamePrefix: "圈選電表清單" });
    });

    wrap.querySelector("#bmDispatchMarkAssignedBtn")?.addEventListener("click", async () => {
      const recs = getDispatchSelectedRecords();
      if (!recs.length) return;
      const assignedCnt = recs.filter(r => Boolean(r.dispatchBatch)).length;
      const defaultName = getNextAutoDispatchBatchName();
      let chosenName = null;
      if (window.GlobalModal && window.GlobalModal.show) {
        chosenName = await new Promise((resolve) => {
          let settled = false;
          const done = (v) => {
            if (settled) return;
            settled = true;
            resolve(v);
          };
          const modalOpts = {
            title: `🏷️ 標記 ${recs.length} 只為已派工`,
            content: `
              <div style="font-size:13px;line-height:1.5;color:#334155;">
                <label for="bmDispatchBatchNameInput">派工批號／名稱（最多 40 字）：</label>
                <input id="bmDispatchBatchNameInput" type="text" maxlength="40" value="${escapeHtml(defaultName)}" placeholder="例：第1批、東區-阿明"
                  style="width:100%;margin-top:6px;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;box-sizing:border-box;" />
                <p style="margin:8px 0 0;font-size:11.5px;color:#64748b;">此標記僅供內業分批派工記錄，完全不影響現場已跑與相片，亦不會刪除已傳出的分享連結。${assignedCnt > 0 ? `<br><strong style="color:#6d28d9;">目前選取中有 ${assignedCnt} 只已有派工標記，可改填新批號覆寫，或按「回復未派工」退回。</strong>` : ""}</p>
              </div>
            `,
            type: "confirm",
            confirmText: "🏷️ 確定標記",
            cancelText: "取消",
            onConfirm: () => {
              const val = document.getElementById("bmDispatchBatchNameInput")?.value?.trim() || defaultName;
              done(val);
            },
            onCancel: () => done(null)
          };
          if (assignedCnt > 0) {
            modalOpts.discardText = "↩️ 回復未派工";
            modalOpts.onDiscard = () => done("__CLEAR__");
          }
          window.GlobalModal.show(modalOpts);
          setTimeout(() => {
            const inp = document.getElementById("bmDispatchBatchNameInput");
            if (inp) { inp.focus(); inp.select(); }
          }, 40);
        });
      } else {
        const res = window.prompt(`將 ${recs.length} 只標記為已派工，請輸入批號／名稱：`, defaultName);
        if (res !== null) chosenName = res.trim() || defaultName;
      }
      if (chosenName === null) return;
      if (chosenName === "__CLEAR__") {
        unassignDispatchBatchFromRecords(recs);
        renderDispatchSelectedListModal();
        showToast(`↩️ 已將 ${assignedCnt} 只回復為「未派工」（不影響已跑與相片）`);
        return;
      }
      const savedName = assignDispatchBatchToRecords(recs, chosenName);
      renderDispatchSelectedListModal();
      showToast(`🏷️ 已將 ${recs.length} 只標記為「${savedName}」（不影響已跑與相片）`);
    });

    wrap.querySelector("#bmDispatchToShareBtn")?.addEventListener("click", () => {
      const recs = getDispatchSelectedRecords();
      if (!recs.length) return;
      const picked = new Set(recs.map(r => r.uid));
      closeDispatchSelectedListModal();
      exitBatchDispatchSelectMode({ clearSelection: true });
      handleShareLinkClick({ preselectedUids: picked });
    });

    wrap.querySelector("#bmDispatchListTableWrap")?.addEventListener("click", (e) => {
      const delBtn = e.target.closest("[data-dispatch-remove-uid]");
      if (!delBtn) return;
      const uid = delBtn.dataset.dispatchRemoveUid;
      if (!uid) return;
      _dispatchSelectedUids.delete(uid);
      syncDispatchBarUI();
      updateBatchViewportCulling();
      if (_dispatchSelectedUids.size === 0) {
        closeDispatchSelectedListModal();
        showToast("已清空所有圈選電表");
      } else {
        renderDispatchSelectedListModal();
      }
    });

    _dispatchListModalEl = wrap;
    return wrap;
  }

  function renderDispatchSelectedListModal() {
    const modal = ensureDispatchListModalEl();
    const recs = getDispatchSelectedRecords();
    const cntEl = modal.querySelector("#bmDispatchModalCount");
    const tableWrap = modal.querySelector("#bmDispatchListTableWrap");
    if (cntEl) cntEl.textContent = String(recs.length);
    if (!tableWrap) return;

    const showTerm = recs.some(r => Boolean(r.inspectTerm || r.extra?.["檢定期限"]));
    const showType = recs.some(r => Boolean(r.extra?.["型式"]));
    const rowsHtml = recs.map(r => `
      <tr>
        <td class="col-seq">#${r.seqNo ?? ""}${r.dispatchBatch ? `<span class="bm-dispatch-row-tag" title="派工批次：${escapeHtml(r.dispatchBatch)}">${escapeHtml(r.dispatchBatch)}</span>` : ""}</td>
        <td class="col-cust">${escapeHtml(formatCustNo(r.custNo) || r.custNo || "")}</td>
        ${showType ? `<td class="col-mini">${escapeHtml(r.extra?.["型式"] || "")}</td>` : ""}
        ${showTerm ? `<td class="col-mini">${escapeHtml(r.inspectTerm || r.extra?.["檢定期限"] || "")}</td>` : ""}
        <td class="col-addr">${escapeHtml(r.addr || "")}</td>
        <td class="col-pole">${escapeHtml(r.pole || "")}</td>
        <td class="col-code">${escapeHtml(r.code || "")}</td>
        <td class="col-del"><button type="button" class="bm-dispatch-row-del" data-dispatch-remove-uid="${escapeHtml(r.uid)}" title="從圈選清單剔除此筆" aria-label="剔除 #${r.seqNo ?? ""}">✕</button></td>
      </tr>
    `).join("");

    tableWrap.innerHTML = `
      <table class="bm-dispatch-table">
        <thead>
          <tr>
            <th>序號</th>
            <th>電號</th>
            ${showType ? "<th>型式</th>" : ""}
            ${showTerm ? "<th>檢定期限</th>" : ""}
            <th>用電地址</th>
            <th>土木設備</th>
            <th>圖號座標</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
  }

  function openDispatchSelectedListModal() {
    const recs = getDispatchSelectedRecords();
    if (!recs.length) {
      showToast("尚未圈選任何電表，請先拉框或點選圖標", "dup");
      return;
    }
    const modal = ensureDispatchListModalEl();
    renderDispatchSelectedListModal();
    modal.hidden = false;
  }

  let _dispatchManagerModalEl = null;
  let _mgrExpandedBatch = null;
  const _mgrSelectedUidsByBatch = new Map();

  function getMgrBatchSelectedSet(batchName, batchRecords = null) {
    let set = _mgrSelectedUidsByBatch.get(batchName);
    if (!set) {
      set = new Set();
      _mgrSelectedUidsByBatch.set(batchName, set);
    }
    if (Array.isArray(batchRecords)) {
      const valid = new Set(batchRecords.map(r => r.uid));
      for (const uid of Array.from(set)) {
        if (!valid.has(uid)) set.delete(uid);
      }
    }
    return set;
  }

  function closeDispatchBatchManagerModal() {
    if (_dispatchManagerModalEl) {
      _dispatchManagerModalEl.hidden = true;
    }
  }

  function getDispatchBatchSummaries() {
    const byName = new Map();
    let total = 0;
    let assignedCount = 0;
    (state.records || []).forEach(r => {
      total++;
      const name = String(r.dispatchBatch || "").trim();
      if (!name) return;
      assignedCount++;
      if (!byName.has(name)) {
        byName.set(name, { name, count: 0, inspectedCount: 0, pendingCount: 0, records: [] });
      }
      const g = byName.get(name);
      g.count++;
      g.records.push(r);
      if (r.inspected) g.inspectedCount++;
      else g.pendingCount++;
    });
    const batches = Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name, "zh-Hant", { numeric: true }));
    batches.forEach(b => {
      b.records.sort((a, bRec) => (Number(a.seqNo) || 0) - (Number(bRec.seqNo) || 0));
    });
    return {
      total,
      assignedCount,
      unassignedCount: total - assignedCount,
      batches
    };
  }

  function applyQuickDispatchFilter(val) {
    const targetVal = String(val || "").trim();
    if (!targetVal) return;
    state.activeFilters = { "派工批次": new Set([targetVal]) };
    state.filterDisplayMode = "hide";
    applyFilters();
    closeDispatchBatchManagerModal();
    setPanelOpen(true);
    switchTab("list");
    const matched = (state.records || []).filter(r => !r.filteredOut);
    const map = getMap();
    if (map && window.L) {
      const coords = matched.filter(r => Number.isFinite(r.lat) && Number.isFinite(r.lng)).map(r => [r.lat, r.lng]);
      if (coords.length > 0) {
        const bounds = L.latLngBounds(coords);
        if (bounds.isValid()) {
          map.fitBounds(bounds, { padding: [50, 50], maxZoom: 17 });
        }
      }
    }
    showToast(`👁️ 已篩選顯示「${targetVal}」（${matched.length} 只）`);
  }

  function ensureDispatchManagerModalEl() {
    if (_dispatchManagerModalEl && document.body.contains(_dispatchManagerModalEl)) return _dispatchManagerModalEl;
    const wrap = document.createElement("div");
    wrap.id = "batchDispatchManagerModal";
    wrap.className = "bm-dispatch-modal-backdrop";
    wrap.hidden = true;
    wrap.innerHTML = `
      <div class="bm-dispatch-modal is-manager" role="dialog" aria-modal="true" aria-labelledby="bmMgrTitle">
        <header class="bm-dispatch-modal-head bm-mgr-head">
          <strong id="bmMgrTitle" class="bm-dispatch-modal-title">📋 派工批次管理（已派 <span id="bmMgrAssignedCnt">0</span> / 全 <span id="bmMgrTotalCnt">0</span> 只）</strong>
          <button type="button" id="bmMgrCloseBtn" class="bm-dispatch-modal-close" aria-label="關閉管理視窗" title="關閉">×</button>
        </header>
        <p class="bm-mgr-hint">※ 僅為母清單內業分批註記（不影響現場已跑／相片，亦不會刪除已傳出的分享連結）。</p>
        <div id="bmMgrListBody" class="bm-mgr-list"></div>
        <footer class="bm-mgr-footer">
          <button type="button" id="bmMgrViewUnassignedBtn" class="bm-mgr-btn is-unassigned">👁️ 只看未派工 (<span id="bmMgrUnassignedCnt">0</span>)</button>
          <button type="button" id="bmMgrClearAllBtn" class="bm-mgr-btn is-danger-all">🧹 全部回復未派工</button>
        </footer>
      </div>
    `;
    document.body.appendChild(wrap);

    wrap.addEventListener("click", (e) => {
      if (e.target === wrap) closeDispatchBatchManagerModal();
    });
    wrap.querySelector("#bmMgrCloseBtn")?.addEventListener("click", closeDispatchBatchManagerModal);

    wrap.querySelector("#bmMgrListBody")?.addEventListener("click", async (e) => {
      if (e.target.closest("input[type='checkbox']")) return;
      const toggleEl = e.target.closest("[data-mgr-toggle-batch]");
      if (toggleEl) {
        const name = toggleEl.dataset.mgrToggleBatch;
        _mgrExpandedBatch = (_mgrExpandedBatch === name) ? null : name;
        renderDispatchBatchManagerModal();
        return;
      }
      const copyBtn = e.target.closest("[data-mgr-copy-batch]");
      if (copyBtn) {
        const name = copyBtn.dataset.mgrCopyBatch;
        const batch = getDispatchBatchSummaries().batches.find(x => x.name === name);
        if (!batch || !batch.records.length) return;
        const sel = getMgrBatchSelectedSet(name, batch.records);
        const targetRecs = sel.size > 0 ? batch.records.filter(r => sel.has(r.uid)) : batch.records;
        const tsv = buildSelectedTsvText(targetRecs);
        let ok = false;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(tsv);
            ok = true;
          }
        } catch {}
        if (!ok) {
          try {
            const ta = document.createElement("textarea");
            ta.value = tsv;
            ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;";
            document.body.appendChild(ta);
            ta.select();
            ok = document.execCommand("copy");
            ta.remove();
          } catch {}
        }
        if (ok) {
          const orig = copyBtn.dataset.origLabel || copyBtn.textContent;
          copyBtn.dataset.origLabel = orig;
          copyBtn.textContent = `✓ 已複製 ${targetRecs.length} 筆`;
          copyBtn.classList.add("is-copied");
          setTimeout(() => {
            if (copyBtn.isConnected) {
              copyBtn.textContent = copyBtn.dataset.origLabel || orig;
              copyBtn.classList.remove("is-copied");
            }
          }, 2200);
          showToast(`📋 已複製「${name}」${targetRecs.length} 筆（原欄位 TSV），請至 Excel 按 Ctrl+V 貼上！`);
        } else {
          showToast("複製失敗，請改用「匯出 Excel」下載檔案", "error");
        }
        return;
      }
      const exportBtn = e.target.closest("[data-mgr-export-batch]");
      if (exportBtn) {
        const name = exportBtn.dataset.mgrExportBatch;
        const batch = getDispatchBatchSummaries().batches.find(x => x.name === name);
        if (!batch || !batch.records.length) return;
        const sel = getMgrBatchSelectedSet(name, batch.records);
        const targetRecs = sel.size > 0 ? batch.records.filter(r => sel.has(r.uid)) : batch.records;
        const safeName = String(name).replace(/[\\/:*?"<>|]/g, "_").trim() || "批次";
        exportToExcel(targetRecs, { filenamePrefix: `派工_${safeName}` });
        return;
      }
      const shareBtn = e.target.closest("[data-mgr-share-batch]");
      if (shareBtn) {
        const name = shareBtn.dataset.mgrShareBatch;
        const batch = getDispatchBatchSummaries().batches.find(x => x.name === name);
        if (!batch || !batch.records.length) return;
        const sel = getMgrBatchSelectedSet(name, batch.records);
        const targetRecs = sel.size > 0 ? batch.records.filter(r => sel.has(r.uid)) : batch.records;
        const picked = new Set(targetRecs.map(r => r.uid));
        closeDispatchBatchManagerModal();
        if (_dispatchSelectActive) exitBatchDispatchSelectMode({ clearSelection: true });
        handleShareLinkClick({ preselectedUids: picked });
        return;
      }
      const undoOneBtn = e.target.closest("[data-mgr-unassign-uid]");
      if (undoOneBtn) {
        const uid = undoOneBtn.dataset.mgrUnassignUid;
        const name = undoOneBtn.dataset.mgrUnassignBatch;
        const rec = (state.records || []).find(r => r.uid === uid);
        if (!rec) return;
        unassignDispatchBatchFromRecords([rec]);
        _mgrSelectedUidsByBatch.get(name)?.delete(uid);
        showToast(`↩️ 已將 #${rec.seqNo} 回復為「未派工」（不影響已跑與相片）`);
        if (!hasAnyDispatchedRecords()) closeDispatchBatchManagerModal();
        else renderDispatchBatchManagerModal();
        return;
      }
      const undoSelBtn = e.target.closest("[data-mgr-unassign-selected]");
      if (undoSelBtn) {
        const name = undoSelBtn.dataset.mgrUnassignSelected;
        const batch = getDispatchBatchSummaries().batches.find(x => x.name === name);
        if (!batch) return;
        const sel = getMgrBatchSelectedSet(name, batch.records);
        const selectedRecs = batch.records.filter(r => sel.has(r.uid));
        if (!selectedRecs.length) return;
        const msg = `確定將所選 <strong>${selectedRecs.length}</strong> 只（${escapeHtml(name)}）回復為「未派工」？（不會影響現場已跑、相片或已傳出的分享連結）`;
        const doUndoSelected = () => {
          unassignDispatchBatchFromRecords(selectedRecs);
          sel.clear();
          showToast(`↩️ 已將 ${selectedRecs.length} 只回復為「未派工」`);
          if (!hasAnyDispatchedRecords()) closeDispatchBatchManagerModal();
          else renderDispatchBatchManagerModal();
        };
        if (window.GlobalModal && window.GlobalModal.confirm) {
          window.GlobalModal.confirm(msg, doUndoSelected);
        } else if (window.confirm(msg.replace(/<[^>]+>/g, ""))) {
          doUndoSelected();
        }
        return;
      }
      const viewBtn = e.target.closest("[data-mgr-view-batch]");
      if (viewBtn) {
        applyQuickDispatchFilter(viewBtn.dataset.mgrViewBatch);
        return;
      }
      const clearBtn = e.target.closest("[data-mgr-clear-batch]");
      if (clearBtn) {
        const name = clearBtn.dataset.mgrClearBatch;
        const cnt = Number(clearBtn.dataset.mgrClearCount) || 0;
        const msg = `確定將「${name}」（${cnt} 只）回復為「未派工」？（不會影響現場已跑、相片或已傳出的分享連結）`;
        const doClearOne = () => {
          clearDispatchBatchTags(name);
          _mgrSelectedUidsByBatch.delete(name);
          if (_mgrExpandedBatch === name) _mgrExpandedBatch = null;
          showToast(`↩️ 已將「${name}」回復為未派工`);
          if (!hasAnyDispatchedRecords()) closeDispatchBatchManagerModal();
          else renderDispatchBatchManagerModal();
        };
        if (window.GlobalModal && window.GlobalModal.confirm) {
          window.GlobalModal.confirm(msg, doClearOne);
        } else if (window.confirm(msg)) {
          doClearOne();
        }
      }
    });

    wrap.querySelector("#bmMgrListBody")?.addEventListener("change", (e) => {
      const selAllEl = e.target.closest("[data-mgr-select-all]");
      if (selAllEl) {
        const name = selAllEl.dataset.mgrSelectAll;
        const batch = getDispatchBatchSummaries().batches.find(x => x.name === name);
        if (!batch) return;
        const sel = getMgrBatchSelectedSet(name, batch.records);
        if (selAllEl.checked) batch.records.forEach(r => sel.add(r.uid));
        else sel.clear();
        renderDispatchBatchManagerModal();
        return;
      }
      const chkEl = e.target.closest("[data-mgr-check-uid]");
      if (chkEl) {
        const uid = chkEl.dataset.mgrCheckUid;
        const name = chkEl.dataset.mgrCheckBatch;
        const batch = getDispatchBatchSummaries().batches.find(x => x.name === name);
        if (!batch) return;
        const sel = getMgrBatchSelectedSet(name, batch.records);
        if (chkEl.checked) sel.add(uid);
        else sel.delete(uid);
        renderDispatchBatchManagerModal();
      }
    });

    wrap.querySelector("#bmMgrViewUnassignedBtn")?.addEventListener("click", () => {
      applyQuickDispatchFilter("未派工");
    });

    wrap.querySelector("#bmMgrClearAllBtn")?.addEventListener("click", () => {
      const msg = "確定清除本清單所有「派工批次」標記？（不會影響任何現場已跑狀態、相片或已傳出的分享連結）";
      const doClearAll = () => {
        clearDispatchBatchTags(null);
        closeDispatchBatchManagerModal();
        showToast("🧹 已清除全部派工批次標記");
      };
      if (window.GlobalModal && window.GlobalModal.confirm) {
        window.GlobalModal.confirm(msg, doClearAll);
      } else if (window.confirm(msg)) {
        doClearAll();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && _dispatchManagerModalEl && !_dispatchManagerModalEl.hidden) {
        closeDispatchBatchManagerModal();
      }
    });

    _dispatchManagerModalEl = wrap;
    return wrap;
  }

  function renderDispatchBatchManagerModal() {
    const modal = ensureDispatchManagerModalEl();
    const { total, assignedCount, unassignedCount, batches } = getDispatchBatchSummaries();
    const aEl = modal.querySelector("#bmMgrAssignedCnt");
    const tEl = modal.querySelector("#bmMgrTotalCnt");
    const uEl = modal.querySelector("#bmMgrUnassignedCnt");
    const uBtn = modal.querySelector("#bmMgrViewUnassignedBtn");
    const listBody = modal.querySelector("#bmMgrListBody");
    if (aEl) aEl.textContent = String(assignedCount);
    if (tEl) tEl.textContent = String(total);
    if (uEl) uEl.textContent = String(unassignedCount);
    if (uBtn) uBtn.hidden = unassignedCount === 0;
    if (!listBody) return;
    if (!batches.length) {
      _mgrExpandedBatch = null;
      _mgrSelectedUidsByBatch.clear();
      listBody.innerHTML = `<div class="bm-mgr-empty">目前沒有任何已標記派工的批號。</div>`;
      return;
    }
    if (_mgrExpandedBatch && !batches.some(b => b.name === _mgrExpandedBatch)) {
      _mgrExpandedBatch = null;
    }
    listBody.innerHTML = batches.map(b => {
      const isExpanded = _mgrExpandedBatch === b.name;
      const sel = getMgrBatchSelectedSet(b.name, b.records);
      const checkedCnt = sel.size;
      const allChecked = b.count > 0 && checkedCnt === b.count;
      let detailHtml = "";
      if (isExpanded) {
        const showType = b.records.some(r => Boolean(r.extra?.["型式"]));
        const showTerm = b.records.some(r => Boolean(r.inspectTerm || r.extra?.["檢定期限"]));
        const rowsHtml = b.records.map(r => {
          const statusHtml = r.inspected
            ? `<span class="bm-mgr-status-pill is-done">✓ 已跑</span>`
            : (r.notFound
              ? `<span class="bm-mgr-status-pill is-nf">❓ 找不到</span>`
              : `<span class="bm-mgr-status-pill is-pending">待跑</span>`);
          return `
            <tr>
              <td class="col-chk"><input type="checkbox" data-mgr-check-uid="${escapeHtml(r.uid)}" data-mgr-check-batch="${escapeHtml(b.name)}" ${sel.has(r.uid) ? "checked" : ""} aria-label="選取 #${r.seqNo ?? ""}" /></td>
              <td class="col-seq">#${r.seqNo ?? ""}</td>
              <td class="col-cust">${escapeHtml(formatCustNo(r.custNo) || r.custNo || "")}</td>
              ${showType ? `<td class="col-mini">${escapeHtml(r.extra?.["型式"] || "")}</td>` : ""}
              ${showTerm ? `<td class="col-mini">${escapeHtml(r.inspectTerm || r.extra?.["檢定期限"] || "")}</td>` : ""}
              <td class="col-addr">${escapeHtml(r.addr || "")}</td>
              <td class="col-pole">${escapeHtml(r.pole || "")}</td>
              <td class="col-code">${escapeHtml(r.code || "")}</td>
              <td class="col-status">${statusHtml}</td>
              <td class="col-undo"><button type="button" class="bm-mgr-row-undo" data-mgr-unassign-uid="${escapeHtml(r.uid)}" data-mgr-unassign-batch="${escapeHtml(b.name)}" title="將 #${r.seqNo ?? ""} 單獨回復為未派工" aria-label="回復 #${r.seqNo ?? ""} 為未派工">↩️</button></td>
            </tr>
          `;
        }).join("");
        detailHtml = `
          <div class="bm-mgr-detail">
            <div class="bm-mgr-detail-toolbar">
              <label class="bm-mgr-select-all"><input type="checkbox" data-mgr-select-all="${escapeHtml(b.name)}" ${allChecked ? "checked" : ""} /> 全選 (${checkedCnt}/${b.count})</label>
              <div class="bm-mgr-detail-btns">
                <button type="button" class="bm-mgr-btn is-copy" data-mgr-copy-batch="${escapeHtml(b.name)}">${checkedCnt > 0 ? `📋 複製所選 (${checkedCnt})` : "📋 複製貼 Excel"}</button>
                <button type="button" class="bm-mgr-btn is-xlsx" data-mgr-export-batch="${escapeHtml(b.name)}">${checkedCnt > 0 ? `📥 匯出所選 (${checkedCnt})` : "📥 匯出 Excel"}</button>
                <button type="button" class="bm-mgr-btn is-share" data-mgr-share-batch="${escapeHtml(b.name)}">${checkedCnt > 0 ? `🔗 分享所選 (${checkedCnt})` : "🔗 分享這批"}</button>
                <button type="button" class="bm-mgr-btn is-undo" data-mgr-unassign-selected="${escapeHtml(b.name)}" ${checkedCnt === 0 ? "disabled" : ""}>↩️ 回復所選 (${checkedCnt})</button>
              </div>
            </div>
            <div class="bm-mgr-table-wrap">
              <table class="bm-dispatch-table">
                <thead>
                  <tr>
                    <th class="col-chk"></th>
                    <th>序號</th>
                    <th>電號</th>
                    ${showType ? "<th>型式</th>" : ""}
                    ${showTerm ? "<th>檢定期限</th>" : ""}
                    <th>用電地址</th>
                    <th>土木設備</th>
                    <th>圖號座標</th>
                    <th>狀態</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>
          </div>
        `;
      }
      return `
        <div class="bm-mgr-card ${isExpanded ? "is-expanded" : ""}">
          <div class="bm-mgr-row">
            <div class="bm-mgr-info is-clickable" data-mgr-toggle-batch="${escapeHtml(b.name)}" title="點擊${isExpanded ? "收合" : "展開"}電表明細清單">
              <div class="bm-mgr-name"><span class="bm-mgr-chevron">${isExpanded ? "▾" : "▸"}</span> 🏷️ ${escapeHtml(b.name)}</div>
              <div class="bm-mgr-stats">共 <strong>${b.count}</strong> 只（待跑 ${b.pendingCount} · 已跑 ${b.inspectedCount}）</div>
            </div>
            <div class="bm-mgr-actions">
              <button type="button" class="bm-mgr-btn is-detail ${isExpanded ? "is-active" : ""}" data-mgr-toggle-batch="${escapeHtml(b.name)}">${isExpanded ? "▴ 收合" : "📋 明細"}</button>
              <button type="button" class="bm-mgr-btn is-view" data-mgr-view-batch="${escapeHtml(b.name)}">👁️ 看這批</button>
              <button type="button" class="bm-mgr-btn is-undo" data-mgr-clear-batch="${escapeHtml(b.name)}" data-mgr-clear-count="${b.count}">↩️ 整批回復</button>
            </div>
          </div>
          ${detailHtml}
        </div>
      `;
    }).join("");
  }

  function openDispatchBatchManagerModal() {
    closeFilterDrawer();
    const { batches } = getDispatchBatchSummaries();
    if (batches.length === 1) {
      _mgrExpandedBatch = batches[0].name;
    } else if (_mgrExpandedBatch && !batches.some(b => b.name === _mgrExpandedBatch)) {
      _mgrExpandedBatch = null;
    }
    const modal = ensureDispatchManagerModalEl();
    renderDispatchBatchManagerModal();
    modal.hidden = false;
  }

  function ensureDispatchBarEl() {
    if (_dispatchBarEl && document.body.contains(_dispatchBarEl)) return _dispatchBarEl;
    const el = document.createElement("div");
    el.id = "v2BatchDispatchBar";
    el.className = "v2-batch-dispatch-bar";
    el.hidden = true;
    el.innerHTML = `
      <div class="v2-batch-dispatch-info">
        <span>🟩 地圖圈選｜已選 <strong id="bmDispatchCount">0</strong> 只</span>
        <span id="bmDispatchFilterPill" class="v2-batch-dispatch-filter-pill" hidden></span>
        <button type="button" id="bmDispatchHideAssignedBtn" class="v2-batch-dispatch-hide-btn" hidden title="隱藏已標記派工的電表，只看尚未派工的點位">🙈 藏已派</button>
        <button type="button" id="bmDispatchMgrBtn" class="v2-batch-dispatch-mgr-btn" hidden title="開啟派工批次管理：檢視明細、重複製貼 Excel、匯出或回復未派工">🏷️ 批號</button>
        <span class="v2-batch-dispatch-sub" id="bmDispatchHint">拖曳拉框累加，點圖標微調</span>
      </div>
      <div class="v2-batch-dispatch-btns">
        <button type="button" class="v2-batch-dispatch-btn is-mode-active" id="bmDispatchBoxBtn" title="拖曳繪製矩形累加選取">▭ 拉框</button>
        <button type="button" class="v2-batch-dispatch-btn" id="bmDispatchPanBtn" title="自由拖曳移動地圖">✋ 移動</button>
        <button type="button" class="v2-batch-dispatch-btn" id="bmDispatchClearBtn" disabled title="清空目前已選取的電表">🧹 清選</button>
        <button type="button" class="v2-batch-dispatch-btn is-primary" id="bmDispatchListBtn" disabled title="檢視已圈選明細、複製貼 Excel、匯出 .xlsx 或分享">📋 清單/匯出 (0)</button>
        <button type="button" class="v2-batch-dispatch-btn bm-dispatch-quick-share" id="bmDispatchShareBtn" disabled title="直接以目前選取的電表開啟分享視窗">🔗 分享</button>
        <button type="button" class="v2-batch-dispatch-btn" id="bmDispatchExitBtn" title="結束地圖圈選模式">✕ 結束</button>
      </div>
    `;
    document.body.appendChild(el);

    el.querySelector("#bmDispatchBoxBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      setDispatchDrawMode("box");
    });
    el.querySelector("#bmDispatchPanBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      setDispatchDrawMode("pan");
    });
    el.querySelector("#bmDispatchClearBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      _dispatchSelectedUids.clear();
      syncDispatchBarUI();
      updateBatchViewportCulling();
      showToast("已清空框選電表");
    });
    el.querySelector("#bmDispatchListBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      openDispatchSelectedListModal();
    });
    el.querySelector("#bmDispatchShareBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (_dispatchSelectedUids.size === 0) return;
      const picked = new Set(_dispatchSelectedUids);
      exitBatchDispatchSelectMode({ clearSelection: true });
      handleShareLinkClick({ preselectedUids: picked });
    });
    el.querySelector("#bmDispatchHideAssignedBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      _dispatchHideAssigned = !_dispatchHideAssigned;
      if (_dispatchHideAssigned) {
        const assignedUids = new Set((state.records || []).filter(r => Boolean(r.dispatchBatch)).map(r => r.uid));
        for (const uid of Array.from(_dispatchSelectedUids)) {
          if (assignedUids.has(uid)) _dispatchSelectedUids.delete(uid);
        }
      }
      syncDispatchBarUI();
      updateBatchViewportCulling();
      showToast(_dispatchHideAssigned ? "🙈 已隱藏已派工電表，目前僅顯示尚未派工點位" : "👁️ 已顯示全部電表（含已派工）");
    });
    el.querySelector("#bmDispatchMgrBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      openDispatchBatchManagerModal();
    });
    el.querySelector("#bmDispatchExitBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      exitBatchDispatchSelectMode({ clearSelection: true });
    });

    _dispatchBarEl = el;
    return el;
  }

  function syncDispatchBarUI() {
    const bar = ensureDispatchBarEl();
    bar.hidden = !_dispatchSelectActive;
    const count = _dispatchSelectedUids.size;
    const countEl = bar.querySelector("#bmDispatchCount");
    const clearBtn = bar.querySelector("#bmDispatchClearBtn");
    const listBtn = bar.querySelector("#bmDispatchListBtn");
    const shareBtn = bar.querySelector("#bmDispatchShareBtn");
    const boxBtn = bar.querySelector("#bmDispatchBoxBtn");
    const panBtn = bar.querySelector("#bmDispatchPanBtn");
    const hintEl = bar.querySelector("#bmDispatchHint");
    const filterPillEl = bar.querySelector("#bmDispatchFilterPill");
    const hideAssignedBtn = bar.querySelector("#bmDispatchHideAssignedBtn");
    const mgrBtn = bar.querySelector("#bmDispatchMgrBtn");
    if (countEl) countEl.textContent = String(count);
    const hasAssigned = hasAnyDispatchedRecords();
    if (hideAssignedBtn) {
      if (!hasAssigned) {
        _dispatchHideAssigned = false;
        hideAssignedBtn.hidden = true;
      } else {
        hideAssignedBtn.hidden = false;
        hideAssignedBtn.classList.toggle("is-active", _dispatchHideAssigned);
        hideAssignedBtn.textContent = _dispatchHideAssigned ? "👁️ 僅未派" : "🙈 藏已派";
      }
    }
    if (mgrBtn) {
      if (!hasAssigned) {
        mgrBtn.hidden = true;
      } else {
        const { batches, assignedCount } = getDispatchBatchSummaries();
        mgrBtn.hidden = false;
        mgrBtn.textContent = `🏷️ 批號 (${batches.length})`;
        mgrBtn.title = `共 ${batches.length} 批 / ${assignedCount} 只：查看明細、重複製貼 Excel、匯出或回復未派工`;
      }
    }
    if (filterPillEl) {
      const pillInfo = getDispatchFilterPillInfo();
      if (pillInfo) {
        filterPillEl.hidden = false;
        filterPillEl.textContent = pillInfo.text;
        filterPillEl.title = pillInfo.title;
        filterPillEl.classList.toggle("is-highlight", Boolean(pillInfo.isHighlight));
      } else {
        filterPillEl.hidden = true;
      }
    }
    if (clearBtn) clearBtn.disabled = count === 0;
    if (listBtn) {
      listBtn.disabled = count === 0;
      listBtn.textContent = `📋 清單/匯出 (${count})`;
    }
    if (shareBtn) {
      shareBtn.disabled = count === 0;
    }
    if (boxBtn) boxBtn.classList.toggle("is-mode-active", _dispatchDrawMode === "box");
    if (panBtn) panBtn.classList.toggle("is-mode-active", _dispatchDrawMode === "pan");
    if (hintEl) {
      hintEl.textContent = _dispatchDrawMode === "box"
        ? "拖曳拉框累加，點圖標微調"
        : "拖曳移動地圖，點圖標仍可加減";
    }
  }

  function removeDispatchBoxRect() {
    if (_dispatchBoxRectLayer) {
      try {
        const map = getMap();
        if (map && map.hasLayer(_dispatchBoxRectLayer)) map.removeLayer(_dispatchBoxRectLayer);
      } catch {}
      _dispatchBoxRectLayer = null;
    }
    _dispatchDragOrigin = null;
  }

  function setDispatchDrawMode(mode) {
    _dispatchDrawMode = mode === "pan" ? "pan" : "box";
    removeDispatchBoxRect();
    const map = getMap();
    const container = map?.getContainer?.();
    if (_dispatchSelectActive && _dispatchDrawMode === "box") {
      try { map?.dragging?.disable?.(); } catch {}
      container?.classList.add("is-batch-dispatch-box");
    } else {
      try { map?.dragging?.enable?.(); } catch {}
      container?.classList.remove("is-batch-dispatch-box");
    }
    syncDispatchBarUI();
  }

  function bindDispatchMapListeners() {
    if (_dispatchListenersBound) return;
    const map = getMap();
    const container = map?.getContainer?.();
    if (!map || !container) return;
    _dispatchListenersBound = true;

    container.addEventListener("pointerdown", (e) => {
      if (!_dispatchSelectActive || _dispatchDrawMode !== "box") return;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (e.target.closest("#v2BatchDispatchBar, .leaflet-control, .map-locate-button, .marker-overlay-popover, .top-toolbar, .v2-cadastre-panel, .v2-batch-panel")) return;
      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const latLng = map.containerPointToLatLng([x, y]);
      _dispatchDragOrigin = { x, y, latLng, moved: false, pointerId: e.pointerId };
    });

    window.addEventListener("pointermove", (e) => {
      if (!_dispatchSelectActive || _dispatchDrawMode !== "box" || !_dispatchDragOrigin) return;
      if (e.pointerId !== _dispatchDragOrigin.pointerId) return;
      const m = getMap();
      const c = m?.getContainer?.();
      if (!m || !c || !window.L) return;
      const rect = c.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const dist = Math.hypot(x - _dispatchDragOrigin.x, y - _dispatchDragOrigin.y);
      if (!_dispatchDragOrigin.moved && dist < 6) return;
      _dispatchDragOrigin.moved = true;
      const curLatLng = m.containerPointToLatLng([x, y]);
      const bounds = L.latLngBounds(_dispatchDragOrigin.latLng, curLatLng);
      if (!_dispatchBoxRectLayer) {
        _dispatchBoxRectLayer = L.rectangle(bounds, {
          color: "#c026d3",
          weight: 2,
          dashArray: "6,4",
          fillColor: "#d946ef",
          fillOpacity: 0.16,
          interactive: false
        }).addTo(m);
      } else {
        _dispatchBoxRectLayer.setBounds(bounds);
      }
      e.preventDefault();
    }, { passive: false });

    const finishDrag = (e) => {
      if (!_dispatchDragOrigin) return;
      if (e.pointerId !== undefined && e.pointerId !== _dispatchDragOrigin.pointerId) return;
      const origin = _dispatchDragOrigin;
      const rectLayer = _dispatchBoxRectLayer;
      _dispatchDragOrigin = null;
      _dispatchBoxRectLayer = null;
      if (!origin.moved || !rectLayer) return;

      _suppressNextMarkerClickUntil = Date.now() + 140;
      const bounds = rectLayer.getBounds();
      try { getMap()?.removeLayer(rectLayer); } catch {}
      let added = 0;
      (state.records || []).forEach(r => {
        if (!isRecordSelectableOnMap(r)) return;
        if (bounds.contains([r.lat, r.lng]) && !_dispatchSelectedUids.has(r.uid)) {
          _dispatchSelectedUids.add(r.uid);
          added++;
        }
      });
      syncDispatchBarUI();
      updateBatchViewportCulling();
      if (added > 0) {
        showToast(`✅ 已框入 ${added} 只（累計已選 ${_dispatchSelectedUids.size} 只）`);
      } else {
        showToast("此範圍內沒有新增的可選電表", "dup");
      }
    };

    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", () => removeDispatchBoxRect());

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (_dispatchListModalEl && !_dispatchListModalEl.hidden) {
        closeDispatchSelectedListModal();
        return;
      }
      if (_dispatchSelectActive) {
        exitBatchDispatchSelectMode({ clearSelection: true });
      }
    });
  }

  function enterBatchDispatchSelectMode(seedUids = null) {
    if (state.isReadOnlyShare || !state.records || !state.records.length) return;
    if (typeof window.matchMedia === "function" && window.matchMedia("(max-width: 768px), (max-height: 520px) and (orientation: landscape)").matches) {
      return;
    }
    bindDispatchMapListeners();
    _dispatchSelectActive = true;
    _dispatchSelectedUids.clear();
    if (seedUids instanceof Set) {
      const validUids = new Set(state.records.filter(isRecordSelectableOnMap).map(r => r.uid));
      seedUids.forEach(uid => { if (validUids.has(uid)) _dispatchSelectedUids.add(uid); });
    }
    getMap()?.closePopup?.();
    if (typeof window.__closeAllPanelsExcept === "function") {
      window.__closeAllPanelsExcept(null);
    } else {
      setPanelOpen(false);
    }
    setDispatchDrawMode("box");
    updateBatchViewportCulling();
    showToast("🟩 已進入框選派工：拖曳拉框累加電表，或點圖標加減微調");
  }

  function exitBatchDispatchSelectMode({ clearSelection = true } = {}) {
    closeDispatchSelectedListModal();
    if (!_dispatchSelectActive && !_dispatchBoxRectLayer && (!_dispatchBarEl || _dispatchBarEl.hidden)) {
      if (clearSelection) _dispatchSelectedUids.clear();
      return;
    }
    _dispatchSelectActive = false;
    removeDispatchBoxRect();
    const map = getMap();
    try { map?.dragging?.enable?.(); } catch {}
    map?.getContainer?.()?.classList.remove("is-batch-dispatch-box");
    if (clearSelection) _dispatchSelectedUids.clear();
    if (_dispatchBarEl) _dispatchBarEl.hidden = true;
    updateBatchViewportCulling();
  }

  function updateBatchViewportCulling() {
    updateBatchLabelFabVisibility();
    const map = getMap();
    if (!map || !state.layerGroup) return;

    if (!state.records || !state.records.length) {
      state.layerGroup.clearLayers();
      return;
    }

    // 若使用者全局關閉地址標籤
    if (!state.showLabels) {
      if (map.hasLayer(state.layerGroup)) {
        map.removeLayer(state.layerGroup);
      }
      return;
    }

    if (!map.hasLayer(state.layerGroup)) {
      map.addLayer(state.layerGroup);
    }

    // 視野邊界加 25% 緩衝區（平移拖曳時邊緣無感加載，不產生突然跳出的突兀感）
    const viewBounds = map.getBounds();
    const bounds = viewBounds.pad(0.25);

    // 收集所有唯一 Marker
    const uniqueMarkers = new Set();
    state.records.forEach(r => {
      if (r.marker) uniqueMarkers.add(r.marker);
    });

    // 第 1 輪：純計算（不碰 DOM）— 判定哪些點位應顯示，並統計實際視窗內密度
    const showList = [];
    const hideList = [];
    let strictInViewCount = 0;
    uniqueMarkers.forEach(marker => {
      // 1 & 2. 條件篩選與已跑隱藏檢查（正在開啟彈窗或編輯續拍時暫不移除）
      if (shouldHideMarkerGroup(marker)) {
        hideList.push(marker);
        return;
      }
      // 3. 視野裁切判定 (Viewport Culling)
      const latLng = marker.getLatLng();
      if (bounds.contains(latLng)) {
        showList.push(marker);
        if (viewBounds.contains(latLng)) strictInViewCount++;
      } else {
        hideList.push(marker);
      }
    });

    // 密集判定：視窗內超過門檻且未放大到街道等級 → 只留數字圖標，暫時收起地址標籤
    const wasDenseHidden = _batchDenseLabelsHidden;
    _batchDenseLabelsHidden = strictInViewCount > BATCH_LABEL_DENSE_LIMIT && map.getZoom() < BATCH_LABEL_ALWAYS_ZOOM;
    if (_batchDenseLabelsHidden && !wasDenseHidden && !_batchDenseHintShown && state.labelMode === "auto") {
      _batchDenseHintShown = true;
      showToast(`視窗內點位較密集（${strictInViewCount} 點），已暫時收起地址標籤以保持流暢；放大後會自動顯示`);
    }

    // 第 2 輪：集中寫入 DOM
    const highlightModeOn = state.filterDisplayMode === "highlight" && hasActiveConditionFilter();
    hideList.forEach(marker => {
      if (state.layerGroup.hasLayer(marker)) {
        state.layerGroup.removeLayer(marker);
      }
    });
    showList.forEach(marker => {
      const group = marker._batchClusterGroup;
      const isClusterAllDone = group ? group.every(item => item.r.inspected) : false;
      let justAdded = false;
      if (!state.layerGroup.hasLayer(marker)) {
        state.layerGroup.addLayer(marker);
        justAdded = true;
      }
      applyBatchMarkerClusterBadge(marker, justAdded);
      syncBatchMarkerTooltip(marker);
      // 更新巡檢已跑外觀樣式 (Pin 與 Tooltip 同步呈現半透明已跑樣式；僅狀態變化或新掛載時寫入)
      applyBatchMarkerDoneClass(marker, isClusterAllDone, justAdded);
      const filterVisual = !highlightModeOn
        ? "none"
        : ((group && group.some(item => !item.r.filteredOut)) ? "highlight" : "dim");
      applyBatchMarkerFilterVisual(marker, filterVisual, justAdded);
      const isDispatchSel = _dispatchSelectActive && Boolean(group && group.some(item => _dispatchSelectedUids.has(item.r.uid)));
      applyBatchMarkerDispatchVisual(marker, isDispatchSel, justAdded);
    });

    const inViewCount = showList.length;
    const culledCount = hideList.length;

    // 提示與統計 (可於 Console 與按鈕 Hover Title 即時查看效果)
    const statsKey = `${inViewCount}_${culledCount}_${_batchDenseLabelsHidden ? 1 : 0}`;
    if (statsKey !== _lastCullingStats) {
      _lastCullingStats = statsKey;
      if (controls.toggleLabelsBtn) {
        controls.toggleLabelsBtn.title = `${getBatchLabelModeTitle()}｜視窗內 ${inViewCount} 點 / 視窗外裁切 ${culledCount} 點`
          + (_batchDenseLabelsHidden && state.labelMode === "auto" ? `；點位密集，地址標籤暫時收起（放大後自動顯示）` : "");
      }
    }
  }

  // 監聽地圖平移、縮放事件以觸發視野裁切
  function setupMapViewportEvents(map) {
    if (!map || map._batchViewportCullingAttached) return;
    map._batchViewportCullingAttached = true;

    // 拖曳過程中不重算（避免上千點反覆排版造成卡頓），僅在停下時以 rAF 合併為一次計算
    // （25% 平移緩衝區仍確保拖曳時邊緣點位已預先掛載）
    let cullingRaf = 0;
    const onMoveEnd = () => {
      if (cullingRaf) return;
      cullingRaf = requestAnimationFrame(() => {
        cullingRaf = 0;
        updateBatchViewportCulling();
      });
    };

    map.on("moveend", onMoveEnd);
    map.on("zoomend", onMoveEnd);
    map.on("popupopen", (e) => {
      const marker = e.popup?._source;
      if (marker?._batchClusterGroup) {
        syncBatchMarkerTooltip(marker);
        const isClusterAllDone = marker._batchClusterGroup.every(item => item.r.inspected);
        applyBatchMarkerDoneClass(marker, isClusterAllDone, false);
      }
      const popupNode = e.popup?.getElement?.();
      if (!popupNode) return;
      const photoSlots = popupNode.querySelectorAll(".batch-card-photo-actions");
      photoSlots.forEach(slot => {
        const uid = slot.dataset.photoUid;
        if (uid) {
          const rec = state.records.find(r => r.uid === uid);
          if (rec) updatePopupInspectedUI(rec);
          refreshBatchPhotoSlotsForUid(uid);
        }
      });
    });
    map.on("popupclose", (e) => {
      const marker = e.popup?._source;
      const group = marker?._batchClusterGroup;
      if (!group || !group.length) return;
      // 待 Leaflet 完成 popup 關閉狀態更新後，再自動收合已完成拍照或暫時檢視的點位與卡片
      setTimeout(() => {
        // 僅處理仍存在於 state.records 中的有效項目，嚴防已移除電表的圖標復活
        const liveGroup = (marker._batchClusterGroup || []).filter(item => state.records.includes(item.r));
        if (!liveGroup.length) {
          if (state.layerGroup?.hasLayer(marker)) {
            state.layerGroup.removeLayer(marker);
          }
          return;
        }
        liveGroup.forEach(item => {
          item.r._tempInspectPeek = false;
          if (item.r._keepVisibleWhileEditing) {
            item.r._keepVisibleWhileEditing = false;
            updateCardInspectedUI(item.r);
          }
        });
        syncBatchMarkerTooltip(marker);
        updateMarkerInspectedUI(liveGroup[0].r);
      }, 0);
    });
  }

  // 取得所有有效批次紀錄的完整經緯度邊界（獨立於地圖圖層狀態，確保全體視野始終精確）
  function getBatchRecordsBounds() {
    if (!state.records || !state.records.length || !window.L) return null;
    const validCoords = state.records
      .filter(r => Number.isFinite(r.lat) && Number.isFinite(r.lng))
      .map(r => [r.lat, r.lng]);
    if (!validCoords.length) return null;
    return L.latLngBounds(validCoords);
  }

  // --- 批次標籤三段模式：🏷️ 自動 → 🔢 只圖標 → 🙈 全隱藏（記住使用者選擇）---
  const BATCH_LABEL_MODE_META = {
    auto:   { icon: "🏷️", short: "自動",   btn: "🏷️ 標籤自動", title: "標籤：自動（點位少時顯示地址，密集時自動收起）", toast: "🏷️ 標籤：自動（點位密集時自動收起地址，放大後顯示）" },
    pins:   { icon: "🔢", short: "只圖標", btn: "🔢 只圖標",   title: "標籤：只顯示序號圖標（地址標籤一律隱藏）",   toast: "🔢 只顯示序號圖標（地址標籤已隱藏）" },
    hidden: { icon: "🙈", short: "全隱藏", btn: "🙈 全隱藏",   title: "標籤：批次圖標與地址標籤全部隱藏",           toast: "🙈 已隱藏批次圖標與地址標籤" }
  };
  let _lastVisibleBatchLabelMode = _initialBatchLabelMode === "hidden" ? "auto" : _initialBatchLabelMode;

  function getBatchLabelModeTitle() {
    const meta = BATCH_LABEL_MODE_META[state.labelMode] || BATCH_LABEL_MODE_META.auto;
    return `${meta.title}（點擊切換）`;
  }

  function updateBatchLabelFabVisibility() {
    if (window.__mapMarkersHub?.syncUi) {
      window.__mapMarkersHub.syncUi();
      return;
    }
    const shouldShow = Boolean(state.records && state.records.length);
    [document.getElementById("batchLabelModeFab"), controls.fitBoundsBtn || document.getElementById("batchFitBoundsBtn")].forEach(fab => {
      if (fab && fab.hidden === shouldShow) fab.hidden = !shouldShow;
    });
  }

  function updateBatchLabelModeUI() {
    const mode = state.labelMode;
    const meta = BATCH_LABEL_MODE_META[mode] || BATCH_LABEL_MODE_META.auto;
    if (controls.toggleLabelsBtn) {
      controls.toggleLabelsBtn.textContent = meta.btn;
      controls.toggleLabelsBtn.title = getBatchLabelModeTitle();
      controls.toggleLabelsBtn.dataset.labelMode = mode;
      controls.toggleLabelsBtn.classList.toggle("is-active", mode !== "hidden");
      controls.toggleLabelsBtn.classList.toggle("is-hidden-state", mode === "hidden");
    }
    if (!window.__mapMarkersHub?.syncUi) {
      const fab = document.getElementById("batchLabelModeFab");
      if (fab) {
        const iconEl = fab.querySelector(".batch-label-mode-fab-icon");
        const textEl = fab.querySelector(".batch-label-mode-fab-text");
        if (iconEl) iconEl.textContent = meta.icon;
        if (textEl) textEl.textContent = meta.short;
        fab.title = getBatchLabelModeTitle();
        fab.dataset.labelMode = mode;
        BATCH_LABEL_MODES.forEach(m => fab.classList.toggle(`is-mode-${m}`, m === mode));
      }
    }
    updateBatchLabelFabVisibility();
  }

  function setBatchLabelMode(mode, { silent = false } = {}) {
    if (!BATCH_LABEL_MODES.includes(mode)) mode = "auto";
    state.labelMode = mode;
    state.showLabels = mode !== "hidden";
    if (mode !== "hidden") _lastVisibleBatchLabelMode = mode;
    try { localStorage.setItem(BATCH_LABEL_MODE_KEY, mode); } catch (e) {}
    _lastCullingStats = "";
    updateBatchLabelModeUI();
    if (!silent) showToast(BATCH_LABEL_MODE_META[mode].toast);

    const map = getMap();
    if (!map || !state.layerGroup) return;
    if (!state.showLabels) {
      if (map.hasLayer(state.layerGroup)) {
        map.removeLayer(state.layerGroup);
      }
    } else {
      updateBatchViewportCulling();
    }
  }

  function cycleBatchLabelMode() {
    const idx = BATCH_LABEL_MODES.indexOf(state.labelMode);
    setBatchLabelMode(BATCH_LABEL_MODES[(idx + 1) % BATCH_LABEL_MODES.length]);
  }

  // --- 相容轉發：toggleBatchLabels(true) 還原為上次可見模式、(false) 全隱藏、無參數則循環切換 ---
  function toggleBatchLabels(force) {
    if (typeof force === "boolean") {
      setBatchLabelMode(force ? _lastVisibleBatchLabelMode : "hidden", { silent: true });
    } else {
      cycleBatchLabelMode();
    }
  }

  // --- 地圖標籤地址精簡：省略半/全形郵遞區號與「台南/臺南(市/縣)」，本批共同行政區一併省略（彈窗與清單仍顯示完整地址）---
  const BATCH_ADDR_PREFIX_RE = /^\s*(?:[\d０-９]{3,6}\s*)?(?:台南|臺南)[市縣]?\s*([^\s\d０-９市縣區鄉鎮]{1,3}[區鄉鎮])?\s*/;

  function getBatchDominantDistrict(records) {
    const counts = new Map();
    let total = 0;
    (records || []).forEach(r => {
      const m = String(r?.addr || "").match(BATCH_ADDR_PREFIX_RE);
      if (!m) return;
      total++;
      if (m[1]) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
    });
    let best = "";
    let bestCount = 0;
    counts.forEach((c, d) => { if (c > bestCount) { best = d; bestCount = c; } });
    return total && bestCount / total >= 0.5 ? best : "";
  }

  function shortenBatchLabelAddr(addr, dominantDistrict) {
    const raw = String(addr || "").trim();
    if (!raw) return "";
    const m = raw.match(BATCH_ADDR_PREFIX_RE);
    if (!m) return raw;
    const rest = raw.slice(m[0].length).trim();
    if (!rest) return raw;
    const district = m[1] || "";
    return district && district !== dominantDistrict ? `${district}${rest}` : rest;
  }

  function buildBatchMarkerLabelHtml(group, dominantDistrict) {
    if (!group || !group.length) return "";
    const isCluster = group.length > 1;
    const primaryRec = group[0].r;
    const hasDoorplate = group.some(item => item.r.locType === "doorplate");
    const hasNotFound = group.some(item => item.r.notFound);
    const nfClass = hasNotFound ? " is-not-found" : "";
    const nfFirstNote = (group.find(item => item.r.notFound && item.r.notFoundNote)?.r.notFoundNote || "").trim();
    const nfShort = nfFirstNote ? (nfFirstNote.length > 10 ? nfFirstNote.slice(0, 10) + "…" : nfFirstNote) : "找不到";
    const nfBadgeHtml = hasNotFound ? `<span class="batch-label-not-found-badge" title="${escapeHtml(nfFirstNote || "找不到")}">❓ ${escapeHtml(nfShort)}</span>` : "";
    const badgeClass = hasDoorplate ? "is-doorplate" : (primaryRec.locType === "fallback" ? "is-fallback" : "is-grid");
    if (!isCluster) {
      const hasPhotoBadge = Boolean(primaryRec._photoCount && primaryRec._photoCount > 0);
      const photoBadgeHtml = hasPhotoBadge ? `<span class="batch-label-photo-badge" title="已拍攝 ${primaryRec._photoCount} 張相片">📷${primaryRec._photoCount > 1 ? primaryRec._photoCount : ""}</span>` : "";
      const formattedCustNo = formatCustNo(primaryRec.custNo);
      return `
        <div class="batch-map-label ${badgeClass}${nfClass}">
          <span class="batch-label-index">#${primaryRec.seqNo}</span>${photoBadgeHtml}${nfBadgeHtml}
          <span class="batch-label-text">${escapeHtml(shortenBatchLabelAddr(primaryRec.addr, dominantDistrict) || primaryRec.code || formattedCustNo)}</span>
          ${primaryRec.pole ? `<span class="batch-label-pole">(${escapeHtml(primaryRec.pole)})</span>` : ""}
        </div>
      `;
    }
    const indicesStr = group.map(g => `#${g.r.seqNo}`).join(",");
    const firstAddr = group[0].r.addr || group[0].r.code;
    const allSameAddr = group.every(g => (g.r.addr || g.r.code) === firstAddr);
    const firstAddrShort = group[0].r.addr ? shortenBatchLabelAddr(group[0].r.addr, dominantDistrict) : firstAddr;
    const displayAddrText = allSameAddr ? `${firstAddrShort}` : `${firstAddrShort} 等 ${group.length} 戶`;
    const poleName = group.find(g => g.r.pole)?.r.pole || primaryRec.code || "";
    const tagText = hasDoorplate ? `🏠 同門牌 (${group.length}表)` : `⚡ 共用變壓器 (${group.length}表)`;
    return `
      <div class="batch-map-label ${badgeClass} is-cluster-label${nfClass}">
        <div class="batch-map-label-header">
          <span class="batch-label-index">${indicesStr}</span>
          ${group.some(g => g.r._photoCount > 0) ? '<span class="batch-label-photo-badge" title="群組內已有現場相片">📷</span>' : ''}${nfBadgeHtml}
          <span class="batch-label-multi-badge">${tagText}</span>
        </div>
        <div class="batch-label-text">${escapeHtml(displayAddrText)}</div>
        ${poleName ? `<span class="batch-label-pole">(${escapeHtml(poleName)})</span>` : ""}
      </div>
    `;
  }

  // ============================================================
  // 多條件勾選篩選模組 (支援手機抽屜式操作、多條件勾選、地圖標記與清單聯動)
  // ============================================================

  function collectFilterDimensionCandidates() {
    if (!state.records || !state.records.length) return new Map();
    const candidates = new Map(); // colKey -> Map(val -> count)
    const excludedKeys = new Set(["電號", "用電地址", "圖號座標", "電表表號", "電表號碼", "表號", "編號"]);

    state.records.forEach(r => {
      if (!r.extra) r.extra = {};
      if (r.locType && !r.extra["定位型態"]) {
        r.extra["定位型態"] = r.locType === "doorplate" ? "🏠 門牌定位" : (r.locType === "fallback" ? "⚡ 圖號保底" : "⚡ 圖號定位");
      }
      if (r.pole && !r.extra["土木設備"]) r.extra["土木設備"] = r.pole;
      if (r.inspectTerm && !r.extra["檢定期限"]) r.extra["檢定期限"] = r.inspectTerm;
      const extra = r.extra;
      for (const [k, rawVal] of Object.entries(extra)) {
        if (!k || excludedKeys.has(k)) continue;
        const v = String(rawVal === undefined || rawVal === null ? "" : rawVal).trim();
        if (!v) continue;
        if (!candidates.has(k)) candidates.set(k, new Map());
        const valMap = candidates.get(k);
        valMap.set(v, (valMap.get(v) || 0) + 1);
      }
    });
    if (hasAnyDispatchedRecords()) {
      const dMap = new Map();
      state.records.forEach(r => {
        const dv = String(r.dispatchBatch || "").trim() || "未派工";
        dMap.set(dv, (dMap.get(dv) || 0) + 1);
      });
      candidates.set("派工批次", dMap);
    }
    return candidates;
  }

  // 自動探測資料中的可篩選欄位與各值分佈
  function getFilterableDimensions() {
    if (!state.records || !state.records.length) return [];
    const candidates = collectFilterDimensionCandidates();
    const priorityKeys = ["派工批次", "型式", "契約", "相別", "定位型態", "檢定期限", "土木設備", "桿名", "營業區"];

    const list = [];
    for (const [key, valMap] of candidates.entries()) {
      // 只要相異值數量 >= 2 且 <= 40（派工批次於有標記時即使 1 種亦顯示）
      const minVals = key === "派工批次" ? 1 : 2;
      if (valMap.size >= minVals && valMap.size <= 40 && valMap.size <= state.records.length) {
        const sortedValues = Array.from(valMap.entries()).map(([val, count]) => ({ val, count }));
        // 數字或字串自然排序（派工批次固定將「未派工」置頂）
        sortedValues.sort((a, b) => {
          if (key === "派工批次") {
            if (a.val === "未派工") return -1;
            if (b.val === "未派工") return 1;
          }
          const numA = Number(a.val), numB = Number(b.val);
          if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
          return String(a.val).localeCompare(String(b.val), "zh-Hant");
        });
        list.push({ key, values: sortedValues });
      }
    }

    // 依照台電常見業務優先順序排序
    list.sort((a, b) => {
      const idxA = priorityKeys.indexOf(a.key);
      const idxB = priorityKeys.indexOf(b.key);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.key.localeCompare(b.key, "zh-Hant");
    });

    return list;
  }

  function getFilterCommonSingletons() {
    if (!state.records || !state.records.length) return [];
    const candidates = collectFilterDimensionCandidates();
    const singletons = [];
    for (const [key, valMap] of candidates.entries()) {
      if (valMap.size === 1) {
        const [[val, count]] = Array.from(valMap.entries());
        if (count === state.records.length) {
          singletons.push({ key, val, count });
        }
      }
    }
    return singletons;
  }

  // 判定某筆記錄是否符合給定之篩選條件（純粹判定條件篩選，絕不混雜巡檢已跑隱藏狀態）
  function isRecordVisible(r, filterState) {
    const filters = filterState || state.activeFilters;
    if (!filters) return true;
    for (const [key, selectedSet] of Object.entries(filters)) {
      if (!selectedSet || !(selectedSet instanceof Set)) continue;
      const val = key === "派工批次"
        ? (String(r.dispatchBatch || "").trim() || "未派工")
        : String(r.extra?.[key] || "").trim();
      if (!selectedSet.has(val)) {
        return false;
      }
    }
    return true;
  }

  // 套用當前篩選狀態至地圖標記與結果清單
  function applyFilters() {
    let filterMatchesCount = 0;

    state.records.forEach((r) => {
      const matches = isRecordVisible(r);
      r.filteredOut = !matches;
      if (matches) filterMatchesCount++;
    });

    // 2. 地圖 Marker 視野聯動
    if (state.layerGroup) {
      updateBatchViewportCulling();
    }

    updateFilterStatusUI(filterMatchesCount);
    updatePhotoFilterUI();
    applyBatchCardVisibility();
    if (_dispatchSelectActive) {
      syncDispatchBarUI();
    }
  }

  // 更新篩選按鈕、狀態提示條與統計徽章 UI
  function updateFilterStatusUI(visibleCount) {
    if (visibleCount === undefined) {
      visibleCount = state.records.filter(r => !r.filteredOut).length;
    }
    const total = state.records.length;
    const dims = getFilterableDimensions();

    // 計算是否有部分欄位被過濾
    let activeDimCount = 0;
    dims.forEach(dim => {
      const set = state.activeFilters[dim.key];
      if (set && set.size < dim.values.length) {
        activeDimCount++;
      }
    });

    const isFiltering = activeDimCount > 0;

    // 篩選按鈕徽章與樣式
    if (controls.filterBadge) {
      if (isFiltering) {
        controls.filterBadge.textContent = String(visibleCount);
        controls.filterBadge.style.display = "inline-block";
      } else {
        controls.filterBadge.style.display = "none";
      }
    }
    if (controls.filterBtn) {
      controls.filterBtn.classList.toggle("is-active", isFiltering);
      controls.filterBtn.classList.toggle("has-filter", isFiltering);
      controls.filterBtn.style.background = "";
      controls.filterBtn.style.color = "";
      controls.filterBtn.style.borderColor = "";
    }

    // 篩選狀態提示列
    if (controls.filterActiveBar) {
      controls.filterActiveBar.style.display = isFiltering ? "flex" : "none";
    }
    if (controls.filterModeQuickBtn) {
      const isHl = state.filterDisplayMode === "highlight";
      controls.filterModeQuickBtn.textContent = isHl ? "✨ 高亮全部" : "🙈 只看符合";
      controls.filterModeQuickBtn.classList.toggle("is-highlight", isHl);
    }
    if (controls.filterVisibleCount) controls.filterVisibleCount.textContent = visibleCount;
    if (controls.filterTotalCount) controls.filterTotalCount.textContent = total;

    // 總計徽章
    if (controls.totalCount) {
      controls.totalCount.textContent = isFiltering ? `${visibleCount} (全 ${total})` : total;
    }
  }

  // 開啟手機抽屜式多條件篩選器
  let drawerFilters = {};
  let drawerFilterMode = "hide";

  // 智慧偵測 YYYY/MM 或 YYY/MM 類欄位（如「檢定期限」）並彙整年度快選；沒有則回傳 []（零副作用）
  function extractYearGroups(dim) {
    if (!dim || !Array.isArray(dim.values)) return [];
    const byYear = new Map();
    let matchedCount = 0;
    dim.values.forEach(v => {
      const m = String(v.val || "").trim().match(/^(\d{2,3})[\/\-](\d{1,2})$/);
      if (!m) return;
      matchedCount += 1;
      const year = m[1];
      if (!byYear.has(year)) byYear.set(year, { year, vals: [], count: 0 });
      const g = byYear.get(year);
      g.vals.push(v.val);
      g.count += Number(v.count || 0);
    });
    if (matchedCount < 3 || byYear.size < 2) return [];
    return Array.from(byYear.values()).sort((a, b) => Number(a.year) - Number(b.year));
  }

  function syncYearPillsInGroup(groupEl, yearGroups, selectedSet) {
    if (!groupEl || !yearGroups.length) return;
    yearGroups.forEach(g => {
      const pill = groupEl.querySelector(`.v2-filter-year-pill[data-year="${g.year}"]`);
      if (!pill) return;
      const hit = g.vals.filter(val => selectedSet.has(val)).length;
      pill.classList.toggle("is-active", hit === g.vals.length && hit > 0);
      pill.classList.toggle("is-partial", hit > 0 && hit < g.vals.length);
    });
  }

  function openFilterDrawer() {
    if (!controls.filterDrawer || !controls.filterBody) return;
    const dims = getFilterableDimensions();
    const singletons = getFilterCommonSingletons();
    if (!dims.length && !singletons.length) {
      showToast("💡 請貼上包含「型式」、「契約」等完整表頭資料以啟用分類篩選", "dup");
      return;
    }

    // 複製或初始化篩選暫存
    drawerFilters = {};
    drawerFilterMode = state.filterDisplayMode || "hide";
    dims.forEach(dim => {
      if (state.activeFilters[dim.key] && state.activeFilters[dim.key] instanceof Set) {
        drawerFilters[dim.key] = new Set(state.activeFilters[dim.key]);
      } else {
        drawerFilters[dim.key] = new Set(dim.values.map(v => v.val));
      }
    });

    renderFilterDrawerBody(dims, singletons);
    updateDrawerMatchCount();

    controls.filterDrawer.classList.remove("is-hidden");
    controls.filterDrawer.style.display = "flex";
    controls.filterDrawer.setAttribute("aria-hidden", "false");
  }

  function closeFilterDrawer() {
    if (!controls.filterDrawer) return;
    controls.filterDrawer.classList.add("is-hidden");
    controls.filterDrawer.style.display = "none";
    controls.filterDrawer.setAttribute("aria-hidden", "true");
  }

  // 動態渲染抽屜內容
  function renderFilterDrawerBody(dims, singletons = []) {
    if (!controls.filterBody) return;

    const modeHint = drawerFilterMode === "highlight"
      ? "地圖保留全部圖標（符合條件放大發光置頂，鄰近點半透明淡化仍可點擊）；左側清單只顯示符合項目。"
      : "地圖與清單皆只顯示符合條件的項目，隱藏不符合點位。";

    const modeHtml = dims.length > 0 ? `
      <div class="v2-filter-mode-box">
        <div class="v2-filter-mode-title">🎯 地圖顯示方式</div>
        <div class="v2-filter-mode-tabs">
          <button type="button" class="v2-filter-mode-btn ${drawerFilterMode === "hide" ? "is-active" : ""}" data-filter-mode="hide">🙈 只看符合</button>
          <button type="button" class="v2-filter-mode-btn ${drawerFilterMode === "highlight" ? "is-active" : ""}" data-filter-mode="highlight">✨ 高亮顯示全部</button>
        </div>
        <p class="v2-filter-mode-hint" id="batchFilterModeHint">${escapeHtml(modeHint)}</p>
      </div>
    ` : "";

    const commonHtml = singletons.length > 0 ? `
      <div class="v2-filter-common-box">
        <div class="v2-filter-common-title">📌 本批共通欄位（全部一致，無需篩選）</div>
        <div class="v2-filter-common-pills">
          ${singletons.map(s => `<span class="v2-filter-common-pill"><strong>${escapeHtml(s.key)}</strong>：${escapeHtml(s.val)}</span>`).join("")}
        </div>
      </div>
    ` : "";

    const yearGroupsByKey = new Map();
    const dimsHtml = dims.map(dim => {
      const selectedSet = drawerFilters[dim.key] || new Set();
      const yearGroups = extractYearGroups(dim);
      if (yearGroups.length >= 2) yearGroupsByKey.set(dim.key, yearGroups);

      const yearBarHtml = yearGroups.length >= 2 ? `
        <div class="v2-filter-year-bar">
          <span class="v2-filter-year-label">📅 年度快選：</span>
          ${yearGroups.map(g => {
            const hit = g.vals.filter(val => selectedSet.has(val)).length;
            const cls = hit === g.vals.length && hit > 0 ? "is-active" : (hit > 0 ? "is-partial" : "");
            return `<button type="button" class="v2-filter-year-pill ${cls}" data-dim-key="${escapeHtml(dim.key)}" data-year="${escapeHtml(g.year)}">${escapeHtml(g.year)}年 (${g.count})</button>`;
          }).join("")}
        </div>
      ` : "";

      const chipsHtml = dim.values.map(v => {
        const isChecked = selectedSet.has(v.val);
        return `
          <div class="v2-filter-chip ${isChecked ? 'is-active' : ''}" data-dim-key="${escapeHtml(dim.key)}" data-val="${escapeHtml(v.val)}">
            <span>${escapeHtml(v.val)}</span>
            <span class="v2-filter-chip-count">${v.count}</span>
          </div>
        `;
      }).join("");

      return `
        <div class="v2-filter-group" data-dim-group="${escapeHtml(dim.key)}">
          <div class="v2-filter-group-header">
            <span class="v2-filter-group-title">
              <span>🏷️</span> ${escapeHtml(dim.key)}
            </span>
            <div class="v2-filter-group-actions">
              ${dim.key === "派工批次" ? `<button type="button" class="v2-filter-action-link is-manage" data-dim-action="manage-dispatch" data-dim-key="派工批次">📋 管理批號</button>` : ""}
              <button type="button" class="v2-filter-action-link" data-dim-action="all" data-dim-key="${escapeHtml(dim.key)}">全選</button>
              <button type="button" class="v2-filter-action-link" data-dim-action="none" data-dim-key="${escapeHtml(dim.key)}">全消</button>
            </div>
          </div>
          ${yearBarHtml}
          <div class="v2-filter-chips">
            ${chipsHtml}
          </div>
        </div>
      `;
    }).join("");

    const emptyDimsHint = !dims.length
      ? `<div class="v2-filter-common-empty">目前各欄位均為單一共通值；若清單包含 2 種以上不同值（例如多個日序或抄表員）即會自動顯示於此處供勾選篩選。</div>`
      : "";

    controls.filterBody.innerHTML = modeHtml + commonHtml + dimsHtml + emptyDimsHint;

    // 綁定顯示模式切換
    controls.filterBody.querySelectorAll(".v2-filter-mode-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        drawerFilterMode = btn.dataset.filterMode === "highlight" ? "highlight" : "hide";
        controls.filterBody.querySelectorAll(".v2-filter-mode-btn").forEach(b => {
          b.classList.toggle("is-active", b.dataset.filterMode === drawerFilterMode);
        });
        const hintEl = controls.filterBody.querySelector("#batchFilterModeHint");
        if (hintEl) {
          hintEl.textContent = drawerFilterMode === "highlight"
            ? "地圖保留全部圖標（符合條件放大發光置頂，鄰近點半透明淡化仍可點擊）；左側清單只顯示符合項目。"
            : "地圖與清單皆只顯示符合條件的項目，隱藏不符合點位。";
        }
      });
    });

    // 綁定年度快選切換
    controls.filterBody.querySelectorAll(".v2-filter-year-pill").forEach(pill => {
      pill.addEventListener("click", () => {
        const key = pill.dataset.dimKey;
        const year = pill.dataset.year;
        const yearGroups = yearGroupsByKey.get(key) || [];
        const group = yearGroups.find(g => g.year === year);
        const set = drawerFilters[key];
        if (!group || !set) return;
        const allSelected = group.vals.every(val => set.has(val));
        group.vals.forEach(val => {
          if (allSelected) set.delete(val);
          else set.add(val);
        });
        const groupEl = controls.filterBody.querySelector(`.v2-filter-group[data-dim-group="${key}"]`);
        groupEl?.querySelectorAll(".v2-filter-chip").forEach(chip => {
          chip.classList.toggle("is-active", set.has(chip.dataset.val));
        });
        syncYearPillsInGroup(groupEl, yearGroups, set);
        updateDrawerMatchCount();
      });
    });

    // 綁定 Chip 點擊切換
    controls.filterBody.querySelectorAll(".v2-filter-chip").forEach(chip => {
      chip.addEventListener("click", () => {
        const key = chip.dataset.dimKey;
        const val = chip.dataset.val;
        const set = drawerFilters[key];
        if (!set) return;

        if (set.has(val)) {
          set.delete(val);
          chip.classList.remove("is-active");
        } else {
          set.add(val);
          chip.classList.add("is-active");
        }
        const groupEl = controls.filterBody.querySelector(`.v2-filter-group[data-dim-group="${key}"]`);
        syncYearPillsInGroup(groupEl, yearGroupsByKey.get(key) || [], set);
        updateDrawerMatchCount();
      });
    });

    // 綁定全選/全消按鈕
    controls.filterBody.querySelectorAll(".v2-filter-action-link").forEach(btn => {
      btn.addEventListener("click", () => {
        const action = btn.dataset.dimAction;
        const key = btn.dataset.dimKey;
        if (action === "manage-dispatch") {
          openDispatchBatchManagerModal();
          return;
        }
        if (action === "clear-dispatch") {
          const msg = "確定清除本清單所有「派工批次」標記？（不會影響任何現場已跑狀態與相片）";
          const doClear = () => {
            clearDispatchBatchTags(null);
            showToast("🧹 已清除全部派工批次標記");
          };
          if (window.GlobalModal && window.GlobalModal.confirm) {
            closeFilterDrawer();
            window.GlobalModal.confirm(msg, doClear);
          } else if (window.confirm(msg)) {
            closeFilterDrawer();
            doClear();
          }
          return;
        }
        const dim = dims.find(d => d.key === key);
        if (!dim) return;

        const groupEl = controls.filterBody.querySelector(`.v2-filter-group[data-dim-group="${key}"]`);
        const set = drawerFilters[key];

        if (action === "all") {
          dim.values.forEach(v => set.add(v.val));
          groupEl?.querySelectorAll(".v2-filter-chip").forEach(c => c.classList.add("is-active"));
        } else {
          set.clear();
          groupEl?.querySelectorAll(".v2-filter-chip").forEach(c => c.classList.remove("is-active"));
        }
        syncYearPillsInGroup(groupEl, yearGroupsByKey.get(key) || [], set);
        updateDrawerMatchCount();
      });
    });
  }

  function updateDrawerMatchCount() {
    const matches = state.records.filter(r => isRecordVisible(r, drawerFilters)).length;
    if (controls.filterMatchCount) {
      controls.filterMatchCount.textContent = matches;
    }
  }

  function applyDrawerFilters() {
    state.activeFilters = {};
    state.filterDisplayMode = drawerFilterMode === "highlight" ? "highlight" : "hide";
    const dims = getFilterableDimensions();

    dims.forEach(dim => {
      const set = drawerFilters[dim.key];
      if (set) {
        state.activeFilters[dim.key] = new Set(set);
      }
    });

    closeFilterDrawer();
    applyFilters();
    const matchedCount = state.records.filter(r => !r.filteredOut).length;
    if (state.filterDisplayMode === "highlight" && matchedCount < state.records.length) {
      showToast(`✨ 已套用高亮篩選！符合 ${matchedCount} 筆標金高亮，其餘鄰近點保留顯示`);
    } else {
      showToast(`🌪️ 已套用條件篩選！符合 ${matchedCount} 筆`);
    }
  }

  function resetAllFilters() {
    state.activeFilters = {};
    state.filterDisplayMode = "hide";
    drawerFilterMode = "hide";
    if (controls.filterDrawer && !controls.filterDrawer.classList.contains("is-hidden")) {
      const dims = getFilterableDimensions();
      dims.forEach(dim => {
        drawerFilters[dim.key] = new Set(dim.values.map(v => v.val));
      });
      renderFilterDrawerBody(dims);
      updateDrawerMatchCount();
    }
    applyFilters();
    showToast("已重設全部篩選，顯示所有電表");
  }

  // 核心執行流程：解析並批次定位
  async function runBatchGeocoding() {
    if (state.isReadOnlyShare) {
      showToast("目前處於唯讀巡查模式，請先點擊上方「退出巡查」後再進行新資料標記！", "dup");
      return;
    }
    const rawText = controls.input.value.trim();
    if (!rawText) {
      showToast("請先在文字框貼上 Excel 清單資料！", "dup");
      controls.input.focus();
      return;
    }

    const records = parseBatchInputText(rawText);
    if (!records.length) {
      showToast("無法辨識資料，請確認是否包含用電地址或圖號座標！", "error");
      return;
    }

    let pasteMode = "replace";
    const hadPrevRecords = Array.isArray(state.records) && state.records.length > 0;
    if (hadPrevRecords) {
      let existingPhotoCount = 0;
      if (window.BatchPhotoDB) {
        try {
          const allPhotos = await window.BatchPhotoDB.getAllPhotos();
          const validUids = new Set(state.records.map(r => r.uid));
          existingPhotoCount = (allPhotos || []).filter(p => validUids.has(window.BatchPhotoDB.resolveUid(p))).length;
        } catch {}
      }
      if (!existingPhotoCount) {
        existingPhotoCount = state.records.reduce((s, r) => s + (Number(r._photoCount) || 0), 0);
      }

      if (window.GlobalModal && window.GlobalModal.show) {
        const photoWarnHtml = existingPhotoCount > 0
          ? `<div style="margin-top:8px;background:#fffbeb;border:1px solid #f59e0b;border-radius:6px;padding:8px 10px;color:#92400e;font-size:12px;">📸 <strong>注意：目前清單已拍攝 ${existingPhotoCount} 張現場照片！</strong><br>若選「清空舊資料並取代」，舊電表與這 ${existingPhotoCount} 張照片將一併被清除（避免產生殘留幽靈檔）；建議先取消並按「☁️ 上傳雲端／打包 ZIP」，或選「合併追加」。</div>`
          : `<div style="margin-top:6px;font-size:12px;color:#64748b;">選「合併追加」將保留原有清單與已跑狀態；選「清空取代」將覆蓋為這次新貼上的清單。</div>`;

        const choice = await new Promise((resolve) => {
          window.GlobalModal.show({
            title: "⚠️ 本機已有現有批次電表清單",
            content: `<div style="font-size:13px;line-height:1.6;color:#1e293b;">
              本機目前已有 <strong>${state.records.length} 筆</strong>電表${existingPhotoCount > 0 ? `（含 <strong>${existingPhotoCount} 張照片</strong>）` : ""}，本次新貼上解析出 <strong>${records.length} 筆</strong>：
              ${photoWarnHtml}
            </div>`,
            type: "confirm",
            confirmText: "➕ 合併追加到現有",
            discardText: "🗑️ 清空舊資料並取代",
            cancelText: "取消",
            onConfirm: () => resolve("merge"),
            onDiscard: () => resolve("replace"),
            onCancel: () => resolve("cancel")
          });
        });
        if (choice === "cancel") return;
        pasteMode = choice;
      } else {
        const okReplace = window.confirm(
          `本機目前已有 ${state.records.length} 筆電表` +
          (existingPhotoCount > 0 ? `與 ${existingPhotoCount} 張照片` : "") +
          `，確定要用新貼上的 ${records.length} 筆清空取代？（按確定清空取代，按取消不動作）`
        );
        if (!okReplace) return;
      }
    }

    state.isProcessing = true;
    controls.startBtn.disabled = true;
    controls.progress.style.display = "flex";
    controls.progressFill.style.width = "0%";
    controls.progressText.textContent = `準備定位 ${records.length} 筆電表...`;

    const total = records.length;
    let completed = 0;
    let doorplateSuccess = 0;
    let gridCount = 0;
    let fallbackCount = 0;

    const tpcFunc = window.tpcCodeToLatLng;
    const strategy = document.querySelector('input[name="batchLocStrategy"]:checked')?.value || "smart";

    // 高精度穩打批次預熱 + 階段 C 保守雙線程三試驗證（以最高準確率優先，避免觸發國土測繪併發串台與限流）
    const CONCURRENCY = 2;
    let nextIndex = 0;
    let poleApiUnavailable = false;
    const runMissSet = new Set();
    const runRescueTriedSet = new Set();
    const prewarmedNetworkKeys = new Set();
    const idbWritePromises = [];
    let localCacheHits = 0;
    let batchServerCacheHits = 0;
    let batchNetworkChunks = 0;
    let ranBatchPrefetch = false;
    let consecutiveNetErrors = 0;
    let backoffUntil = 0;

    // 階段 B：溫和單線程動態切批預熱（每次 8 筆，偵測高空率自動降為 5 筆並冷卻 2.5s）
    // 嚴禁在批次階段將空結果寫入 runMissSet；統一交給階段 B2 補查與階段 C 單筆三試確認
    if (gasBatchApiSupported !== false && String(window.CADASTRE_GAS_URL || "").trim()) {
      const uniqueDoorplates = new Map();
      let doorplateRecordCount = 0;
      for (const r of records) {
        const needsDoorplate = (strategy === "pole")
          ? (!r.code && Boolean(r.addr))
          : (!isLandParcelAddress(r.addr) && Boolean(r.addr));
        if (!needsDoorplate) continue;
        doorplateRecordCount++;
        const queryAddr = normalizeDoorplateQueryKey(r.addr);
        if (!queryAddr) continue;
        const cacheKey = toDoorplateCacheKey(queryAddr);
        if (!uniqueDoorplates.has(cacheKey)) {
          uniqueDoorplates.set(cacheKey, queryAddr);
        }
      }

      const candidateEntries = Array.from(uniqueDoorplates.entries()).map(([cacheKey, queryAddr]) => ({ cacheKey, queryAddr }));
      const uncachedEntries = [];
      for (let idx = 0; idx < candidateEntries.length; idx += 20) {
        const slice = candidateEntries.slice(idx, idx + 20);
        const idbSlice = await Promise.all(slice.map(async (entry) => {
          if (doorplateCache.has(entry.cacheKey)) return { entry, hit: true };
          const idbRes = await DoorplateGeoCache.get(entry.cacheKey);
          if (Array.isArray(idbRes) && idbRes.length > 0) {
            doorplateCache.set(entry.cacheKey, idbRes);
            return { entry, hit: true };
          }
          return { entry, hit: false };
        }));
        for (const item of idbSlice) {
          if (!item.hit) uncachedEntries.push(item.entry);
        }
      }

      const takeNextBatchChunk = (list, startIdx, maxItems, maxUrlLen) => {
        if (startIdx >= list.length) return [];
        const chunks = buildDoorplateBatchChunks(list.slice(startIdx, startIdx + maxItems), maxItems, maxUrlLen);
        return chunks.length > 0 ? chunks[0] : [];
      };

      const batchEmptyRetryEntries = [];
      const batchEmptyRetryKeys = new Set();
      const enqueueRetry = (entry) => {
        if (!batchEmptyRetryKeys.has(entry.cacheKey)) {
          batchEmptyRetryKeys.add(entry.cacheKey);
          batchEmptyRetryEntries.push(entry);
        }
      };

      if (uncachedEntries.length >= 2 || (uncachedEntries.length === 1 && doorplateRecordCount >= 2)) {
        let cursor = 0;
        let batchDone = 0;
        let batchAbort = false;
        let batchConsecutiveErrors = 0;
        let currentBatchSize = 5;
        let currentPaceMs = 550;
        let cleanChunksStreak = 0;

        while (!batchAbort && cursor < uncachedEntries.length) {
          const chunk = takeNextBatchChunk(uncachedEntries, cursor, currentBatchSize, 1900);
          if (!chunk.length) break;
          cursor += chunk.length;
          const words = chunk.map(e => e.queryAddr);
          controls.progressText.textContent = `正在批次查詢門牌 (${batchDone}/${uncachedEntries.length} 處獨立門牌)...`;
          const resp = await gasJsonpDoorplateBatch(words, 25000);
          if (resp.status === "unsupported") {
            batchAbort = true;
            break;
          }
          if (resp.status === "ok") {
            ranBatchPrefetch = true;
            batchNetworkChunks++;
            batchServerCacheHits += resp.cacheHits;
            batchConsecutiveErrors = 0;
            let emptyInChunk = 0;
            for (const entry of chunk) {
              const item = resp.items[entry.queryAddr];
              const trimmed = (item && Array.isArray(item.results)) ? trimDoorplateResults(item.results) : [];
              if (trimmed.length > 0 && hasExactFullDoorplateMatch(entry.queryAddr, trimmed)) {
                doorplateCache.set(entry.cacheKey, trimmed);
                idbWritePromises.push(DoorplateGeoCache.set(entry.cacheKey, trimmed));
                prewarmedNetworkKeys.add(entry.cacheKey);
              } else if (trimmed.length > 0 && hasVerifiedDoorplateMatch(entry.queryAddr, trimmed)) {
                // 僅命中同母號子門牌（如 154號只回 154號之3）：交由 B2/C 續查「臺」與 AutoComplete 找正門牌，不誤計入限流空率
                enqueueRetry(entry);
              } else {
                // 絕不於批次階段將空結果或錯路結果記入快取／runMissSet
                emptyInChunk++;
                enqueueRetry(entry);
              }
            }
            batchDone += chunk.length;
            const pct = Math.min(60, Math.round((batchDone / uncachedEntries.length) * 60));
            controls.progressFill.style.width = `${pct}%`;
            controls.progressText.textContent = `正在批次查詢門牌 (${batchDone}/${uncachedEntries.length} 處獨立門牌)...`;

            if (chunk.length >= 3 && emptyInChunk >= Math.ceil(chunk.length * 0.5)) {
              // 偵測到高空率疑似觸發國土測繪限流：縮批降速並冷卻 2.5s
              cleanChunksStreak = 0;
              currentBatchSize = 3;
              currentPaceMs = 900;
              if (cursor < uncachedEntries.length) {
                await new Promise(res => setTimeout(res, 2500));
              }
            } else {
              if (emptyInChunk <= 1) {
                cleanChunksStreak++;
                if (cleanChunksStreak >= 3) {
                  currentBatchSize = 5;
                  currentPaceMs = 550;
                }
              }
              if (cursor < uncachedEntries.length) {
                await new Promise(res => setTimeout(res, currentPaceMs));
              }
            }
          } else {
            batchConsecutiveErrors++;
            await new Promise(res => setTimeout(res, 1500));
            if (batchConsecutiveErrors >= 2) {
              batchAbort = true;
              break;
            }
          }
        }

        // 階段 B2：冷卻 1.5s 後以溫和小批（4 筆 / 600ms 間隔）補查首輪空結果門牌
        if (ranBatchPrefetch && gasBatchApiSupported !== false && batchEmptyRetryEntries.length >= 2) {
          controls.progressText.textContent = `冷卻後準備補查 ${batchEmptyRetryEntries.length} 處未命中門牌...`;
          await new Promise(res => setTimeout(res, 1500));
          let retryCursor = 0;
          let retryDone = 0;
          let retryErrors = 0;
          while (retryCursor < batchEmptyRetryEntries.length) {
            const chunk = takeNextBatchChunk(batchEmptyRetryEntries, retryCursor, 4, 1850);
            if (!chunk.length) break;
            retryCursor += chunk.length;
            const retryWordMap = chunk.map(e => ({
              entry: e,
              retryWord: buildZipDoorplateQuery(e.queryAddr) || (e.queryAddr.includes("台") ? e.queryAddr.replace(/台/g, "臺") : e.queryAddr)
            }));
            const words = retryWordMap.map(m => m.retryWord);
            controls.progressText.textContent = `正在補查未命中門牌 (${retryDone}/${batchEmptyRetryEntries.length} 處)...`;
            const resp = await gasJsonpDoorplateBatch(words, 25000);
            if (resp.status === "unsupported") break;
            if (resp.status === "ok") {
              batchNetworkChunks++;
              batchServerCacheHits += resp.cacheHits;
              retryErrors = 0;
              for (const { entry, retryWord } of retryWordMap) {
                const item = resp.items[retryWord] || resp.items[entry.queryAddr];
                const trimmed = (item && Array.isArray(item.results)) ? trimDoorplateResults(item.results) : [];
                if (trimmed.length > 0 && hasExactFullDoorplateMatch(entry.queryAddr, trimmed)) {
                  doorplateCache.set(entry.cacheKey, trimmed);
                  idbWritePromises.push(DoorplateGeoCache.set(entry.cacheKey, trimmed));
                  prewarmedNetworkKeys.add(entry.cacheKey);
                }
                // 補查仍僅子門牌、空值或錯路者交由階段 C 多變體（含「臺」與 AutoComplete）最終確認
              }
              retryDone += chunk.length;
              const pct = 60 + Math.min(15, Math.round((retryDone / batchEmptyRetryEntries.length) * 15));
              controls.progressFill.style.width = `${pct}%`;
              controls.progressText.textContent = `正在補查未命中門牌 (${retryDone}/${batchEmptyRetryEntries.length} 處)...`;
              if (retryCursor < batchEmptyRetryEntries.length) {
                await new Promise(res => setTimeout(res, 750));
              }
            } else {
              retryErrors++;
              if (retryErrors >= 2) break;
              await new Promise(res => setTimeout(res, 1200));
            }
          }
        }
      }
    }

    const beforeNetwork = async () => {
      const waitMs = backoffUntil - Date.now();
      if (waitMs > 0) await new Promise(res => setTimeout(res, waitMs));
    };

    const afterDoorplateCall = async (meta, cacheKey) => {
      if (!meta) return;
      if (meta.fromCache) {
        if (!cacheKey || !prewarmedNetworkKeys.has(cacheKey)) {
          localCacheHits++;
        }
        return; // 快取 / 合併請求 / 本輪已確認查無：零休眠
      }
      if (meta.fromNetwork) {
        if (meta.hadTransportError) {
          consecutiveNetErrors++;
          if (consecutiveNetErrors >= 3) {
            backoffUntil = Math.max(backoffUntil, Date.now() + 2500);
            await new Promise(res => setTimeout(res, 500));
            return;
          }
        } else {
          consecutiveNetErrors = 0;
        }
        await new Promise(res => setTimeout(res, 300));
      }
    };

    async function processNextRecord(workerId) {
      if (workerId > 0) {
        // 錯開並行線程初次發起時間，避免多線程同一毫秒同時發起請求
        await new Promise(r => setTimeout(r, workerId * 250));
      }
      while (nextIndex < total) {
        const i = nextIndex++;
        const r = records[i];
        const isParcel = isLandParcelAddress(r.addr);

        // 優先從本機資料庫 (台南 points.json) 查對實測點位
        const localPt = findLocalEquipmentPoint(r.code, r.pole);
        if (localPt) {
          if (!r.pole && localPt.name) r.pole = localPt.name;
          if (!r.code && localPt.code) r.code = localPt.code;
        }

                const resolvePoleCoord = (c) => {
          if (localPt && Number.isFinite(localPt.lat) && Number.isFinite(localPt.lng)) {
            return { lat: localPt.lat, lng: localPt.lng };
          }
          if (c && typeof tpcFunc === "function") {
            try {
              const pt = tpcFunc(c);
              if (pt && Number.isFinite(pt.lat) && Number.isFinite(pt.lng)) return pt;
            } catch (err) {
              console.warn("tpcFunc error:", err);
            }
          }
          return null;
        };

        if (strategy === "pole") {
          // 【策略 A：電桿圖號優先（外勤換表/巡檢推薦，電桿掛表最準確）】
          if (r.code && typeof tpcFunc === "function") {
            const pt = resolvePoleCoord(r.code);
            if (pt && Number.isFinite(pt.lat) && Number.isFinite(pt.lng)) {
              r.lat = pt.lat;
              r.lng = pt.lng;
              r.locType = "grid";
              r.locLabel = "⚡ 圖號座標定位（現場掛表電桿）";
              gridCount++;
            }
          } else if (r.addr) {
            // 無圖號座標保底依門牌定位
            const dpKey = toDoorplateCacheKey(normalizeDoorplateQueryKey(r.addr));
            const meta = await geocodeDoorplateWithMeta(r.addr, null, { runMissSet, runRescueTriedSet, beforeNetwork });
            const geo = meta.geo;
            if (geo && Number.isFinite(geo.lat) && Number.isFinite(geo.lng)) {
              r.lat = geo.lat;
              r.lng = geo.lng;
              r.locType = "doorplate";
              r.locLabel = "🏠 電子門牌精準定位（用戶住家）";
              doorplateSuccess++;
            }
            await afterDoorplateCall(meta, dpKey);
          }
        } else {
          // 【策略 B：智慧雙軌（門牌精確才用，相距逾300m或地號自動轉電桿現場）】
          if (isParcel) {
            // 是地號 ➔ 直接使用圖號座標精準反推現場電桿
            if (r.code && typeof tpcFunc === "function") {
              const pt = resolvePoleCoord(r.code);
              if (pt && Number.isFinite(pt.lat) && Number.isFinite(pt.lng)) {
                r.lat = pt.lat;
                r.lng = pt.lng;
                r.locType = "grid";
                r.locLabel = "⚡ 圖號座標定位（地號農電桿）";
                gridCount++;
              }
            }
          } else if (r.addr) {
            // 是一般門牌地址 ➔ 調用電子門牌定位（以電桿座標輔助檢核，偏差 > 300m 自動以電桿為準）
            let expectedPt = null;
            if (r.code && typeof tpcFunc === "function") {
              const pt = resolvePoleCoord(r.code);
              if (pt && Number.isFinite(pt.lat) && Number.isFinite(pt.lng)) {
                expectedPt = pt;
              }
            }

            const dpKey = toDoorplateCacheKey(normalizeDoorplateQueryKey(r.addr));
            const meta = await geocodeDoorplateWithMeta(r.addr, expectedPt, { runMissSet, runRescueTriedSet, beforeNetwork });
            const geo = meta.geo;
            if (geo && Number.isFinite(geo.lat) && Number.isFinite(geo.lng)) {
              r.lat = geo.lat;
              r.lng = geo.lng;
              r.locType = "doorplate";
              r.locLabel = "🏠 電子門牌精準定位（用戶住家）";
              doorplateSuccess++;
            } else if (expectedPt) {
              // 門牌查無、號碼不符或偏離現場逾300m ➔ 100% 保底轉用現場電桿圖號定位
              r.lat = expectedPt.lat;
              r.lng = expectedPt.lng;
              r.locType = "fallback";
              r.locLabel = "⚡ 門牌查無或偏離，轉用現場電桿圖號定位";
              fallbackCount++;
            }
            // 快取命中零休眠；僅實際網路查詢才平滑節流 200ms（異常連敗自動退避）
            await afterDoorplateCall(meta, dpKey);
          } else if (r.code && typeof tpcFunc === "function") {
            const pt = resolvePoleCoord(r.code);
            if (pt && Number.isFinite(pt.lat) && Number.isFinite(pt.lng)) {
              r.lat = pt.lat;
              r.lng = pt.lng;
              r.locType = "grid";
              r.locLabel = "⚡ 圖號座標定位";
              gridCount++;
            }
          }
        }

        // 智慧備援：若無桿名但有圖號座標，優先從本機 points.json 或快取反查桿名
        if (!r.pole && r.code) {
          if (localPt && localPt.name) {
            r.pole = localPt.name;
          } else if (poleSearchCache.has(r.code)) {
            r.pole = poleSearchCache.get(r.code);
          } else if (!poleApiUnavailable) {
            try {
              const resp = await fetch(`/api/search?q=${encodeURIComponent(r.code)}&limit=1`);
              if (resp.status === 404 || resp.status === 405) {
                poleApiUnavailable = true;
              } else if (resp.ok) {
                const data = await resp.json();
                if (Array.isArray(data) && data.length > 0 && data[0].name) {
                  r.pole = data[0].name;
                  poleSearchCache.set(r.code, r.pole);
                }
              }
            } catch {}
          }
        }

        completed++;
        const pct = ranBatchPrefetch
          ? 75 + Math.round((completed / total) * 25)
          : Math.round((completed / total) * 100);
        controls.progressFill.style.width = `${pct}%`;
        controls.progressText.textContent = `正在定位 (${completed}/${total})：${r.addr || r.code || formatCustNo(r.custNo)}...`;
      }
    }

    const poolSize = Math.min(CONCURRENCY, total);
    const workers = [];
    for (let w = 0; w < poolSize; w++) {
      workers.push(processNextRecord(w));
    }
    await Promise.all(workers);
    if (idbWritePromises.length > 0) {
      await Promise.all(idbWritePromises);
    }
    DoorplateGeoCache.pruneIfNeeded();

    const geocodedRecords = records.filter(r => Number.isFinite(r.lat) && Number.isFinite(r.lng));
    geocodedRecords.forEach(r => {
      if (!r.extra) r.extra = {};
      r.extra["定位型態"] = r.locType === "doorplate" ? "🏠 門牌定位" : (r.locType === "fallback" ? "⚡ 圖號保底" : "⚡ 圖號定位");
      if (r.pole && !r.extra["土木設備"]) r.extra["土木設備"] = r.pole;
      if (r.inspectTerm && !r.extra["檢定期限"]) r.extra["檢定期限"] = r.inspectTerm;
    });

    let addedCount = geocodedRecords.length;
    if (pasteMode === "merge" && hadPrevRecords) {
      const existingKeys = new Set(state.records.map(r => {
        const normCust = String(r.custNo || "").replace(/[^0-9A-Za-z]/g, "");
        return normCust || `${r.addr || ""}|${r.code || ""}`;
      }));
      const usedSeqs = new Set(state.records.map(r => Number(r.seqNo)).filter(n => Number.isFinite(n) && n > 0));
      let maxSeq = Math.max(0, ...usedSeqs);
      const toAppend = [];
      geocodedRecords.forEach((r) => {
        const key = String(r.custNo || "").replace(/[^0-9A-Za-z]/g, "") || `${r.addr || ""}|${r.code || ""}`;
        if (existingKeys.has(key)) return;
        existingKeys.add(key);
        const origSeq = extractOriginalSeqFromExtra(r.extra);
        if (origSeq !== null && !usedSeqs.has(origSeq)) {
          r.seqNo = origSeq;
        } else {
          do { maxSeq += 1; } while (usedSeqs.has(maxSeq));
          r.seqNo = maxSeq;
        }
        usedSeqs.add(r.seqNo);
        r.uid = "bm_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8) + "_" + r.seqNo;
        toAppend.push(r);
      });
      addedCount = toAppend.length;
      state.records = [...state.records, ...toAppend];
    } else {
      if (hadPrevRecords && geocodedRecords.length > 0 && window.BatchPhotoDB) {
        try {
          if (typeof window.BatchPhotoDB.clearOwnPhotos === "function") await window.BatchPhotoDB.clearOwnPhotos();
          else if (typeof window.BatchPhotoDB.clearAllPhotos === "function") await window.BatchPhotoDB.clearAllPhotos();
        } catch {}
      }
      state.records = geocodedRecords;
      state.patrolStatusFilter = "all";
      state.photoStatusFilter = "all";
      updatePatrolFilterUI();
    }

    state.activeFilters = {};
    clearQuickSearchInput(false);

    state.isProcessing = false;
    controls.startBtn.disabled = false;
    controls.progress.style.display = "none";

    // 儲存至本地快取
    try {
      localStorage.setItem("tp_batch_meter_bookmarks_v1", JSON.stringify(getCleanRecords()));
    } catch {}

    // 自動隱藏底圖設備標籤，保持地圖清爽
    hideBackgroundPoleLabels();

    // 繪製地圖標記、文字標籤與清單卡片
    renderBatchMarkers();
    renderBatchList();
    if (pasteMode === "merge" && hadPrevRecords) {
      updateSummaryBadges();
    } else {
      updateSummaryBadges(doorplateSuccess, gridCount, fallbackCount);
    }
    updatePatrolToggleUI();
    updateFilterStatusUI(state.records.length);
    await refreshAllBatchPhotoSlots();

    // 切換至結果頁
    switchTab("list");

    const map = getMap();
    if (map && state.records.length > 0) {
      const bounds = getBatchRecordsBounds();
      if (bounds && bounds.isValid()) {
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 18 });
        // 避開 fitBounds 觸發 zoomstart 自動收合面板，確保標記完成後保持結果頁開啟
        setTimeout(() => setPanelOpen(true), 350);
      }
    } else {
      setPanelOpen(true);
    }

    const noteParts = [];
    if (prewarmedNetworkKeys.size > 0) {
      const serverNote = batchServerCacheHits > 0 ? `，含雲端快取 ${batchServerCacheHits} 處` : "";
      noteParts.push(`批次查詢 ${prewarmedNetworkKeys.size} 處門牌 / ${batchNetworkChunks} 請求${serverNote}`);
    }
    if (localCacheHits > 0) {
      noteParts.push(`本機快取命中 ${localCacheHits} 筆`);
    }
    const cacheNote = noteParts.length > 0 ? `（${noteParts.join("；")}）` : "";
    showToast(pasteMode === "merge" && hadPrevRecords
      ? `➕ 已合併追加 ${addedCount} 筆新電表（目前共 ${state.records.length} 筆，原照片已保留）${cacheNote}`
      : `🎉 批次標記完成！成功定位 ${state.records.length} / ${total} 筆地址（已自動隱藏底圖設備標籤）${cacheNote}`);
  }

  function updatePatrolToggleUI() {
    const isHiding = state.hideInspected !== false;
    if (controls.toggleHideDoneBtn) {
      controls.toggleHideDoneBtn.classList.toggle("is-active", isHiding);
    }
    if (controls.toggleDoneText) {
      controls.toggleDoneText.textContent = isHiding ? "隱藏已跑" : "顯示全部";
    }
    if (controls.toggleDoneIcon) {
      controls.toggleDoneIcon.textContent = isHiding ? "👁️" : "👁️‍🗨️";
    }
  }

  function updateSummaryBadges(dp, grid, fallback) {
    const total = state.records.length;
    const done = state.records.filter(r => r.inspected).length;
    const pending = total - done;

    if (dp === undefined) {
      dp = state.records.filter(r => r.locType === "doorplate").length;
      grid = state.records.filter(r => r.locType === "grid").length;
      fallback = state.records.filter(r => r.locType === "fallback").length;
    }
    if (controls.totalCount) controls.totalCount.textContent = total;
    if (controls.doorplateCount) controls.doorplateCount.textContent = dp;
    if (controls.gridCount) controls.gridCount.textContent = grid + fallback;
    if (controls.tabCountBadge) controls.tabCountBadge.textContent = state.hideInspected ? pending : total;

    if (controls.pendingCount) controls.pendingCount.textContent = pending;
    if (controls.doneCount) controls.doneCount.textContent = done;

    updatePatrolToggleUI();
  }

  // 建立單一電表的詳細資訊卡 HTML（供單戶 Popup 或多戶共用點位 Popup 嵌入）
  function buildSingleMeterDetailHtml(r, idx) {
    const formattedCustNo = formatCustNo(r.custNo);
    const typeBadge = r.locType === "doorplate"
      ? `<span style="background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0;font-size:10px;padding:1px 5px;border-radius:4px;font-weight:700;white-space:nowrap;flex-shrink:0;">🏠 門牌</span>`
      : `<span style="background:#eff6ff;color:#1e40af;border:1px solid #bfdbfe;font-size:10px;padding:1px 5px;border-radius:4px;font-weight:700;white-space:nowrap;flex-shrink:0;">⚡ 圖號</span>`;

    const customFields = getAllCustomFields(r);
    const chips = [];
    if (r.extra?.["型式"]) chips.push(`<span class="v2-batch-chip is-type">型式: ${escapeHtml(r.extra["型式"])}</span>`);
    if (r.extra?.["契約"]) chips.push(`<span class="v2-batch-chip is-contract">契約: ${escapeHtml(r.extra["契約"])}</span>`);
    if (r.extra?.["相別"]) chips.push(`<span class="v2-batch-chip is-phase">相別: ${escapeHtml(r.extra["相別"])}</span>`);
    if (r.meterNo) chips.push(`<span class="v2-batch-chip">表號: ${escapeHtml(r.meterNo)}</span>`);
    if (r.inspectTerm) chips.push(`<span class="v2-batch-chip">檢定: ${escapeHtml(r.inspectTerm)}</span>`);
    if (chips.length === 0 && customFields.length > 0) {
      customFields.slice(0, 2).forEach(f => {
        chips.push(`<span class="v2-batch-chip">${escapeHtml(f.key)}: ${escapeHtml(f.val)}</span>`);
      });
    }

    const popupCollapseHtml = customFields.length > 0 ? `
      <details class="batch-popup-collapse" style="margin-top:4px;">
        <summary>
          <span>📋 完整資料 (${customFields.length} 欄位)</span>
          <span style="font-size:9px;color:#94a3b8;">▼</span>
        </summary>
        <div class="batch-popup-details-body">
          ${customFields.map(f => `
            <div class="batch-popup-row">
              <span class="batch-popup-key">${escapeHtml(f.key)}:</span>
              <span class="batch-popup-val">${escapeHtml(f.val)}</span>
            </div>
          `).join("")}
        </div>
      </details>
    ` : "";

    const parcelInfo = parseLandParcelInfo(r.addr);
    const nfNoteHtml = (r.notFound && r.notFoundNote)
      ? `<div class="v2-batch-not-found-note">❓ 找不到備註：${escapeHtml(r.notFoundNote)}</div>`
      : "";
    return `
      <div class="batch-popup-meter-item ${r.inspected ? 'is-inspected' : ''} ${r.notFound ? 'is-not-found' : ''}" data-popup-meter-idx="${idx}" data-popup-meter-uid="${r.uid}">
        <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e2e8f0;padding-bottom:3px;margin-bottom:4px;">
          <strong style="color:#0f766e;font-size:12px;display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
            #${r.seqNo} 電號 ${escapeHtml(formattedCustNo || "--")}
            ${r.inspected ? '<span class="v2-batch-badge-inspected">✓ 已跑</span>' : ''}
            ${r.notFound ? '<span class="v2-batch-badge-not-found">❓ 找不到</span>' : ''}
          </strong>
          ${typeBadge}
        </div>
        <div style="color:#334155;font-size:11px;line-height:1.4;">📍 <strong>地址：</strong>${escapeHtml(r.addr || "--")}</div>
        ${nfNoteHtml}
        ${chips.length > 0 ? `<div class="v2-batch-chips-row" style="margin-top:3px;">${chips.join("")}</div>` : ""}
        ${popupCollapseHtml}
        <!-- 多張現場拍照 -->
        ${buildBatchPhotoActionsHtml(r)}
        <!-- 每戶卡片底部專屬操作：已跑、找不到、導航、查地號與移除按鈕 (2×2 整齊排版) -->
        <div class="batch-popup-item-actions${parcelInfo ? ' has-cadastre' : ''}">
          <button type="button" class="batch-popup-act-btn is-inspect ${r.inspected ? 'is-done' : ''}" data-act-uid="${r.uid}" onclick="event.stopPropagation(); window.__toggleBatchInspected?.('${r.uid}', { confirm: true });" title="${r.inspected ? '點擊取消已跑並恢復顯示' : '標記此點已巡檢並隱藏'}">
            ${r.inspected ? '✓ 已跑(復原)' : '👁️ 標記已跑'}
          </button>
          <button type="button" class="batch-popup-act-btn is-not-found ${r.notFound ? 'is-active' : ''}" data-nf-uid="${escapeHtml(r.uid)}" onclick="event.stopPropagation(); window.__toggleBatchNotFound?.('${escapeHtml(r.uid)}');" title="${r.notFound ? '點擊編輯或取消找不到標記' : '標記此點找不到（可加備註）'}">
            ${r.notFound ? '❓ 找不到(編輯)' : '❓ 找不到'}
          </button>
          <a class="batch-popup-act-btn is-nav popup-navigation-link" href="${googleNavUrl(r.lat, r.lng)}" target="_blank" rel="noopener" onclick="event.stopPropagation();" title="以 Google Maps 導航至此電表精確座標">
            🗺️ 導航
          </a>
          ${parcelInfo ? `
            <button type="button" class="batch-popup-act-btn is-cadastre" data-cadastre-uid="${escapeHtml(r.uid)}" onclick="event.stopPropagation(); window.__lookupBatchCadastre?.('${escapeHtml(r.uid)}');" title="以地籍圖套繪「${escapeHtml(parcelInfo.sectionName)} ${escapeHtml(parcelInfo.parcelNo)} 地號」">
              🗺️ 查地號
            </button>
          ` : ''}
          ${!state.isReadOnlyShare ? `
            <button type="button" class="batch-popup-act-btn is-del batch-remove-single-btn" data-remove-uid="${r.uid}" data-remove-idx="${idx}" onclick="event.stopPropagation(); window.__removeBatchMeter?.('${r.uid}', { confirm: true });" title="從清單與地圖中移除此電表">
              🗑️ 移除
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }

  // 統一產生單戶或多戶共用點位的 Popup HTML（首次渲染與群組刪除後重建共用）
  function buildBatchMarkerPopupHtml(group) {
    if (!group || !group.length) return "";
    const isCluster = group.length > 1;
    const primaryRec = group[0].r;
    const primaryIdx = group[0].idx;
    const lat = primaryRec.lat;
    const lng = primaryRec.lng;
    const hasDoorplate = group.some(item => item.r.locType === "doorplate");

    if (!isCluster) {
      return `
        <div class="batch-popup-card" style="min-width:240px;line-height:1.5;font-size:12px;">
          <div style="color:#334155;margin-bottom:5px;font-size:11px;">
            ⚡ <strong>設備：</strong>${escapeHtml(primaryRec.pole || "--")} · 🗺️ <strong>圖號：</strong><code style="font-family:monospace;font-weight:700;color:#0f766e;">${escapeHtml(primaryRec.code || "--")}</code>
          </div>
          ${buildSingleMeterDetailHtml(primaryRec, primaryIdx)}
        </div>
      `;
    }

    const headTitle = hasDoorplate ? "🏠 同門牌/住址點位" : "⚡ 變壓器/桿位共用點位";
    const headCountBadge = hasDoorplate ? `共 ${group.length} 戶電表` : `共 ${group.length} 只電表`;
    const headSubInfo = hasDoorplate
      ? `📍 <strong>門牌：</strong>${escapeHtml(group[0].r.addr || "--")}${primaryRec.pole ? ` · ⚡ <strong>設備：</strong>${escapeHtml(primaryRec.pole)}` : ""}`
      : `⚡ <strong>設備：</strong>${escapeHtml(primaryRec.pole || "--")} · 🗺️ <strong>圖號：</strong><code style="font-family:monospace;font-weight:700;color:#0f766e;">${escapeHtml(primaryRec.code || "--")}</code>`;
    const globalNavUrl = googleNavUrl(lat, lng);

    return `
      <div class="batch-popup-card" style="min-width:260px;max-width:320px;line-height:1.5;font-size:12px;">
        <div class="batch-popup-cluster-head">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="color:#0f766e;font-size:13px;">${headTitle}</strong>
            <span class="batch-popup-cluster-count">${headCountBadge}</span>
          </div>
          <div style="color:#475569;font-size:11px;margin-top:3px;">
            ${headSubInfo}
          </div>
        </div>
        <div style="max-height:240px;overflow-y:auto;padding-right:2px;display:flex;flex-direction:column;gap:6px;">
          ${group.map(item => buildSingleMeterDetailHtml(item.r, item.idx)).join("")}
        </div>
        <div class="v2-cadastre-popup-actions" style="margin-top:8px;display:flex;gap:6px;">
          <a class="popup-navigation-link" href="${globalNavUrl}" target="_blank" rel="noopener" style="flex:1;text-align:center;justify-content:center;">
            🗺️ 導航
          </a>
        </div>
      </div>
    `;
  }

  async function populateBatchPhotoBadges() {
    if (!window.BatchPhotoDB) return;
    try {
      const allPhotos = await window.BatchPhotoDB.getAllPhotos();
      if (!allPhotos || !allPhotos.length) return;
      const countMap = new Map();
      allPhotos.forEach(p => {
        const uid = window.BatchPhotoDB.resolveUid(p);
        countMap.set(uid, (countMap.get(uid) || 0) + 1);
      });
      state.records.forEach(r => {
        const cnt = countMap.get(r.uid) || 0;
        if (r._photoCount !== cnt) {
          r._photoCount = cnt;
          updateRecordMarkerLabel(r);
        }
      });
    } catch (e) {}
  }

  // 繪製地圖標記點與醒目文字標籤
  function renderBatchMarkers() {
    const map = getMap();
    if (!map || !window.L) return;

    if (!state.layerGroup) {
      state.layerGroup = L.featureGroup();
      if (state.showLabels) {
        state.layerGroup.addTo(map);
      }
    } else {
      state.layerGroup.clearLayers();
    }

    // 依座標聚類分組（同變壓器/同掛表桿位判斷）
    const dominantDistrict = getBatchDominantDistrict(state.records);
    state._dominantDistrict = dominantDistrict;
    const coordMap = new Map();
    state.records.forEach((r, idx) => {
      if (!r.seqNo) r.seqNo = idx + 1;
      if (!r.uid) r.uid = "bm_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8) + "_" + r.seqNo;
      r._displayIndex = r.seqNo;

      if (!Number.isFinite(r.lat) || !Number.isFinite(r.lng)) return;

      // 取小數點後 6 位 (約 0.1 公尺精度內視為同一現場掛表點/同變壓器)
      const key = `${r.lat.toFixed(6)},${r.lng.toFixed(6)}`;
      if (!coordMap.has(key)) coordMap.set(key, []);
      coordMap.get(key).push({ r, idx });
    });

    coordMap.forEach((group, coordKey) => {
      const isCluster = group.length > 1;
      const primaryRec = group[0].r;
      const primaryIdx = group[0].idx;
      const lat = primaryRec.lat;
      const lng = primaryRec.lng;

      // 徽章樣式 (若群組內有任一門牌定位優先顯綠)
      const hasDoorplate = group.some(item => item.r.locType === "doorplate");
      const badgeClass = hasDoorplate ? "is-doorplate" : (primaryRec.locType === "fallback" ? "is-fallback" : "is-grid");

      const isAllDone = group.every(item => item.r.inspected);
      const hasNotFound = group.some(item => item.r.notFound);
      const doneClass = [isAllDone ? "is-all-done" : "", hasNotFound ? "is-not-found" : ""].filter(Boolean).join(" ");

      // 1. Marker DivIcon 圖標 (永久固定原始序號)
      const pinMainText = `${primaryRec.seqNo}`;
      const pinBadge = isCluster ? `<span class="batch-marker-pin-badge">+${group.length - 1}</span>` : "";
      const clusterTypeName = hasDoorplate ? "同門牌/住址" : "共用變壓器/桿位";
      const clusterTitle = isCluster
        ? `⚡ ${clusterTypeName}: 共 ${group.length} 只電表 (#${group.map(g => g.r.seqNo).join(",")})`
        : `#${primaryRec.seqNo} ${escapeHtml(primaryRec.addr || primaryRec.code)}`;

      const wideSeqClass = String(primaryRec.seqNo).length >= 4 ? "is-wide-seq" : "";
      const icon = L.divIcon({
        className: "batch-marker-divicon",
        html: `<div class="batch-marker-pin ${badgeClass} ${isCluster ? 'is-cluster' : ''} ${doneClass} ${wideSeqClass}" title="${clusterTitle}">
                 <span class="batch-marker-pin-main">${pinMainText}</span>
                 ${pinBadge}
               </div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
        popupAnchor: [0, -14]
      });

      const marker = L.marker([lat, lng], { icon });
      marker._batchClusterGroup = group; // 保存群組引用
      marker.on("click", (ev) => {
        if (!_dispatchSelectActive) return;
        if (Date.now() < _suppressNextMarkerClickUntil) {
          marker.closePopup();
          return;
        }
        if (window.L?.DomEvent) L.DomEvent.stopPropagation(ev);
        marker.closePopup();
        toggleDispatchMarkerGroup(marker);
      });
      marker.on("popupopen", () => {
        if (_dispatchSelectActive) {
          marker.closePopup();
          return;
        }
        const activeItems = getActiveClusterItems(marker);
        const activeKey = activeItems.map(i => i.r.uid).join(",");
        if (marker._batchPopupAppliedKey !== activeKey) {
          marker.setPopupContent(buildBatchMarkerPopupHtml(activeItems));
          marker._batchPopupAppliedKey = activeKey;
          refreshAllBatchPhotoSlots();
        }
      });

      // 2. 地圖醒目標籤 Tooltip (同座標整合顯示，延遲至實際需顯示時再綁定)
      marker._batchLabelHtml = buildBatchMarkerLabelHtml(group, dominantDistrict);

      // 3. Popup 彈窗詳細卡片（複用 buildBatchMarkerPopupHtml 確保群組刪除後內容同步更新）
      const popupHtml = buildBatchMarkerPopupHtml(group);

      marker.bindPopup(popupHtml, { maxWidth: 320, maxHeight: 420, className: "batch-meter-popup" });
      // 注意：此處交由 Viewport Culling 依螢幕視野動態掛載至 state.layerGroup

      // 為群組內每筆紀錄關聯此 Marker 與叢集資訊
      group.forEach(item => {
        item.r.marker = marker;
        item.r._clusterSize = group.length;
        item.r._clusterKey = coordKey;
      });
    });

    // 綁定地圖平移、縮放視野裁切監聽
    setupMapViewportEvents(map);

    // 依當前視窗範圍執行初次視野裁切 (僅將螢幕內之 Marker 與 Tooltip 掛載至 DOM)
    updateBatchViewportCulling();

    applyFilters();
    populateBatchPhotoBadges();
  }

  // 渲染分頁 2 的結果卡片
  function buildBatchCardBadgesHtml(r) {
    const typeBadge = r.locType === "doorplate"
      ? `<span style="background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0;font-size:10px;padding:1px 5px;border-radius:4px;font-weight:700;white-space:nowrap;flex-shrink:0;">🏠 門牌</span>`
      : `<span style="background:#eff6ff;color:#1e40af;border:1px solid #bfdbfe;font-size:10px;padding:1px 5px;border-radius:4px;font-weight:700;white-space:nowrap;flex-shrink:0;">⚡ 圖號</span>`;
    const sharedBadge = (r._clusterSize && r._clusterSize > 1)
      ? `<span class="v2-batch-badge-shared" title="與其他 ${r._clusterSize - 1} 戶共用同一變壓器/桿位座標">⚡ 同變壓器 (${r._clusterSize}戶)</span>`
      : "";
    return `
      <div class="v2-batch-item-badges">
        ${sharedBadge}
        ${typeBadge}
        <button type="button" class="v2-batch-compact-collapse-btn" onclick="event.stopPropagation(); window.__toggleBatchCardExpand?.('${escapeHtml(r.uid)}');" title="收合回精簡列">▴</button>
      </div>
    `;
  }

  function buildBatchCardExtraHtml(r, idx) {
    const customFields = getAllCustomFields(r);
    const chips = [];
    if (r.extra?.["型式"]) chips.push(`<span class="v2-batch-chip is-type">型式: ${escapeHtml(r.extra["型式"])}</span>`);
    if (r.extra?.["契約"]) chips.push(`<span class="v2-batch-chip is-contract">契約: ${escapeHtml(r.extra["契約"])}</span>`);
    if (r.extra?.["相別"]) chips.push(`<span class="v2-batch-chip is-phase">相別: ${escapeHtml(r.extra["相別"])}</span>`);
    if (r.meterNo) chips.push(`<span class="v2-batch-chip">表號: ${escapeHtml(r.meterNo)}</span>`);
    if (r.inspectTerm) chips.push(`<span class="v2-batch-chip">檢定: ${escapeHtml(r.inspectTerm)}</span>`);
    // 若無上述台電常見規格但有其他自訂欄位，動態取前 2 項作為標籤
    if (chips.length === 0 && customFields.length > 0) {
      customFields.slice(0, 2).forEach(f => {
        chips.push(`<span class="v2-batch-chip">${escapeHtml(f.key)}: ${escapeHtml(f.val)}</span>`);
      });
    }

    const cardCollapseHtml = customFields.length > 0 ? `
      <details class="v2-batch-card-details" onclick="event.stopPropagation()">
        <summary class="v2-batch-card-summary">
          <span>📋 完整資料 (${customFields.length} 欄位)</span>
          <span class="v2-batch-card-arrow">▼</span>
        </summary>
        <div class="v2-batch-card-body">
          ${customFields.map(f => `
            <div class="v2-batch-card-row">
              <span class="v2-batch-card-key">${escapeHtml(f.key)}:</span>
              <span class="v2-batch-card-val">${escapeHtml(f.val)}</span>
            </div>
          `).join("")}
        </div>
      </details>
    ` : "";

    const navUrl = (Number.isFinite(r.lat) && Number.isFinite(r.lng)) ? googleNavUrl(r.lat, r.lng) : "";
    const parcelInfo = parseLandParcelInfo(r.addr);
    const nfNoteHtml = (r.notFound && r.notFoundNote)
      ? `<div class="v2-batch-not-found-note">❓ 找不到備註：${escapeHtml(r.notFoundNote)}</div>`
      : "";
    const holdBarHtml = (state.hideInspected !== false && r.inspected && r._keepVisibleWhileEditing)
      ? `<div class="batch-editing-hold-bar"><span>📸 已標記已跑，暫保留供續拍第 2 張或刪照</span><button type="button" class="batch-editing-hold-btn" onclick="event.stopPropagation(); window.__finishEditingBatchPhoto?.('${escapeHtml(r.uid)}');">✓ 完成隱藏</button></div>`
      : "";

    return `
      ${nfNoteHtml}
      ${chips.length > 0 ? `<div class="v2-batch-chips-row">${chips.join("")}</div>` : ""}
      ${cardCollapseHtml}
      ${buildBatchPhotoActionsHtml(r)}
      ${holdBarHtml}
      <div class="v2-batch-item-footer">
        <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">
          <button type="button" class="batch-item-act-btn is-inspect ${r.inspected ? 'is-done' : ''}" data-act-uid="${escapeHtml(r.uid)}" onclick="event.stopPropagation(); window.__toggleBatchInspected?.('${escapeHtml(r.uid)}');" title="${r.inspected ? '點擊取消已跑並恢復顯示' : '標記此點已巡檢並隱藏'}">
            ${r.inspected ? '✓ 已跑 (復原)' : '👁️ 標記已跑'}
          </button>
          <button type="button" class="batch-item-act-btn is-not-found ${r.notFound ? 'is-active' : ''}" data-nf-uid="${escapeHtml(r.uid)}" onclick="event.stopPropagation(); window.__toggleBatchNotFound?.('${escapeHtml(r.uid)}');" title="${r.notFound ? '點擊編輯或取消找不到標記' : '標記此點找不到（可加備註）'}">
            ${r.notFound ? '❓ 找不到(編輯)' : '❓ 找不到'}
          </button>
        </div>
        <div style="display:flex;gap:4px;align-items:center;">
          ${parcelInfo ? `
            <button type="button" class="batch-item-act-btn is-cadastre" data-cadastre-uid="${escapeHtml(r.uid)}" onclick="event.stopPropagation(); window.__lookupBatchCadastre?.('${escapeHtml(r.uid)}');" title="以地籍圖套繪「${escapeHtml(parcelInfo.sectionName)} ${escapeHtml(parcelInfo.parcelNo)} 地號」">
              🗺️ 查地號
            </button>
          ` : ""}
          ${navUrl ? `
            <a class="popup-navigation-link batch-item-act-btn is-nav" href="${navUrl}" target="_blank" rel="noopener" onclick="event.stopPropagation();" title="以 Google Maps 導航至此電表精確座標">
              🗺️ 導航
            </a>
          ` : ""}
          ${!state.isReadOnlyShare ? `
            <button type="button" class="batch-item-act-btn is-del batch-remove-single-btn" data-remove-uid="${escapeHtml(r.uid)}" data-remove-idx="${idx}" onclick="event.stopPropagation(); window.__removeBatchMeter?.('${escapeHtml(r.uid)}', { confirm: true });" title="從清單與地圖中移除此電表">
              🗑️
            </button>
          ` : ""}
        </div>
      </div>
    `;
  }

  function buildBatchCardShellHtml(r, idx, { hydrate = false } = {}) {
    if (!r.seqNo) r.seqNo = idx + 1;
    if (!r.uid) r.uid = "bm_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8) + "_" + r.seqNo;
    const formattedCustNo = formatCustNo(r.custNo);
    const photoCnt = Number(r._photoCount) || 0;
    const isExpanded = _expandedBatchCardUids.has(r.uid);
    const isEditingHold = Boolean(state.hideInspected !== false && r.inspected && r._keepVisibleWhileEditing);
    const shouldHydrate = Boolean(hydrate || isExpanded || isEditingHold);
    const highlightModeOn = state.filterDisplayMode === "highlight" && hasActiveConditionFilter();
    const isFilterHighlight = highlightModeOn && !r.filteredOut;
    const isFilterDim = highlightModeOn && Boolean(r.filteredOut);
    const cls = [
      "v2-batch-item",
      r.inspected ? "is-inspected" : "",
      r.notFound ? "is-not-found" : "",
      isExpanded ? "is-expanded" : "",
      isEditingHold ? "has-editing-hold" : "",
      isFilterHighlight ? "is-filter-highlight" : "",
      isFilterDim ? "is-filter-dim" : ""
    ].filter(Boolean).join(" ");

    return `
      <div class="${cls}" data-meter-idx="${idx}" data-meter-uid="${escapeHtml(r.uid)}" data-card-hydrated="${shouldHydrate ? '1' : '0'}">
        <div class="v2-batch-item-title">
          <span class="v2-batch-item-title-text">
            ${isFilterHighlight ? '<span class="v2-batch-badge-filter-match">✨ 符合</span>' : ''}${r.inspected ? '<span class="v2-batch-badge-inspected">✓ 已跑</span>' : ''}${r.notFound ? '<span class="v2-batch-badge-not-found">❓ 找不到</span>' : ''}${(!state.isReadOnlyShare && r.dispatchBatch) ? `<span class="v2-batch-badge-dispatch" title="派工批次：${escapeHtml(r.dispatchBatch)}">🏷️ ${escapeHtml(r.dispatchBatch)}</span>` : ''}#${r.seqNo} ${escapeHtml(r.addr || r.code || formattedCustNo)}
          </span>
          <div class="v2-batch-compact-actions">
            <button type="button" class="batch-compact-act-btn is-photo ${photoCnt > 0 ? 'has-photos' : ''}" data-compact-photo-uid="${escapeHtml(r.uid)}" onclick="event.stopPropagation(); window.__triggerBatchPhoto?.('${escapeHtml(r.uid)}');" title="現場拍照">📷${photoCnt > 0 ? photoCnt : ''}</button>
            <button type="button" class="batch-compact-act-btn is-expand" data-compact-expand-uid="${escapeHtml(r.uid)}" onclick="event.stopPropagation(); window.__toggleBatchCardExpand?.('${escapeHtml(r.uid)}');" title="展開此戶完整資料與已跑操作">▾</button>
          </div>
          ${shouldHydrate ? buildBatchCardBadgesHtml(r) : ""}
        </div>
        <div class="v2-batch-item-meta">
          <span>電號: <strong>${escapeHtml(formattedCustNo || "--")}</strong></span> · 
          <span>桿名: ${escapeHtml(r.pole || "--")}</span> · 
          <span>圖號: <code style="font-family:monospace;font-weight:700;color:#0f766e;">${escapeHtml(r.code || "--")}</code></span>
        </div>
        ${shouldHydrate ? buildBatchCardExtraHtml(r, idx) : ""}
      </div>
    `;
  }

  function hydrateBatchCardDetails(card, r, idx) {
    if (!card || !r || card.dataset.cardHydrated === "1") return;
    const titleEl = card.querySelector(".v2-batch-item-title");
    if (titleEl && !titleEl.querySelector(".v2-batch-item-badges")) {
      titleEl.insertAdjacentHTML("beforeend", buildBatchCardBadgesHtml(r));
    }
    card.insertAdjacentHTML("beforeend", buildBatchCardExtraHtml(r, idx));
    card.dataset.cardHydrated = "1";
    const cachedPhotos = _batchPhotosByUidCache.get(r.uid);
    if (cachedPhotos && cachedPhotos.length > 0) {
      updateSlotUI(r.uid, cachedPhotos);
    }
  }

  function hydrateAllMountedBatchCards() {
    if (!controls.list) return;
    const byUid = new Map();
    (state.records || []).forEach((r, idx) => byUid.set(r.uid, { r, idx }));
    controls.list.querySelectorAll('.v2-batch-item[data-card-hydrated="0"]').forEach(card => {
      const entry = byUid.get(card.dataset.meterUid);
      if (entry) hydrateBatchCardDetails(card, entry.r, entry.idx);
    });
  }

  function disconnectBatchListObserver() {
    if (_batchListObserver) {
      _batchListObserver.disconnect();
      _batchListObserver = null;
    }
  }

  function updateBatchListLoadMoreFooter() {
    if (!controls.list) return;
    let footer = document.getElementById("batchListLoadMoreWrap");
    const total = _batchListFilteredItems.length;
    if (_batchListRenderedCount >= total || total === 0) {
      disconnectBatchListObserver();
      footer?.remove();
      return;
    }
    const remaining = total - _batchListRenderedCount;
    const nextBatch = Math.min(BATCH_LIST_PAGE_SIZE, remaining);
    if (!footer) {
      footer = document.createElement("div");
      footer.id = "batchListLoadMoreWrap";
      footer.className = "v2-batch-load-more-wrap";
      controls.list.appendChild(footer);
    } else {
      controls.list.appendChild(footer);
    }
    footer.innerHTML = `<button id="batchListLoadMoreBtn" type="button" class="v2-batch-load-more-btn">⬇️ 載入後續 ${nextBatch} 筆（已顯示 ${_batchListRenderedCount} / ${total} 筆）</button>`;
    setupBatchListLoadMoreObserver(footer);
  }

  function setupBatchListLoadMoreObserver(targetEl) {
    disconnectBatchListObserver();
    if (!targetEl || typeof IntersectionObserver === "undefined") return;
    const rootEl = controls.panel?.querySelector(".v2-batch-inner") || null;
    _batchListObserver = new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting) && _batchListRenderedCount < _batchListFilteredItems.length) {
        appendNextBatchListChunk(BATCH_LIST_PAGE_SIZE);
      }
    }, { root: rootEl, rootMargin: "240px 0px" });
    _batchListObserver.observe(targetEl);
  }

  function appendNextBatchListChunk(chunkSize = BATCH_LIST_PAGE_SIZE) {
    if (!controls.list || _batchListRenderedCount >= _batchListFilteredItems.length) {
      updateBatchListLoadMoreFooter();
      return;
    }
    const start = _batchListRenderedCount;
    const slice = _batchListFilteredItems.slice(start, start + chunkSize);
    const defaultHydrate = state.listViewMode === "full";
    const chunkHtml = slice.map(({ r, idx }) => buildBatchCardShellHtml(r, idx, { hydrate: defaultHydrate })).join("");
    const footer = document.getElementById("batchListLoadMoreWrap");
    if (footer) {
      footer.insertAdjacentHTML("beforebegin", chunkHtml);
    } else {
      controls.list.insertAdjacentHTML("beforeend", chunkHtml);
    }
    _batchListRenderedCount += slice.length;
    slice.forEach(({ r }) => {
      const list = _batchPhotosByUidCache.get(r.uid);
      if (list && list.length > 0) updateSlotUI(r.uid, list);
    });
    updateBatchListLoadMoreFooter();
  }

  function renderVisibleBatchListChunks() {
    if (!controls.list) return;
    disconnectBatchListObserver();
    if (!state.records || !state.records.length) {
      _batchListFilteredItems = [];
      _batchListRenderedCount = 0;
      controls.list.innerHTML = `<div style="text-align:center;padding:24px 8px;color:#94a3b8;font-size:12px;">尚未標記任何電表，請在第一頁貼上並點擊開始標記。</div>`;
      syncQuickSearchFeedback(0);
      return;
    }
    _batchListFilteredItems = [];
    state.records.forEach((r, idx) => {
      if (!shouldHideRecordCard(r)) _batchListFilteredItems.push({ r, idx });
    });
    _batchListRenderedCount = 0;
    controls.list.innerHTML = "";
    appendNextBatchListChunk(BATCH_LIST_PAGE_SIZE);
    syncQuickSearchFeedback(_batchListFilteredItems.length);
  }

  function renderBatchList() {
    if (!controls.list) return;
    renderVisibleBatchListChunks();
    applyListViewMode(state.listViewMode, { persist: false });
    refreshAllBatchPhotoSlots();
  }

  // 匯出帶座標與導航連結的 Excel
  
  // ==========================================
  // 批次電表專屬相片管理、A4橫式拍照報表與ZIP打包模組
  // ==========================================

  // --- 1. 下載標準 6 欄位公版 Excel 範本 ---
  async function downloadStandardTemplate() {
    try {
      const templateData = [
        ["電號", "用電地址", "圖號座標", "土木設備"],
        ["10-40-0167-11-6", "台南市新化區中正路847號", "Q1096EE09", "尖峰4右1"],
        ["10-40-0168-70-7", "台南市新化區永就911號", "Q0801DC02", "新化高分87右5左10"]
      ];
      
      const tsvText = templateData.map(r => r.join("\t")).join("\n");
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(tsvText);
        }
      } catch {}

      try {
        await ensureXLSX();
        const ws = XLSX.utils.aoa_to_sheet(templateData);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "批次電表公版範本");
        XLSX.writeFile(wb, "批次電表_公版標準範本.xlsx");
        showToast("📥 公版 Excel 範本下載成功，已同時複製標準格式至剪貼簿！");
      } catch (err) {
        const blob = new Blob(["\uFEFF" + templateData.map(r => r.join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "批次電表_公版標準範本.csv";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        showToast("📥 公版 CSV 範本下載成功，已同時複製標準格式至剪貼簿！");
      }
    } catch (e) {
      showToast("下載範本失敗：" + e.message, "error");
    }
  }

  // --- 2. 現場拍照、防偽浮水印與縮圖管理 ---
  let _activePhotoTarget = null;
  let _cameraInputEl = null;
  let _galleryInputEl = null;

  function ensureCameraInput() {
    if (_cameraInputEl && document.body.contains(_cameraInputEl)) return _cameraInputEl;
    let input = document.getElementById("batchCameraInput");
    if (!input) {
      input = document.createElement("input");
      input.type = "file";
      input.id = "batchCameraInput";
      input.accept = "image/*";
      input.capture = "environment";
      input.style.display = "none";
      document.body.appendChild(input);
    }
    input.onchange = handleCameraPhotoCaptured;
    _cameraInputEl = input;
    return input;
  }

  function ensureGalleryInput() {
    if (_galleryInputEl && document.body.contains(_galleryInputEl)) return _galleryInputEl;
    let input = document.getElementById("batchGalleryInput");
    if (!input) {
      input = document.createElement("input");
      input.type = "file";
      input.id = "batchGalleryInput";
      input.accept = "image/*";
      input.multiple = true;
      input.style.display = "none";
      document.body.appendChild(input);
    }
    input.onchange = handleCameraPhotoCaptured;
    _galleryInputEl = input;
    return input;
  }

  function buildBatchPhotoActionsHtml(r) {
    const safeUid = escapeHtml(r.uid);
    return `
      <div class="batch-card-photo-actions" data-photo-uid="${safeUid}">
        <div class="batch-photo-btn-row">
          <button type="button" class="batch-photo-btn batch-photo-add-btn" id="photo_btn_${safeUid}" onclick="event.stopPropagation(); window.__triggerBatchPhoto('${safeUid}');" title="現場拍照（支援多張連拍）">
            📷 拍照
          </button>
          <button type="button" class="batch-photo-btn batch-photo-gallery-btn" onclick="event.stopPropagation(); window.__triggerBatchGallery('${safeUid}');" title="從手機或電腦相簿選取相片（支援多選，自動讀取原拍攝日期）">
            🖼️ 相簿
          </button>
        </div>
        <div class="batch-photo-thumbs-grid" id="photo_thumbs_${safeUid}" style="display:none;"></div>
      </div>
    `;
  }

  window.__triggerBatchPhoto = function(uid, type = "auto") {
    if (!window.BatchPhotoDB) {
      showToast("批次相片資料庫模組載入中，請稍候重試", "error");
      return;
    }
    _activePhotoTarget = { uid, type: type || "auto", source: "camera" };
    const input = ensureCameraInput();
    input.value = "";
    input.click();
  };

  window.__triggerBatchGallery = function(uid, type = "auto") {
    if (!window.BatchPhotoDB) {
      showToast("批次相片資料庫模組載入中，請稍候重試", "error");
      return;
    }
    _activePhotoTarget = { uid, type: type || "auto", source: "gallery" };
    const input = ensureGalleryInput();
    input.value = "";
    input.click();
  };

  async function handleCameraPhotoCaptured(e) {
    const files = Array.from(e.target.files || []).filter(Boolean);
    if (!files.length || !_activePhotoTarget) return;
    const { uid, type, source } = _activePhotoTarget;
    const record = state.records.find(r => r.uid === uid);
    if (!record) return;

    showToast(
      files.length > 1
        ? `🖼️ 正在匯入 ${files.length} 張相片並壓印浮水印...`
        : (source === "gallery" ? "🖼️ 正在匯入相片並壓印浮水印..." : "📷 正在壓印防偽浮水印與儲存照片..."),
      "dup"
    );

    let gpsStr = "";
    if (source !== "gallery" && navigator.geolocation) {
      try {
        const pos = await new Promise((res) => {
          const t = setTimeout(() => res(null), 3000);
          navigator.geolocation.getCurrentPosition(
            (p) => { clearTimeout(t); res(p); },
            () => { clearTimeout(t); res(null); },
            { enableHighAccuracy: true, timeout: 3000, maximumAge: 10000 }
          );
        });
        if (pos && pos.coords) {
          gpsStr = `${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}`;
        }
      } catch {}
    }
    if (!gpsStr && Number.isFinite(record.lat) && Number.isFinite(record.lng)) {
      gpsStr = `${record.lat.toFixed(6)}, ${record.lng.toFixed(6)}`;
    }

    try {
      let successCount = 0;
      for (const file of files) {
        const captured = window.BatchPhotoDB?.extractPhotoCaptureDate
          ? await window.BatchPhotoDB.extractPhotoCaptureDate(file)
          : null;
        const meta = {
          custNo: record.custNo,
          addr: record.addr,
          code: record.code,
          pole: record.pole,
          gps: gpsStr,
          type,
          skipAutoRefresh: true
        };
        if (captured) {
          meta.createdAt = captured.createdAt;
          meta.timeStr = captured.timeStr;
        }
        await window.BatchPhotoDB.savePhoto(uid, record.custNo, type, file, meta);
        successCount += 1;
      }
      const savedList = await window.BatchPhotoDB.getPhotoListForUid(uid);
      const rec = state.records.find(r => r.uid === uid);
      if (rec) {
        releaseEditingHold(uid);
        rec._keepVisibleWhileEditing = Boolean(state.hideInspected !== false);
        rec._photoCount = savedList.length;
        updateRecordMarkerLabel(rec);
        // 智慧判斷：拍照或相簿補傳即代表已現場查驗，自動標記為已跑，同時保留目前操作中的標籤與卡片以利續拍或刪照
        setRecordInspectedState(rec, true);
      }
      if (rec && rec._keepVisibleWhileEditing) {
        showToast(successCount > 1
          ? `✅ 已匯入 ${successCount} 張相片並標記已跑！暫保留顯示供續傳或刪照，關閉彈窗或點擊「完成隱藏」後自動收合`
          : "✅ 已儲存相片並標記已跑！暫保留顯示供續拍或刪照，關閉彈窗或點擊「完成隱藏」後自動收合");
      } else {
        showToast(successCount > 1
          ? `✅ 已成功從相簿匯入 ${successCount} 張相片！`
          : "✅ 現場相片已安全儲存！");
      }
      await refreshBatchPhotoSlotsForUid(uid);
    } catch (err) {
      console.error("照片儲存失敗：", err);
      showToast("照片儲存失敗：" + err.message, "error");
    }
  }

  function setRecordInspectedState(record, isInspected) {
    if (!record) return;
    record.inspected = Boolean(isInspected);
    if (record.inspected) {
      record.notFound = false;
      record.notFoundNote = "";
    } else {
      record._keepVisibleWhileEditing = false;
    }
    record.inspectDate = record.inspected ? (record.inspectDate || new Date().toLocaleString("zh-TW")) : "";

    if (state.isReadOnlyShare) {
      saveGuestInspectedState();
    } else {
      try {
        localStorage.setItem("tp_batch_meter_bookmarks_v1", JSON.stringify(getCleanRecords()));
      } catch (e) {}
    }

    // O(1) 局部精準操作：絕不重繪全體列表與地圖
    updateCardInspectedUI(record);
    updateMarkerInspectedUI(record);
    updatePopupInspectedUI(record);
    updateRecordMarkerLabel(record);
    updateSummaryBadges();
    updatePhotoFilterUI();
  }

  function setRecordNotFoundState(record, isNotFound, note = "") {
    if (!record) return;
    record.notFound = Boolean(isNotFound);
    record.notFoundNote = record.notFound ? String(note || "").trim().slice(0, 60) : "";
    if (record.notFound) {
      record.inspected = false;
      record._keepVisibleWhileEditing = false;
      record.inspectDate = "";
    }

    if (state.isReadOnlyShare) {
      saveGuestInspectedState();
    } else {
      try {
        localStorage.setItem("tp_batch_meter_bookmarks_v1", JSON.stringify(getCleanRecords()));
      } catch (e) {}
    }

    updateCardInspectedUI(record);
    updateMarkerInspectedUI(record);
    updatePopupInspectedUI(record);
    updateRecordMarkerLabel(record);
    updateSummaryBadges();
    updatePhotoFilterUI();
  }

  function promptToggleRecordNotFound(uid) {
    const record = state.records.find(r => r.uid === uid);
    if (!record) return;
    const curNote = record.notFound ? String(record.notFoundNote || "").trim() : "";
    const targetDesc = `#${record.seqNo} ${record.addr || record.code || formatCustNo(record.custNo)}`;

    if (window.GlobalModal && window.GlobalModal.show) {
      const wasNotFound = Boolean(record.notFound);
      const modalOpts = {
        title: wasNotFound ? "❓ 編輯「找不到」備註" : "❓ 標記為「找不到」",
        content: `
          <div style="font-size:13px;line-height:1.5;color:#334155;">
            <div style="margin-bottom:8px;color:#475569;font-weight:700;">${escapeHtml(targetDesc)}</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
              <button type="button" id="bmNfPresetMeterReader" class="bm-nf-preset-chip${curNote === "待問抄表員" ? " is-selected" : ""}" onclick="event.preventDefault(); const inp=document.getElementById('bmNotFoundNoteInput'); if(!inp)return; const same=inp.value.trim()==='待問抄表員'; inp.value=same?'':'待問抄表員'; this.classList.toggle('is-selected', !same); inp.focus();">📋 待問抄表員</button>
            </div>
            <input id="bmNotFoundNoteInput" type="text" maxlength="60" placeholder="自訂文字（可留空，或點上方「待問抄表員」）" value="${escapeHtml(curNote)}" oninput="const c=document.getElementById('bmNfPresetMeterReader'); if(c) c.classList.toggle('is-selected', this.value.trim()==='待問抄表員');"
              style="width:100%;margin-top:4px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;box-sizing:border-box;" />
            <div style="margin-top:6px;font-size:11px;color:#64748b;">※ 標記「找不到」時會留在畫面上提醒（不會跟已跑一起隱藏）。</div>
          </div>
        `,
        type: "confirm",
        confirmText: wasNotFound ? "💾 儲存備註" : "❓ 確認標記找不到",
        cancelText: "取消",
        onConfirm: () => {
          const noteVal = (document.getElementById("bmNotFoundNoteInput")?.value || "").trim().slice(0, 60);
          setRecordNotFoundState(record, true, noteVal);
          showToast(`❓ 已標記 #${record.seqNo} 找不到${noteVal ? `（${noteVal}）` : ""}`);
        },
        onCancel: () => {}
      };
      if (wasNotFound) {
        modalOpts.discardText = "↩ 取消找不到標記";
        modalOpts.onDiscard = () => {
          setRecordNotFoundState(record, false, "");
          showToast(`✓ 已取消 #${record.seqNo} 找不到標記`);
        };
      }
      window.GlobalModal.show(modalOpts);
      return;
    }

    const ans = window.prompt(
      `${targetDesc}\n輸入找不到備註（可直接輸入「待問抄表員」或自訂文字；留空清除）：`,
      curNote || "待問抄表員"
    );
    if (ans === null) return;
    const trimmed = ans.trim();
    if (!trimmed && record.notFound) {
      setRecordNotFoundState(record, false, "");
      showToast(`✓ 已取消 #${record.seqNo} 找不到標記`);
    } else {
      setRecordNotFoundState(record, true, trimmed);
      showToast(`❓ 已標記 #${record.seqNo} 找不到${trimmed ? `（${trimmed}）` : ""}`);
    }
  }

  const _batchThumbUrlsByUid = new Map();
  let _lightboxPreviewUrl = null;
  let _lightboxCurrentBlob = null;
  let _lightboxCurrentFileName = "";
  let _lightboxRenderSeq = 0;
  let _lightboxState = { list: [], idx: 0, record: null };
  let _batchLbZoom = 1;
  let _batchLbPanX = 0;
  let _batchLbPanY = 0;
  let _batchLbDragging = false;
  let _batchLbDidDrag = false;
  let _batchLbDragStartX = 0;
  let _batchLbDragStartY = 0;
  let _batchLbDragBasePanX = 0;
  let _batchLbDragBasePanY = 0;
  let _batchLbPinchStartDist = 0;
  let _batchLbPinchStartZoom = 1;

  function applyBatchLightboxTransform() {
    const modal = document.getElementById("batchPhotoLightboxModal");
    if (!modal) return;
    const imgEl = modal.querySelector("#batchPhotoLightboxImg");
    const resetBtn = modal.querySelector("#batchPhotoZoomResetBtn");
    if (_batchLbZoom <= 1.01) {
      _batchLbZoom = 1;
      _batchLbPanX = 0;
      _batchLbPanY = 0;
    }
    if (imgEl) {
      const parts = [];
      if (_batchLbPanX || _batchLbPanY) parts.push(`translate(${_batchLbPanX.toFixed(1)}px, ${_batchLbPanY.toFixed(1)}px)`);
      if (_batchLbZoom !== 1) parts.push(`scale(${_batchLbZoom.toFixed(3)})`);
      imgEl.style.transform = parts.join(" ");
      imgEl.style.cursor = _batchLbDragging ? "grabbing" : (_batchLbZoom > 1.01 ? "grab" : "zoom-in");
    }
    if (resetBtn) {
      resetBtn.textContent = `${Math.round(_batchLbZoom * 100)}%`;
    }
  }

  function resetBatchLightboxZoom() {
    _batchLbZoom = 1;
    _batchLbPanX = 0;
    _batchLbPanY = 0;
    _batchLbDragging = false;
    _batchLbDidDrag = false;
    applyBatchLightboxTransform();
  }

  function setBatchLightboxZoom(nextZoom, clientX, clientY) {
    const clamped = Math.max(1, Math.min(6, nextZoom));
    const prev = _batchLbZoom;
    if (Math.abs(clamped - prev) < 0.001) return;
    if (clamped <= 1.01) {
      _batchLbZoom = 1;
      _batchLbPanX = 0;
      _batchLbPanY = 0;
    } else {
      const imgEl = document.getElementById("batchPhotoLightboxImg");
      if (imgEl && Number.isFinite(clientX) && Number.isFinite(clientY)) {
        const rect = imgEl.getBoundingClientRect();
        const curCx = rect.left + rect.width / 2;
        const curCy = rect.top + rect.height / 2;
        const k = clamped / prev;
        _batchLbPanX += (1 - k) * (clientX - curCx);
        _batchLbPanY += (1 - k) * (clientY - curCy);
      }
      _batchLbZoom = clamped;
    }
    applyBatchLightboxTransform();
  }

  function normalizeWatermarkMode(mode) {
    return (mode === "extend" || mode === "off" || mode === "overlay") ? mode : "overlay";
  }

  function updateWatermarkModeUI() {
    const mode = normalizeWatermarkMode(state.watermarkMode);
    state.watermarkMode = mode;
    if (Array.isArray(controls.watermarkModeBtns)) {
      controls.watermarkModeBtns.forEach((btn) => {
        const active = btn.dataset.wmMode === mode;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
    }
    const advWmLabel = document.getElementById("batchAdvWmLabel");
    if (advWmLabel) {
      const labelMap = { overlay: "浮水印：內嵌底部", extend: "浮水印：底部延伸", off: "浮水印：關閉" };
      advWmLabel.textContent = labelMap[mode] || "浮水印：內嵌底部";
    }
  }

  async function refreshBatchPhotoSlotsForUid(uid) {
    if (!window.BatchPhotoDB) return;
    try {
      const photos = await window.BatchPhotoDB.getPhotoListForUid(uid);
      _batchPhotosByUidCache.set(uid, photos);
      updateSlotUI(uid, photos);

      // 智慧連動判定：僅於「有拍照」自動標記已跑，或「原本有照片 (>0張) → 刪光變 0 張」時才回復未跑；手動標記的已跑（原本即 0 張）絕不誤洗！
      const photoCount = photos.length;
      const todayKey = getTodayLocalDateKey();
      const rec = state.records.find(r => r.uid === uid);
      if (rec) {
        const prevPhotoCount = Number(rec._photoCount) || 0;
        rec._photoCount = photoCount;
        rec._hasTodayPhoto = photos.some(p => getBatchPhotoDateKey(p) === todayKey);
        rec._photoBytes = photos.reduce((s, p) => s + (Number(p?.size || p?.blob?.size) || 0), 0);
        updateRecordMarkerLabel(rec);
        if (photoCount > 0 && !rec.inspected) {
          setRecordInspectedState(rec, true);
        } else if (prevPhotoCount > 0 && photoCount === 0 && rec.inspected) {
          setRecordInspectedState(rec, false);
        } else {
          updateCardInspectedUI(rec);
          updateMarkerInspectedUI(rec);
          updatePopupInspectedUI(rec);
        }
      }
      updatePhotoFilterUI();
      updateBatchPhotoStorageStat();
    } catch (e) {
      console.warn("更新相片槽失敗：", e);
    }
  }

  window.__refreshBatchPhotoSlots = refreshBatchPhotoSlotsForUid;
  window.__refreshAllBatchPhotoSlots = async function() {
    for (const r of state.records) {
      await refreshBatchPhotoSlotsForUid(r.uid);
    }
    await refreshAllBatchPhotoSlots();
  };

  function updateRecordMarkerLabel(record) {
    if (!record || !record.marker) return;
    try {
      const group = record.marker._batchClusterGroup || [{ r: record }];
      const activeItems = getActiveClusterItems(record.marker);
      const targetItems = activeItems.length ? activeItems : group;
      const dominantDistrict = typeof state._dominantDistrict === "string"
        ? state._dominantDistrict
        : getBatchDominantDistrict(state.records);
      const labelHtml = buildBatchMarkerLabelHtml(targetItems, dominantDistrict);
      record.marker._batchLabelHtml = labelHtml;
      record.marker._batchLabelAppliedKey = targetItems.map(item => item.r.seqNo).join(",");
      if (record.marker.getTooltip()) {
        record.marker.setTooltipContent(labelHtml);
        const isClusterAllDone = group.every(item => item.r.inspected);
        applyBatchMarkerDoneClass(record.marker, isClusterAllDone, true);
      }
    } catch (e) {}
  }

  function updateSlotUI(uid, photoList) {
    const photos = Array.isArray(photoList) ? photoList : [];
    const btns = document.querySelectorAll(`[id="photo_btn_${uid}"]`);
    const grids = document.querySelectorAll(`[id="photo_thumbs_${uid}"]`);

    const prevUrls = _batchThumbUrlsByUid.get(uid) || [];
    prevUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch {} });

    if (photos.length > 0) {
      const nextUrls = [];
      const thumbsHtml = photos.map((photo, idx) => {
        const url = photo?.blob ? URL.createObjectURL(photo.blob) : "";
        if (url) nextUrls.push(url);
        const safeUid = escapeHtml(uid);
        const safePhotoId = escapeHtml(photo.id);
        const isSolo = Boolean(photo.soloPage || photo.meta?.soloPage);
        const soloBadge = isSolo ? `<span class="batch-photo-solo-badge" title="A4 報表獨佔滿版一頁">滿版</span>` : "";
        return `
          <div class="batch-photo-thumb-wrap" onclick="event.stopPropagation(); window.__previewBatchPhoto('${safeUid}', '${safePhotoId}');" title="第 ${idx + 1} 張（點擊放大預覽、調順序或設滿版）">
            <span class="batch-photo-thumb-badge">#${idx + 1}</span>
            ${soloBadge}
            <img class="batch-photo-thumb-img" src="${url}" alt="照片${idx + 1}" />
            <button type="button" class="batch-photo-thumb-del" onclick="event.stopPropagation(); window.__deleteBatchPhoto('${safeUid}', '${safePhotoId}');" title="刪除此相片">×</button>
          </div>
        `;
      }).join("");
      _batchThumbUrlsByUid.set(uid, nextUrls);

      btns.forEach(b => {
        b.classList.add("has-photo");
        b.innerHTML = `📷 ＋拍照 (${photos.length} 張)`;
      });
      document.querySelectorAll(`.batch-compact-act-btn.is-photo[data-compact-photo-uid="${uid}"]`).forEach(cb => {
        cb.classList.add("has-photos");
        cb.textContent = `📷${photos.length}`;
      });
      grids.forEach(g => {
        g.style.display = "grid";
        g.innerHTML = thumbsHtml;
      });
    } else {
      _batchThumbUrlsByUid.delete(uid);
      btns.forEach(b => {
        b.classList.remove("has-photo");
        b.innerHTML = "📷 拍照";
      });
      document.querySelectorAll(`.batch-compact-act-btn.is-photo[data-compact-photo-uid="${uid}"]`).forEach(cb => {
        cb.classList.remove("has-photos");
        cb.textContent = "📷";
      });
      grids.forEach(g => {
        g.style.display = "none";
        g.innerHTML = "";
      });
    }
  }

  async function refreshAllBatchPhotoSlots() {
    if (!window.BatchPhotoDB) return;
    try {
      const allPhotos = await window.BatchPhotoDB.getAllPhotos();
      const todayKey = getTodayLocalDateKey();
      state.records.forEach(r => { r._photoCount = 0; r._hasTodayPhoto = false; r._photoBytes = 0; });
      const validUids = new Set(state.records.map(r => r.uid));
      const photosByUid = new Map();
      let orphanCount = 0;
      let orphanBytes = 0;
      allPhotos.forEach(p => {
        const pUid = window.BatchPhotoDB.resolveUid(p);
        if (validUids.has(pUid)) {
          if (!photosByUid.has(pUid)) photosByUid.set(pUid, []);
          photosByUid.get(pUid).push(p);
        } else if (!state.isReadOnlyShare && pUid && !pUid.startsWith("share_")) {
          orphanCount++;
          orphanBytes += Number(p?.size || p?.blob?.size) || 0;
        }
      });
      state.orphanPhotoCount = state.isReadOnlyShare ? 0 : orphanCount;
      state.orphanPhotoBytes = state.isReadOnlyShare ? 0 : orphanBytes;

      const mountedUids = new Set();
      controls.list?.querySelectorAll(".v2-batch-item[data-meter-uid]").forEach(el => {
        if (el.dataset.meterUid) mountedUids.add(el.dataset.meterUid);
      });
      document.querySelectorAll(".batch-popup-card [data-photo-uid]").forEach(el => {
        if (el.dataset.photoUid) mountedUids.add(el.dataset.photoUid);
      });
      _batchPhotosByUidCache = new Map();
      state.records.forEach(r => {
        const list = window.BatchPhotoDB.sortPhotos(photosByUid.get(r.uid) || []);
        _batchPhotosByUidCache.set(r.uid, list);
        r._photoCount = list.length;
        r._hasTodayPhoto = list.some(p => getBatchPhotoDateKey(p) === todayKey);
        r._photoBytes = list.reduce((s, p) => s + (Number(p?.size || p?.blob?.size) || 0), 0);
        if (mountedUids.has(r.uid)) updateSlotUI(r.uid, list);
      });
      updatePhotoFilterUI();
      applyBatchCardVisibility();
      updateBatchViewportCulling();
      updateBatchPhotoStorageStat();
    } catch (e) {
      console.warn("批量刷新照片失敗：", e);
    }
  }

  async function renderBatchLightboxFrame() {
    const modal = document.getElementById("batchPhotoLightboxModal");
    if (!modal || !_lightboxState.list.length) return;
    resetBatchLightboxZoom();
    _lightboxCurrentBlob = null;
    _lightboxCurrentFileName = "";
    const total = _lightboxState.list.length;
    const idx = ((_lightboxState.idx % total) + total) % total;
    _lightboxState.idx = idx;
    const photo = _lightboxState.list[idx];
    const seq = ++_lightboxRenderSeq;

    const navBar = modal.querySelector("#batchPhotoLightboxNav");
    const counterEl = modal.querySelector("#batchPhotoLightboxCounter");
    const toolsBar = modal.querySelector("#batchPhotoLightboxTools");
    const movePrevBtn = modal.querySelector("#batchPhotoMovePrevBtn");
    const moveNextBtn = modal.querySelector("#batchPhotoMoveNextBtn");
    const soloBtn = modal.querySelector("#batchPhotoSoloToggleBtn");
    if (navBar) navBar.style.display = total > 1 ? "flex" : "none";
    if (counterEl) counterEl.textContent = `第 ${idx + 1} / ${total} 張`;
    if (toolsBar) toolsBar.style.display = "flex";
    if (movePrevBtn) {
      movePrevBtn.style.display = "";
      movePrevBtn.disabled = idx <= 0;
    }
    if (moveNextBtn) {
      moveNextBtn.style.display = "";
      moveNextBtn.disabled = idx >= total - 1;
    }
    if (soloBtn) {
      soloBtn.style.display = "";
      const isSolo = Boolean(photo.soloPage || photo.meta?.soloPage);
      soloBtn.classList.toggle("is-active", isSolo);
      soloBtn.setAttribute("aria-pressed", String(isSolo));
      soloBtn.textContent = isSolo ? "✓ 已設獨佔滿版" : "🖼️ 獨佔滿版";
    }

    let displayBlob = photo.blob;
    const rec = _lightboxState.record || state.records.find(r => r.uid === (photo.uid || window.BatchPhotoDB?.resolveUid(photo))) || null;
    try {
      const rendered = window.BatchPhotoDB?.renderPhotoVariant ? await window.BatchPhotoDB.renderPhotoVariant(photo, {
        watermarkMode: state.watermarkMode,
        recordMeta: rec
      }) : null;
      if (rendered && rendered.blob) displayBlob = rendered.blob;
    } catch (e) {
      console.warn("預覽浮水印合成失敗，改顯示原始圖：", e);
    }
    if (seq !== _lightboxRenderSeq) return;

    _lightboxCurrentBlob = displayBlob;
    const recSeq = rec?.seqNo ? String(rec.seqNo).replace(/[\\/:*?"<>|#]/g, "_") : "";
    const formattedCust = (formatCustNo(rec?.custNo || photo.custNo || "photo") || "photo").replace(/[\\/:*?"<>|#]/g, "_");
    const cleanAddr = (rec?.addr || rec?.code || "").replace(/[\\/:*?"<>|#]/g, "_").trim();
    const photoNum = String(idx + 1).padStart(2, "0");
    _lightboxCurrentFileName = `${recSeq ? recSeq + "_" : ""}${formattedCust}_${photoNum}${cleanAddr ? "_" + cleanAddr : ""}.jpg`;

    if (_lightboxPreviewUrl) {
      try { URL.revokeObjectURL(_lightboxPreviewUrl); } catch {}
      _lightboxPreviewUrl = null;
    }
    _lightboxPreviewUrl = URL.createObjectURL(displayBlob);
    const imgEl = modal.querySelector("#batchPhotoLightboxImg");
    if (imgEl) imgEl.src = _lightboxPreviewUrl;
    resetBatchLightboxZoom();
  }

  window.__previewBatchPhoto = async function(uid, idOrType) {
    if (!window.BatchPhotoDB) return;
    const rec = state.records.find(r => r.uid === uid) || null;
    const list = await window.BatchPhotoDB.getPhotoListForUid(uid);
    let idx = list.findIndex(p => p.id === idOrType || p.type === idOrType);
    if (idx < 0) {
      const single = await window.BatchPhotoDB.getPhoto(uid, idOrType);
      if (!single || !single.blob) {
        showToast("找不到此照片檔案", "error");
        return;
      }
      _lightboxState = { list: [single], idx: 0, record: rec };
    } else {
      _lightboxState = { list, idx, record: rec };
    }

    let modal = document.getElementById("batchPhotoLightboxModal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "batchPhotoLightboxModal";
      modal.className = "batch-photo-lightbox";
      const closeBatchLightbox = () => {
        modal.style.display = "none";
        resetBatchLightboxZoom();
        _lightboxCurrentBlob = null;
        _lightboxCurrentFileName = "";
        if (_lightboxPreviewUrl) {
          try { URL.revokeObjectURL(_lightboxPreviewUrl); } catch {}
          _lightboxPreviewUrl = null;
        }
      };
      modal.onclick = (e) => {
        if (_batchLbDidDrag) {
          _batchLbDidDrag = false;
          return;
        }
        const stageEl = modal.querySelector("#batchPhotoLightboxStage");
        if (e.target === modal || e.target === stageEl || e.target.classList.contains("batch-photo-lightbox-close")) {
          closeBatchLightbox();
        }
      };
      modal.innerHTML = `
        <div class="batch-photo-lightbox-stage" id="batchPhotoLightboxStage">
          <img class="batch-photo-lightbox-img" id="batchPhotoLightboxImg" src="" alt="放大照片" draggable="false" />
        </div>
        <div class="batch-photo-lightbox-zoom-row">
          <button type="button" class="batch-photo-lightbox-zoom-btn" id="batchPhotoZoomOutBtn" title="縮小 (-)">－</button>
          <button type="button" class="batch-photo-lightbox-zoom-btn" id="batchPhotoZoomResetBtn" title="重設縮放 100% (0)">100%</button>
          <button type="button" class="batch-photo-lightbox-zoom-btn" id="batchPhotoZoomInBtn" title="放大 (+)；可用滑鼠滾輪或雙指縮放、拖曳平移">＋</button>
        </div>
        <div class="batch-photo-lightbox-nav" id="batchPhotoLightboxNav" style="display:none;">
          <button type="button" class="batch-photo-lightbox-nav-btn" id="batchPhotoLightboxPrev">◀ 上一張</button>
          <span class="batch-photo-lightbox-counter" id="batchPhotoLightboxCounter"></span>
          <button type="button" class="batch-photo-lightbox-nav-btn" id="batchPhotoLightboxNext">下一張 ▶</button>
        </div>
        <div class="batch-photo-lightbox-tools" id="batchPhotoLightboxTools">
          <button type="button" class="batch-photo-lightbox-tool-btn" id="batchPhotoMovePrevBtn" title="將此照片順序往前調一格">◀ 前移</button>
          <button type="button" class="batch-photo-lightbox-tool-btn" id="batchPhotoMoveNextBtn" title="將此照片順序往後調一格">後移 ▶</button>
          <button type="button" class="batch-photo-lightbox-tool-btn is-solo" id="batchPhotoSoloToggleBtn" aria-pressed="false" title="在 A4 巡查報告中將此照片獨立印為滿版一頁">🖼️ 獨佔滿版</button>
          <button type="button" class="batch-photo-lightbox-tool-btn is-share" id="batchPhotoShareBtn" title="分享此相片（手機叫出系統分享，電腦直接下載 JPG）">📤 分享</button>
        </div>
        <button type="button" class="batch-photo-lightbox-close">✕ 關閉預覽</button>
      `;
      document.body.appendChild(modal);

      const stageEl = modal.querySelector("#batchPhotoLightboxStage");
      const imgEl = modal.querySelector("#batchPhotoLightboxImg");

      modal.querySelector("#batchPhotoZoomInBtn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        setBatchLightboxZoom(_batchLbZoom * 1.35);
      });
      modal.querySelector("#batchPhotoZoomOutBtn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        setBatchLightboxZoom(_batchLbZoom / 1.35);
      });
      modal.querySelector("#batchPhotoZoomResetBtn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        resetBatchLightboxZoom();
      });

      stageEl?.addEventListener("wheel", (e) => {
        if (modal.style.display !== "flex") return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.18 : (1 / 1.18);
        setBatchLightboxZoom(_batchLbZoom * factor, e.clientX, e.clientY);
      }, { passive: false });

      imgEl?.addEventListener("dblclick", (e) => {
        if (modal.style.display !== "flex") return;
        e.preventDefault();
        e.stopPropagation();
        setBatchLightboxZoom(_batchLbZoom > 1.05 ? 1 : 2.5, e.clientX, e.clientY);
      });

      imgEl?.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || _batchLbZoom <= 1.01) return;
        e.preventDefault();
        _batchLbDragging = true;
        _batchLbDidDrag = false;
        _batchLbDragStartX = e.clientX;
        _batchLbDragStartY = e.clientY;
        _batchLbDragBasePanX = _batchLbPanX;
        _batchLbDragBasePanY = _batchLbPanY;
        applyBatchLightboxTransform();
      });
      window.addEventListener("mousemove", (e) => {
        if (!_batchLbDragging) return;
        const dx = e.clientX - _batchLbDragStartX;
        const dy = e.clientY - _batchLbDragStartY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) _batchLbDidDrag = true;
        _batchLbPanX = _batchLbDragBasePanX + dx;
        _batchLbPanY = _batchLbDragBasePanY + dy;
        applyBatchLightboxTransform();
      });
      window.addEventListener("mouseup", () => {
        if (!_batchLbDragging) return;
        _batchLbDragging = false;
        applyBatchLightboxTransform();
        if (_batchLbDidDrag) setTimeout(() => { _batchLbDidDrag = false; }, 40);
      });

      // 手機雙指縮放與單指拖曳平移
      stageEl?.addEventListener("touchstart", (e) => {
        if (modal.style.display !== "flex") return;
        if (e.touches.length === 2) {
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          _batchLbPinchStartDist = Math.hypot(dx, dy) || 1;
          _batchLbPinchStartZoom = _batchLbZoom;
          _batchLbDragging = false;
        } else if (e.touches.length === 1 && _batchLbZoom > 1.01) {
          _batchLbDragging = true;
          _batchLbDidDrag = false;
          _batchLbDragStartX = e.touches[0].clientX;
          _batchLbDragStartY = e.touches[0].clientY;
          _batchLbDragBasePanX = _batchLbPanX;
          _batchLbDragBasePanY = _batchLbPanY;
        }
      }, { passive: true });
      stageEl?.addEventListener("touchmove", (e) => {
        if (modal.style.display !== "flex") return;
        if (e.touches.length === 2) {
          e.preventDefault();
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          const dist = Math.hypot(dx, dy);
          const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
          const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
          setBatchLightboxZoom(_batchLbPinchStartZoom * (dist / _batchLbPinchStartDist), cx, cy);
        } else if (e.touches.length === 1 && _batchLbDragging && _batchLbZoom > 1.01) {
          e.preventDefault();
          const dx = e.touches[0].clientX - _batchLbDragStartX;
          const dy = e.touches[0].clientY - _batchLbDragStartY;
          if (Math.abs(dx) > 3 || Math.abs(dy) > 3) _batchLbDidDrag = true;
          _batchLbPanX = _batchLbDragBasePanX + dx;
          _batchLbPanY = _batchLbDragBasePanY + dy;
          applyBatchLightboxTransform();
        }
      }, { passive: false });
      stageEl?.addEventListener("touchend", () => {
        _batchLbDragging = false;
      });

      document.addEventListener("keydown", (e) => {
        if (modal.style.display !== "flex") return;
        if (e.key === "Escape") {
          e.stopPropagation();
          closeBatchLightbox();
        } else if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          setBatchLightboxZoom(_batchLbZoom * 1.25);
        } else if (e.key === "-" || e.key === "_") {
          e.preventDefault();
          setBatchLightboxZoom(_batchLbZoom / 1.25);
        } else if (e.key === "0") {
          e.preventDefault();
          resetBatchLightboxZoom();
        } else if (e.key === "ArrowLeft" && _lightboxState.list.length > 1) {
          _lightboxState.idx -= 1;
          renderBatchLightboxFrame();
        } else if (e.key === "ArrowRight" && _lightboxState.list.length > 1) {
          _lightboxState.idx += 1;
          renderBatchLightboxFrame();
        }
      }, true);
      modal.querySelector("#batchPhotoLightboxPrev")?.addEventListener("click", (e) => {
        e.stopPropagation();
        _lightboxState.idx -= 1;
        renderBatchLightboxFrame();
      });
      modal.querySelector("#batchPhotoLightboxNext")?.addEventListener("click", (e) => {
        e.stopPropagation();
        _lightboxState.idx += 1;
        renderBatchLightboxFrame();
      });
      const moveCurrentPhoto = async (delta) => {
        if (!_lightboxState.list.length) return;
        const curIdx = _lightboxState.idx;
        const targetIdx = curIdx + delta;
        if (targetIdx < 0 || targetIdx >= _lightboxState.list.length) return;
        const curList = [..._lightboxState.list];
        const [moved] = curList.splice(curIdx, 1);
        curList.splice(targetIdx, 0, moved);
        const uidVal = moved.uid || window.BatchPhotoDB.resolveUid(moved);
        const orderedIds = curList.map(p => p.id);
        const updatedList = await window.BatchPhotoDB.reorderPhotos(uidVal, orderedIds);
        _lightboxState.list = updatedList;
        _lightboxState.idx = targetIdx;
        await renderBatchLightboxFrame();
        showToast(`已調整照片順序為 #${targetIdx + 1}`);
      };
      modal.querySelector("#batchPhotoMovePrevBtn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        moveCurrentPhoto(-1);
      });
      modal.querySelector("#batchPhotoMoveNextBtn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        moveCurrentPhoto(1);
      });
      modal.querySelector("#batchPhotoSoloToggleBtn")?.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!_lightboxState.list.length) return;
        const photo = _lightboxState.list[_lightboxState.idx];
        if (!photo) return;
        const nextSolo = !Boolean(photo.soloPage || photo.meta?.soloPage);
        const uidVal = photo.uid || window.BatchPhotoDB.resolveUid(photo);
        const updated = await window.BatchPhotoDB.updatePhotoMeta(uidVal, photo.id, { soloPage: nextSolo });
        if (updated) {
          _lightboxState.list[_lightboxState.idx] = updated;
        } else {
          photo.soloPage = nextSolo;
          photo.meta = { ...(photo.meta || {}), soloPage: nextSolo };
        }
        await renderBatchLightboxFrame();
        showToast(nextSolo ? "🖼️ 已設為 A4 報表獨佔滿版一頁" : "已取消獨佔滿版（恢復自動並排）");
      });
      modal.querySelector("#batchPhotoShareBtn")?.addEventListener("click", async (e) => {
        e.stopPropagation();
        e.currentTarget?.blur?.();
        if (!_lightboxCurrentBlob) {
          showToast("相片載入中，請稍候再試", "dup");
          return;
        }
        const filename = _lightboxCurrentFileName || "現場拍照.jpg";
        const mime = _lightboxCurrentBlob.type || "image/jpeg";
        try {
          if (typeof navigator.share === "function" && typeof File === "function") {
            const shareFile = new File([_lightboxCurrentBlob], filename, { type: mime });
            if (typeof navigator.canShare === "function" && navigator.canShare({ files: [shareFile] })) {
              await navigator.share({
                files: [shareFile],
                title: filename
              });
              return;
            }
          }
        } catch (err) {
          if (err && err.name === "AbortError") return;
          console.warn("系統分享失敗，改用直接下載：", err);
        }
        const dlUrl = URL.createObjectURL(_lightboxCurrentBlob);
        const a = document.createElement("a");
        a.href = dlUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => { try { URL.revokeObjectURL(dlUrl); } catch {} }, 1500);
        showToast(`⬇️ 已下載相片：${filename}`);
      });
    }
    renderBatchLightboxFrame();
    modal.style.display = "flex";
  };

  window.__deleteBatchPhoto = async function(uid, idOrType) {
    if (!window.BatchPhotoDB) return;
    if (!confirm("確定要刪除此相片嗎？此動作無法復原。")) return;
    try {
      await window.BatchPhotoDB.deletePhoto(uid, idOrType);
      showToast("已刪除相片");
      await refreshBatchPhotoSlotsForUid(uid);
    } catch (e) {
      showToast("刪除相片失敗：" + e.message, "error");
    }
  };

  // --- 3. 方案 A：A4 橫式滿版 13x18cm (2) 巡查報告輸出 ---
  let _printBlobUrls = [];

  function getTodayLocalDateKey(baseDate = new Date()) {
    if (window.BatchPhotoDB?.getTodayDateKey) return window.BatchPhotoDB.getTodayDateKey(baseDate);
    const d = baseDate instanceof Date ? baseDate : new Date(baseDate);
    if (Number.isNaN(d.getTime())) return getTodayLocalDateKey(new Date());
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function getBatchPhotoDateKey(photo) {
    if (window.BatchPhotoDB?.getPhotoDateKey) return window.BatchPhotoDB.getPhotoDateKey(photo);
    return "unknown";
  }

  function formatDateKeySlash(dateKey) {
    if (!dateKey || dateKey === "unknown") return "";
    return String(dateKey).replace(/-/g, "/");
  }

  function groupBatchPhotosByUid(allPhotos, validUids = null) {
    const photosByUid = new Map();
    const sorter = window.BatchPhotoDB?.sortPhotos || ((arr) => [...(arr || [])]);
    const resolver = window.BatchPhotoDB?.resolveUid || ((p) => String(p?.uid || ""));
    (allPhotos || []).forEach((p) => {
      if (!p || !p.blob) return;
      const pUid = resolver(p);
      if (validUids && !validUids.has(pUid)) return;
      if (!photosByUid.has(pUid)) photosByUid.set(pUid, []);
      photosByUid.get(pUid).push(p);
    });
    photosByUid.forEach((arr, uid) => photosByUid.set(uid, sorter(arr)));
    return photosByUid;
  }

  function collectBatchPhotoDateStats(records, photosByUid) {
    const todayKey = getTodayLocalDateKey();
    const groupMap = new Map();
    let recordsWithPhotos = 0;
    let totalPhotos = 0;

    (records || []).forEach((r) => {
      const list = (photosByUid.get(r.uid) || []).filter(p => p && p.blob);
      if (!list.length) return;
      recordsWithPhotos++;
      totalPhotos += list.length;
      const uidSeenDates = new Set();
      list.forEach((p) => {
        const dk = getBatchPhotoDateKey(p);
        if (!groupMap.has(dk)) {
          groupMap.set(dk, {
            dateKey: dk,
            label: dk === "unknown" ? "未知日期" : dk,
            recordCount: 0,
            photoCount: 0,
            isToday: dk === todayKey
          });
        }
        const entry = groupMap.get(dk);
        entry.photoCount++;
        if (!uidSeenDates.has(dk)) {
          uidSeenDates.add(dk);
          entry.recordCount++;
        }
      });
    });

    const dateGroups = Array.from(groupMap.values()).sort((a, b) => {
      if (a.dateKey === "unknown") return 1;
      if (b.dateKey === "unknown") return -1;
      return b.dateKey.localeCompare(a.dateKey);
    });

    return {
      dateGroups,
      totalRecords: (records || []).length,
      recordsWithPhotos,
      totalPhotos,
      todayKey,
      hasToday: dateGroups.some(g => g.dateKey === todayKey)
    };
  }

  const BATCH_EXPORT_PREFS_LS_KEY = "tp_batch_export_prefs_v1";

  function readBatchExportPrefs() {
    try {
      const parsed = JSON.parse(localStorage.getItem(BATCH_EXPORT_PREFS_LS_KEY) || "{}");
      return {
        sortBy: ["seq", "photo_asc", "photo_desc", "custNo"].includes(parsed.sortBy) ? parsed.sortBy : "seq",
        layoutMode: ["auto", "first_solo", "single"].includes(parsed.layoutMode) ? parsed.layoutMode : "auto",
        paperOrientation: parsed.paperOrientation === "landscape" ? "landscape" : "portrait"
      };
    } catch {
      return { sortBy: "seq", layoutMode: "auto", paperOrientation: "portrait" };
    }
  }

  function saveBatchExportPrefs(prefs) {
    try {
      localStorage.setItem(BATCH_EXPORT_PREFS_LS_KEY, JSON.stringify({
        sortBy: prefs?.sortBy || "seq",
        layoutMode: prefs?.layoutMode || "auto",
        paperOrientation: prefs?.paperOrientation === "landscape" ? "landscape" : "portrait"
      }));
    } catch {}
  }

  function paginateRecordPhotos(photos, layoutMode = "auto") {
    const list = Array.isArray(photos) ? photos : [];
    if (!list.length) return [[]];
    if (layoutMode === "single") {
      return list.map(p => [p]);
    }
    const splitAuto = (items) => {
      const chunks = [];
      let buf = [];
      items.forEach((item) => {
        const isSolo = Boolean(item && typeof item === "object" && (item.soloPage || item.meta?.soloPage));
        if (isSolo) {
          if (buf.length) {
            chunks.push(buf);
            buf = [];
          }
          chunks.push([item]);
        } else {
          buf.push(item);
          if (buf.length >= 2) {
            chunks.push(buf);
            buf = [];
          }
        }
      });
      if (buf.length) chunks.push(buf);
      return chunks;
    };
    if (layoutMode === "first_solo" && list.length >= 3) {
      return [[list[0]], ...splitAuto(list.slice(1))];
    }
    return splitAuto(list);
  }

  function filterBatchExportData(records, photosByUid, scope) {
    const mode = scope?.mode || "all";
    const sortBy = ["seq", "photo_asc", "photo_desc", "custNo"].includes(scope?.sortBy) ? scope.sortBy : "seq";
    const layoutMode = ["auto", "first_solo", "single"].includes(scope?.layoutMode) ? scope.layoutMode : "auto";
    const paperOrientation = scope?.paperOrientation === "landscape" ? "landscape" : "portrait";
    const onlyFiltered = Boolean(scope?.onlyFiltered);
    const dateSet = scope?.dates instanceof Set
      ? scope.dates
      : new Set(Array.isArray(scope?.dates) ? scope.dates : []);
    const baseRecords = onlyFiltered ? (records || []).filter(r => !r.filteredOut) : (records || []);
    const filteredRecords = [];
    const filteredPhotosByUid = new Map();
    let totalPhotos = 0;
    const sorter = window.BatchPhotoDB?.sortPhotos || ((arr) => [...(arr || [])]);

    baseRecords.forEach((r) => {
      const rawList = sorter((photosByUid.get(r.uid) || []).filter(p => p && p.blob));
      let keptPhotos = rawList;
      if (mode === "dates") {
        keptPhotos = rawList.filter(p => dateSet.has(getBatchPhotoDateKey(p)));
        if (!keptPhotos.length) return;
      } else if (mode === "with_photos") {
        if (!keptPhotos.length) return;
      }
      filteredRecords.push(r);
      filteredPhotosByUid.set(r.uid, keptPhotos);
      totalPhotos += keptPhotos.length;
    });

    if (sortBy === "photo_asc" || sortBy === "photo_desc") {
      const getRecordPhotoTime = (rec) => {
        const list = filteredPhotosByUid.get(rec.uid) || [];
        if (!list.length) return null;
        const times = list
          .map(p => Number(p?.createdAt || p?.meta?.createdAt || 0))
          .filter(t => Number.isFinite(t) && t > 0);
        if (!times.length) return null;
        return sortBy === "photo_asc" ? Math.min(...times) : Math.max(...times);
      };
      filteredRecords.sort((a, b) => {
        const ta = getRecordPhotoTime(a);
        const tb = getRecordPhotoTime(b);
        if (ta !== null && tb !== null && ta !== tb) {
          return sortBy === "photo_asc" ? (ta - tb) : (tb - ta);
        }
        if (ta !== null && tb === null) return -1;
        if (ta === null && tb !== null) return 1;
        return (Number(a.seqNo) || 0) - (Number(b.seqNo) || 0);
      });
    } else if (sortBy === "custNo") {
      filteredRecords.sort((a, b) => {
        const ca = String(a.custNo || "").trim();
        const cb = String(b.custNo || "").trim();
        const cmp = ca.localeCompare(cb, "zh-Hant", { numeric: true });
        if (cmp !== 0) return cmp;
        return (Number(a.seqNo) || 0) - (Number(b.seqNo) || 0);
      });
    }

    const selectedDates = Array.from(dateSet).sort((a, b) => {
      if (a === "unknown") return 1;
      if (b === "unknown") return -1;
      return b.localeCompare(a);
    });
    const todaySlash = formatDateKeySlash(getTodayLocalDateKey());
    let headerDatePrefix = "日期";
    let headerDateLabel = todaySlash;
    let scopeLabel = `全部清單（${filteredRecords.length} 戶 / ${totalPhotos} 張）`;

    if (mode === "dates") {
      if (selectedDates.length === 1 && selectedDates[0] !== "unknown") {
        headerDatePrefix = "拍照日期";
        headerDateLabel = formatDateKeySlash(selectedDates[0]);
      }
      const dateText = selectedDates.map(d => (d === "unknown" ? "未知日期" : d)).join("、") || "未選日期";
      scopeLabel = `拍照日期 ${dateText}（${filteredRecords.length} 戶 / ${totalPhotos} 張）`;
    } else if (mode === "with_photos") {
      scopeLabel = `全部已拍照（${filteredRecords.length} 戶 / ${totalPhotos} 張）`;
    }

    return {
      sourceRecords: baseRecords,
      records: filteredRecords,
      photosByUid: filteredPhotosByUid,
      totalPhotos,
      selectedDates,
      sortBy,
      layoutMode,
      paperOrientation,
      onlyFiltered,
      headerDatePrefix,
      headerDateLabel,
      scopeLabel
    };
  }

  function promptBatchExportScope(actionType, records, photosByUid) {
    const isCloudZip = actionType === "cloud_zip";
    const isZip = actionType === "zip" || isCloudZip;
    const prefs = readBatchExportPrefs();
    const hasActiveFilter = (records || []).some(r => r.filteredOut);
    const activeFilterCount = (records || []).filter(r => !r.filteredOut).length;

    return new Promise((resolve) => {
      let modal = document.getElementById("batchExportScopeModal");
      if (!modal) {
        modal = document.createElement("div");
        modal.id = "batchExportScopeModal";
        modal.className = "batch-export-scope-modal no-print";
        document.body.appendChild(modal);
      }

      const titleText = isCloudZip
        ? "☁️ 選擇上傳雲端之成果 ZIP 範圍"
        : (isZip ? "📦 選擇打包相片 ZIP 範圍" : "🖨️ 選擇 A4 巡查報告列印範圍");
      const allLabelText = isZip
        ? "全部照片＋完整清單報告（含未拍照頁）"
        : "全部清單（含「無拍照記錄」頁）";

      modal.innerHTML = `
        <div class="batch-export-scope-dialog" role="dialog" aria-modal="true" aria-labelledby="batchExportScopeTitle">
          <div class="batch-export-scope-head">
            <h3 id="batchExportScopeTitle">${titleText}</h3>
            <button type="button" class="batch-export-scope-close" id="batchScopeCloseBtn" aria-label="關閉">×</button>
          </div>
          <div class="batch-export-scope-body">
            ${hasActiveFilter ? `
              <label class="batch-export-filter-link-bar">
                <input type="checkbox" id="batchScopeOnlyFilteredChk" />
                <span>🌪️ 僅輸出目前清單條件篩選結果（<strong>${activeFilterCount}</strong> / ${records.length} 筆）</span>
              </label>
            ` : ""}
            <div id="batchScopeNoticeSlot"></div>
            <label class="batch-export-scope-option" id="batchScopeOptDates">
              <div class="batch-export-scope-radio-row">
                <input type="radio" name="batchExportScopeMode" value="dates" />
                <span class="batch-export-scope-opt-title">📅 依拍照日期篩選</span>
                <span class="batch-export-scope-opt-badge" id="batchScopeDatesBadge"></span>
              </div>
              <div class="batch-export-date-panel" id="batchScopeDatePanel">
                <div class="batch-export-date-shortcuts" id="batchScopeShortcuts"></div>
                <div class="batch-export-date-list" id="batchScopeDateList"></div>
                <div class="batch-export-scope-hint">※ 同一戶跨天補拍時，僅輸出所選日期的照片，避免重複列印</div>
              </div>
            </label>

            <label class="batch-export-scope-option" id="batchScopeOptWithPhotos">
              <div class="batch-export-scope-radio-row">
                <input type="radio" name="batchExportScopeMode" value="with_photos" />
                <span class="batch-export-scope-opt-title">📷 全部已拍照（排除無拍照）</span>
                <span class="batch-export-scope-opt-badge" id="batchScopeWithPhotosBadge"></span>
              </div>
            </label>

            <label class="batch-export-scope-option" id="batchScopeOptAll">
              <div class="batch-export-scope-radio-row">
                <input type="radio" name="batchExportScopeMode" value="all" />
                <span class="batch-export-scope-opt-title">📋 ${allLabelText}</span>
                <span class="batch-export-scope-opt-badge" id="batchScopeAllBadge"></span>
              </div>
            </label>

            <div class="batch-export-prefs-grid">
              <label class="batch-export-pref-field">
                <span>電表排序</span>
                <select id="batchScopeSortSelect">
                  <option value="seq">依清單原編號 (#1, #2…)</option>
                  <option value="photo_asc">依拍照時間（先拍先印）</option>
                  <option value="photo_desc">依拍照時間（後拍先印）</option>
                  <option value="custNo">依電號順序</option>
                </select>
              </label>
              <label class="batch-export-pref-field">
                <span>照片排版</span>
                <select id="batchScopeLayoutSelect">
                  <option value="auto">標準 2 張/頁（依獨佔設定）</option>
                  <option value="first_solo">首張滿版（3 張以上 1+2）</option>
                  <option value="single">全部 1 張/頁（全滿版）</option>
                </select>
              </label>
              <label class="batch-export-pref-field">
                <span>紙張方向</span>
                <select id="batchScopeOrientationSelect">
                  <option value="portrait">A4 直式（預設）</option>
                  <option value="landscape">A4 橫式</option>
                </select>
              </label>
            </div>
          </div>
          <div class="batch-export-scope-actions">
            <button type="button" class="v2-batch-btn-secondary" id="batchScopeCancelBtn">取消</button>
            <button type="button" class="v2-batch-btn-primary" id="batchScopeConfirmBtn"></button>
          </div>
        </div>
      `;

      const onlyFilteredChk = modal.querySelector("#batchScopeOnlyFilteredChk");
      const noticeSlot = modal.querySelector("#batchScopeNoticeSlot");
      const optDates = modal.querySelector("#batchScopeOptDates");
      const optWithPhotos = modal.querySelector("#batchScopeOptWithPhotos");
      const optAll = modal.querySelector("#batchScopeOptAll");
      const shortcutsEl = modal.querySelector("#batchScopeShortcuts");
      const dateListEl = modal.querySelector("#batchScopeDateList");
      const datesBadge = modal.querySelector("#batchScopeDatesBadge");
      const withPhotosBadge = modal.querySelector("#batchScopeWithPhotosBadge");
      const allBadge = modal.querySelector("#batchScopeAllBadge");
      const datePanel = modal.querySelector("#batchScopeDatePanel");
      const sortSelect = modal.querySelector("#batchScopeSortSelect");
      const layoutSelect = modal.querySelector("#batchScopeLayoutSelect");
      const orientationSelect = modal.querySelector("#batchScopeOrientationSelect");
      const modeRadios = Array.from(modal.querySelectorAll('input[name="batchExportScopeMode"]'));
      const confirmBtn = modal.querySelector("#batchScopeConfirmBtn");
      const cancelBtn = modal.querySelector("#batchScopeCancelBtn");
      const closeBtn = modal.querySelector("#batchScopeCloseBtn");

      if (sortSelect) sortSelect.value = prefs.sortBy;
      if (layoutSelect) layoutSelect.value = prefs.layoutMode;
      if (orientationSelect) orientationSelect.value = prefs.paperOrientation || "portrait";

      const getDateChks = () => Array.from(modal.querySelectorAll(".batch-export-date-chk"));

      const rebuildDateListForSource = (preserveSelectedSet = null) => {
        const useFiltered = Boolean(onlyFilteredChk && onlyFilteredChk.checked);
        const sourceRecs = useFiltered ? records.filter(r => !r.filteredOut) : records;
        const stats = collectBatchPhotoDateStats(sourceRecs, photosByUid);
        const todayKey = stats.todayKey;

        let defaultMode = "all";
        const selectedSet = new Set();
        let noticeHtml = "";

        if (preserveSelectedSet && preserveSelectedSet.size > 0) {
          stats.dateGroups.forEach(g => {
            if (preserveSelectedSet.has(g.dateKey)) selectedSet.add(g.dateKey);
          });
        }

        if (optAll) optAll.style.display = state.isReadOnlyShare ? "none" : "";

        if (selectedSet.size === 0) {
          if (stats.hasToday) {
            defaultMode = "dates";
            selectedSet.add(todayKey);
          } else if (stats.dateGroups.length > 0) {
            defaultMode = "dates";
            selectedSet.add(stats.dateGroups[0].dateKey);
            noticeHtml = `<div class="batch-export-scope-notice">今日（${escapeHtml(todayKey)}）尚無拍照紀錄，已自動勾選最近拍照日 <strong>${escapeHtml(stats.dateGroups[0].label)}</strong></div>`;
          } else if (state.isReadOnlyShare) {
            defaultMode = "with_photos";
            noticeHtml = `<div class="batch-export-scope-notice">此派工任務尚未拍攝任何照片，請先現場拍照後再產出報表或上傳雲端。</div>`;
          } else {
            defaultMode = "all";
            noticeHtml = `<div class="batch-export-scope-notice">目前清單尚無任何拍照，將輸出完整清單（無拍照記錄）以供存查</div>`;
          }
        } else {
          defaultMode = modeRadios.find(r => r.checked)?.value || "dates";
        }

        if (noticeSlot) noticeSlot.innerHTML = noticeHtml;

        const datesRadio = modeRadios.find(r => r.value === "dates");
        const withPhotosRadio = modeRadios.find(r => r.value === "with_photos");
        const allRadio = modeRadios.find(r => r.value === "all");

        if (datesRadio) datesRadio.disabled = stats.dateGroups.length === 0;
        if (optDates) optDates.classList.toggle("is-disabled", stats.dateGroups.length === 0);
        if (withPhotosRadio) withPhotosRadio.disabled = stats.recordsWithPhotos === 0;
        if (optWithPhotos) optWithPhotos.classList.toggle("is-disabled", stats.recordsWithPhotos === 0);
        if (withPhotosBadge) withPhotosBadge.textContent = `${stats.recordsWithPhotos} 戶 / ${stats.totalPhotos} 張`;
        if (allBadge) allBadge.textContent = `${stats.totalRecords} 戶 / ${stats.totalPhotos} 張`;

        if (shortcutsEl) {
          shortcutsEl.innerHTML = `
            ${stats.hasToday ? `<button type="button" class="batch-export-mini-btn" id="batchScopeOnlyTodayBtn">僅選今天 (${escapeHtml(todayKey)})</button>` : ""}
            <button type="button" class="batch-export-mini-btn" id="batchScopeSelectAllDatesBtn">全選日期</button>
            <button type="button" class="batch-export-mini-btn" id="batchScopeClearDatesBtn">清空</button>
          `;
        }

        if (dateListEl) {
          dateListEl.innerHTML = stats.dateGroups.length
            ? stats.dateGroups.map((g) => {
                const checked = selectedSet.has(g.dateKey) ? "checked" : "";
                const todayBadge = g.isToday ? `<span class="batch-export-today-tag">今日</span>` : "";
                return `
                  <label class="batch-export-date-chip">
                    <input type="checkbox" class="batch-export-date-chk" value="${escapeHtml(g.dateKey)}" ${checked} />
                    <span class="batch-export-date-main">${escapeHtml(g.label)}${todayBadge}</span>
                    <span class="batch-export-date-stat">${g.recordCount} 戶 / ${g.photoCount} 張</span>
                  </label>
                `;
              }).join("")
            : `<div class="batch-export-date-empty">此清單目前尚未拍攝任何照片</div>`;
        }

        modeRadios.forEach(r => {
          r.checked = (r.value === defaultMode);
        });
        if (defaultMode === "dates" && datesRadio?.disabled && !state.isReadOnlyShare && allRadio) {
          allRadio.checked = true;
        }

        getDateChks().forEach(chk => chk.addEventListener("change", () => {
          if (datesRadio && !datesRadio.disabled) datesRadio.checked = true;
          refreshDialogUi();
        }));

        modal.querySelector("#batchScopeOnlyTodayBtn")?.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (datesRadio && !datesRadio.disabled) datesRadio.checked = true;
          getDateChks().forEach(c => { c.checked = (c.value === todayKey); });
          refreshDialogUi();
        });

        modal.querySelector("#batchScopeSelectAllDatesBtn")?.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (datesRadio && !datesRadio.disabled) datesRadio.checked = true;
          getDateChks().forEach(c => { c.checked = true; });
          refreshDialogUi();
        });

        modal.querySelector("#batchScopeClearDatesBtn")?.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          getDateChks().forEach(c => { c.checked = false; });
          refreshDialogUi();
        });

        return stats;
      };

      const getCurrentScope = () => {
        const checkedRadio = modeRadios.find(r => r.checked);
        const mode = checkedRadio ? checkedRadio.value : "all";
        const dates = getDateChks().filter(c => c.checked).map(c => c.value);
        const sortBy = sortSelect ? sortSelect.value : "seq";
        const layoutMode = layoutSelect ? layoutSelect.value : "auto";
        const paperOrientation = orientationSelect && orientationSelect.value === "landscape" ? "landscape" : "portrait";
        const onlyFiltered = Boolean(onlyFilteredChk && onlyFilteredChk.checked);
        return { mode, dates, sortBy, layoutMode, paperOrientation, onlyFiltered };
      };

      const refreshDialogUi = () => {
        const scope = getCurrentScope();
        [optDates, optWithPhotos, optAll].forEach((opt) => {
          if (!opt) return;
          const r = opt.querySelector('input[name="batchExportScopeMode"]');
          opt.classList.toggle("is-selected", Boolean(r && r.checked));
        });
        const hasAnyDates = getDateChks().length > 0;
        if (datePanel) {
          datePanel.style.display = scope.mode === "dates" && hasAnyDates ? "block" : "none";
        }
        const datesPreview = filterBatchExportData(records, photosByUid, {
          mode: "dates",
          dates: scope.dates,
          onlyFiltered: scope.onlyFiltered
        });
        if (datesBadge) {
          datesBadge.textContent = `${datesPreview.records.length} 戶 / ${datesPreview.totalPhotos} 張`;
        }
        const activePreview = filterBatchExportData(records, photosByUid, scope);
        const recCount = activePreview.records.length;
        const photoCount = activePreview.totalPhotos;
        const canConfirm = (isZip || state.isReadOnlyShare) ? (recCount > 0 && photoCount > 0) : (recCount > 0);
        confirmBtn.disabled = !canConfirm;
        const actionLabel = isCloudZip
          ? "☁️ 打包並上傳雲端"
          : (isZip ? "📦 打包相片 ZIP" : "🖨️ 輸出 A4 報告");
        confirmBtn.textContent = canConfirm
          ? `${actionLabel}（${recCount} 戶 / ${photoCount} 張）`
          : (scope.mode === "dates" ? "請先勾選至少 1 個拍照日期" : `${actionLabel}（0 筆）`);
      };

      let settled = false;
      const cleanupAndResolve = (result) => {
        if (settled) return;
        settled = true;
        document.removeEventListener("keydown", onKeyDown, true);
        modal.style.display = "none";
        resolve(result);
      };

      const onKeyDown = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          cleanupAndResolve(null);
        }
      };

      modeRadios.forEach(r => r.addEventListener("change", refreshDialogUi));
      onlyFilteredChk?.addEventListener("change", () => {
        rebuildDateListForSource(null);
        refreshDialogUi();
      });

      modal.onclick = (e) => {
        if (e.target === modal) cleanupAndResolve(null);
      };
      cancelBtn.addEventListener("click", () => cleanupAndResolve(null));
      closeBtn.addEventListener("click", () => cleanupAndResolve(null));
      confirmBtn.addEventListener("click", () => {
        const finalScope = getCurrentScope();
        saveBatchExportPrefs({
          sortBy: finalScope.sortBy,
          layoutMode: finalScope.layoutMode,
          paperOrientation: finalScope.paperOrientation
        });
        cleanupAndResolve(finalScope);
      });
      document.addEventListener("keydown", onKeyDown, true);

      rebuildDateListForSource(null);
      refreshDialogUi();
      modal.style.display = "flex";
    });
  }

  function buildA4ReportPagesHtml(records, resolveImgSrcs, options = {}) {
    const headerDatePrefix = options.headerDatePrefix || "日期";
    const todayStr = options.headerDateLabel || formatDateKeySlash(getTodayLocalDateKey());
    const layoutMode = options.layoutMode || "auto";
    const pages = [];
    records.forEach((r) => {
      const resolved = resolveImgSrcs(r);
      let chunkList = null;
      let totalPhotos = 0;

      if (resolved && !Array.isArray(resolved) && Array.isArray(resolved.chunks)) {
        chunkList = resolved.chunks
          .map(c => (Array.isArray(c) ? c.map(x => (typeof x === "string" ? x : x?.src)).filter(Boolean) : []));
        totalPhotos = chunkList.reduce((sum, c) => sum + c.length, 0);
      } else {
        let srcList = [];
        if (Array.isArray(resolved)) {
          srcList = resolved.map(x => (typeof x === "string" ? x : x?.src)).filter(Boolean);
        } else if (resolved && typeof resolved === "object") {
          if (resolved.meterSrc) srcList.push(resolved.meterSrc);
          if (resolved.sceneSrc) srcList.push(resolved.sceneSrc);
        }
        totalPhotos = srcList.length;
        chunkList = totalPhotos > 0 ? paginateRecordPhotos(srcList, layoutMode) : [[]];
      }

      if (!chunkList.length || totalPhotos === 0) {
        pages.push({ record: r, chunk: [], photoOffset: 0, subPageIndex: 0, totalSubPages: 1, totalPhotos: 0 });
      } else {
        const totalSubPages = chunkList.length;
        let offset = 0;
        for (let sub = 0; sub < totalSubPages; sub++) {
          const chunk = chunkList[sub];
          pages.push({
            record: r,
            chunk,
            photoOffset: offset,
            subPageIndex: sub,
            totalSubPages,
            totalPhotos
          });
          offset += chunk.length;
        }
      }
    });

    const totalPages = pages.length;
    return pages.map((pageItem, globalIdx) => {
      const { record: r, chunk, photoOffset, subPageIndex, totalSubPages, totalPhotos } = pageItem;
      const formattedCustNo = formatCustNo(r.custNo);

      let photosRowHtml = "";
      if (chunk.length === 0) {
        photosRowHtml = `
          <div class="batch-a4-photos-row is-single">
            <div class="batch-a4-photo-box is-empty-status" style="flex-direction: column; justify-content: center; align-items: center; background: #f8fafc; gap: 8px; text-align: center;">
              <div style="font-size: 16pt; font-weight: 700; color: #64748b;">無拍照記錄</div>
            </div>
          </div>
        `;
      } else if (chunk.length === 1) {
        const photoNum = photoOffset + 1;
        photosRowHtml = `
          <div class="batch-a4-photos-row is-single">
            <div class="batch-a4-photo-box">
              <div class="batch-a4-photo-img-wrap"><img class="batch-a4-photo-img" src="${chunk[0]}" alt="照片${photoNum}" /></div>
            </div>
          </div>
        `;
      } else {
        const num1 = photoOffset + 1;
        const num2 = photoOffset + 2;
        photosRowHtml = `
          <div class="batch-a4-photos-row">
            <div class="batch-a4-photo-box">
              <div class="batch-a4-photo-img-wrap"><img class="batch-a4-photo-img" src="${chunk[0]}" alt="照片${num1}" /></div>
            </div>
            <div class="batch-a4-photo-box">
              <div class="batch-a4-photo-img-wrap"><img class="batch-a4-photo-img" src="${chunk[1]}" alt="照片${num2}" /></div>
            </div>
          </div>
        `;
      }

      const subPageBadge = totalSubPages > 1
        ? ` <span style="font-size: 11pt; font-weight: 600; color: #475569;">（第 ${subPageIndex + 1}/${totalSubPages} 頁，共 ${totalPhotos} 張）</span>`
        : "";

      return `
        <div class="batch-a4-page">
          <div class="batch-a4-header">
            <div>
              <div class="batch-a4-title">現場拍照 #${r.seqNo}${subPageBadge}</div>
              <div class="batch-a4-meta-row" style="margin-top: 1.5mm;">
                <span>電號：<strong>${escapeHtml(formattedCustNo || "--")}</strong></span>
                <span>用電地址：<strong>${escapeHtml(r.addr || "--")}</strong></span>
                <span>圖號/桿名：<strong>${escapeHtml(r.code || "--")} ${r.pole ? "(" + escapeHtml(r.pole) + ")" : ""}</strong></span>
              </div>
            </div>
            <div style="text-align: right; font-size: 10pt; color: #475569;">
              <div>${escapeHtml(headerDatePrefix)}：<strong>${escapeHtml(todayStr)}</strong></div>
              <div style="font-size: 9pt; color: #64748b; margin-top: 1mm;">第 ${globalIdx + 1} 頁 / 共 ${totalPages} 頁</div>
            </div>
          </div>

          ${photosRowHtml}
        </div>
      `;
    }).join("");
  }

  async function rotatePhotoBlobForSlot(blob, targetOrientation) {
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("圖片讀取失敗"));
        el.src = url;
      });
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) return null;
      const needsRotate = targetOrientation === "portrait" ? (w > h) : (h > w);
      if (!needsRotate) return null;

      const canvas = document.createElement("canvas");
      canvas.width = h;
      canvas.height = w;
      const ctx = canvas.getContext("2d");
      ctx.translate(h, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(img, 0, 0, w, h);
      return await new Promise((res) => {
        canvas.toBlob((b) => res(b || null), "image/jpeg", 0.90);
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function openA4PrintReport(scopeOverride = null) {
    if (!state.records.length) {
      showToast("目前沒有批次電表可產出報告！", "dup");
      return;
    }

    let allPhotos = [];
    if (window.BatchPhotoDB) {
      try { allPhotos = await window.BatchPhotoDB.getAllPhotos(); } catch {}
    }
    const photosByUid = groupBatchPhotosByUid(allPhotos);

    const hasExplicitScope = Boolean(
      scopeOverride &&
      typeof scopeOverride === "object" &&
      typeof scopeOverride.mode === "string" &&
      !(typeof Event !== "undefined" && scopeOverride instanceof Event)
    );
    const scope = hasExplicitScope
      ? scopeOverride
      : await promptBatchExportScope("a4", state.records, photosByUid);
    if (!scope) return;

    const filtered = filterBatchExportData(state.records, photosByUid, scope);
    if (!filtered.records.length) {
      showToast("所選範圍沒有符合的電表或照片可列印！", "dup");
      return;
    }

    const isPortrait = filtered.paperOrientation !== "landscape";
    showToast(
      state.a4AutoRotate
        ? `🖨️ 正在整理 ${filtered.scopeLabel}（A4 ${isPortrait ? "直式" : "橫式"}）並依格位智慧轉向放大排版...`
        : `🖨️ 正在整合 ${filtered.scopeLabel} 排版 A4 ${isPortrait ? "直式" : "橫式"}報告...`,
      "dup"
    );
    _printBlobUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch {} });
    _printBlobUrls = [];

    try {
      setBatchExportProgress(10, `正在排版 ${filtered.scopeLabel}…`);
      let printContainer = document.getElementById("batchA4PrintContainer");
      if (!printContainer) {
        printContainer = document.createElement("div");
        printContainer.id = "batchA4PrintContainer";
        document.body.appendChild(printContainer);
      }

      const resolvedPagesByUid = new Map();
      const totalRecs = Math.max(1, filtered.records.length);
      let doneRecs = 0;
      await Promise.all(filtered.records.map(async (r) => {
        const recPhotos = filtered.photosByUid.get(r.uid) || [];
        if (!recPhotos.length) {
          resolvedPagesByUid.set(r.uid, { chunks: [[]] });
          doneRecs++;
          return;
        }
        const photoChunks = paginateRecordPhotos(recPhotos, filtered.layoutMode);
        const renderedChunks = [];
        for (const chunk of photoChunks) {
          const isDual = chunk.length >= 2;
          const targetOrientation = isPortrait
            ? (isDual ? "landscape" : "portrait")
            : (isDual ? "portrait" : "landscape");
          const chunkUrls = await Promise.all(chunk.map(async (photo) => {
            let targetBlob = photo.blob;
            try {
              const rendered = window.BatchPhotoDB?.renderPhotoVariant ? await window.BatchPhotoDB.renderPhotoVariant(photo, {
                watermarkMode: state.watermarkMode,
                targetOrientation: state.a4AutoRotate ? targetOrientation : null,
                recordMeta: r
              }) : null;
              if (rendered && rendered.blob) targetBlob = rendered.blob;
            } catch (renderErr) {
              console.warn("報表照片排版失敗，改用原圖:", renderErr);
            }
            const u = URL.createObjectURL(targetBlob);
            _printBlobUrls.push(u);
            return u;
          }));
          renderedChunks.push(chunkUrls);
        }
        resolvedPagesByUid.set(r.uid, { chunks: renderedChunks });
        doneRecs++;
        setBatchExportProgress(10 + Math.round((doneRecs / totalRecs) * 75), `排版頁面 ${doneRecs} / ${totalRecs} 戶…`);
      }));

      setBatchExportProgress(90, "載入預覽圖片…");
      const pagesHtml = buildA4ReportPagesHtml(filtered.records, (r) => resolvedPagesByUid.get(r.uid) || { chunks: [[]] }, {
        headerDatePrefix: filtered.headerDatePrefix,
        headerDateLabel: filtered.headerDateLabel,
        layoutMode: filtered.layoutMode
      });

      printContainer.innerHTML = pagesHtml;
      printContainer.classList.toggle("is-portrait", isPortrait);
      document.body.classList.toggle("batch-a4-portrait", isPortrait);

      let pageSizeStyle = document.getElementById("batchA4PageSizeStyle");
      if (!pageSizeStyle) {
        pageSizeStyle = document.createElement("style");
        pageSizeStyle.id = "batchA4PageSizeStyle";
        document.head.appendChild(pageSizeStyle);
      }
      pageSizeStyle.textContent = `@media print { @page { size: A4 ${isPortrait ? "portrait" : "landscape"}; margin: 0; } }`;

      // 等待所有 blob 圖片載入完成後再觸發列印，防空白與跑版
      const imgs = Array.from(printContainer.querySelectorAll("img"));
      await Promise.all(imgs.map(img => {
        if (img.complete) return Promise.resolve();
        return new Promise(res => {
          img.onload = res;
          img.onerror = res;
        });
      }));

      setBatchExportProgress(100, "準備開啟列印預覽");
      await new Promise(r => setTimeout(r, 100));
      hideBatchExportProgress();
      window.print();
    } catch (err) {
      hideBatchExportProgress();
      showToast("排版報告失敗：" + err.message, "error");
    }
  }

  function cleanupOrphanBatchPhotos(allPhotos, validUids) {
    if (!window.BatchPhotoDB || !Array.isArray(allPhotos)) return;
    allPhotos.forEach(p => {
      const pUid = window.BatchPhotoDB.resolveUid(p);
      if (!pUid || validUids.has(pUid)) return;
      if (state.isReadOnlyShare) {
        const curPrefix = getShareUidPrefix(state.shareHash);
        if (curPrefix && pUid.startsWith(curPrefix)) {
          try { window.BatchPhotoDB.deletePhoto(pUid, p.id); } catch {}
        }
      } else {
        if (!pUid.startsWith("share_")) {
          try { window.BatchPhotoDB.deletePhoto(pUid, p.id); } catch {}
        }
      }
    });
  }

  async function buildBatchReportZip(filtered, scope, onProgress = null) {
    await ensureJSZip();
    const zip = new JSZip();
    const photosFolder = zip.folder("photos");
    const photosByUid = filtered.photosByUid;
    const totalPhotos = Math.max(1, Number(filtered.totalPhotos) || 0);
    let processed = 0;

    const photoCsvRows = [["序號", "電號", "地址", "圖號座標", "桿名", "照片類別", "照片檔名", "拍攝時間"]];
    const archivedFileMap = new Map();
    const rawPhotosByUid = new Map();

    for (const record of filtered.records) {
      const list = photosByUid.get(record.uid) || [];
      if (!list.length) continue;
      const seq = record.seqNo || "";
      const custNo = (formatCustNo(record.custNo) || "無電號").replace(/[\\/:*?"<>|#]/g, "_");
      const cleanAddr = (record.addr || record.code || "無地址").replace(/[\\/:*?"<>|#]/g, "_");
      const srcUrls = [];
      for (let pIdx = 0; pIdx < list.length; pIdx++) {
        const photo = list[pIdx];
        const typeNum = String(pIdx + 1).padStart(2, "0");
        const typeLabel = `照片${pIdx + 1}`;
        const fileName = `${seq}_${custNo}_${typeNum}_${cleanAddr}.jpg`;
        let outBlob = photo.blob;
        try {
          const rendered = window.BatchPhotoDB?.renderPhotoVariant ? await window.BatchPhotoDB.renderPhotoVariant(photo, {
            watermarkMode: state.watermarkMode,
            recordMeta: record
          }) : null;
          if (rendered && rendered.blob) outBlob = rendered.blob;
        } catch (wmErr) {
          console.warn("ZIP 浮水印合成失敗，改用原圖:", wmErr);
        }
        photosFolder.file(fileName, outBlob, { compression: "STORE" });
        photoCsvRows.push([seq, custNo, record.addr || "", record.code || "", record.pole || "", typeLabel, fileName, photo.timeStr || ""]);
        srcUrls.push({
          id: photo.id || `${record.uid}_${pIdx}`,
          src: "photos/" + encodeURIComponent(fileName),
          soloPage: Boolean(photo.soloPage || photo.meta?.soloPage),
          createdAt: Number(photo.createdAt || photo.meta?.createdAt || 0),
          timeStr: photo.timeStr || photo.meta?.timeStr || "",
          dateKey: getBatchPhotoDateKey(photo),
          meta: photo.meta
        });
        processed++;
        if (onProgress && (processed % 2 === 0 || processed === totalPhotos)) {
          onProgress(5 + Math.round((processed / totalPhotos) * 60), `壓印浮水印與整理相片 ${processed} / ${totalPhotos} 張…`);
        }
      }
      rawPhotosByUid.set(record.uid, srcUrls.map(({ id, src, soloPage, createdAt, timeStr, dateKey }) => ({
        id, src, soloPage, createdAt, timeStr, dateKey
      })));
      const pagedSrcs = paginateRecordPhotos(srcUrls, filtered.layoutMode)
        .map(grp => grp.map(item => item.src));
      archivedFileMap.set(record.uid, { chunks: pagedSrcs });
    }

    if (onProgress) onProgress(68, "產生離線互動報告與明細表…");
    const offlineHtml = generateOfflineHtmlReport(filtered.records, archivedFileMap, {
      headerDatePrefix: filtered.headerDatePrefix,
      headerDateLabel: filtered.headerDateLabel,
      scopeLabel: filtered.scopeLabel,
      reportTitle: state.isReadOnlyShare && state.shareTitle ? state.shareTitle : "",
      sortBy: filtered.sortBy,
      layoutMode: filtered.layoutMode,
      paperOrientation: filtered.paperOrientation || "portrait",
      rawPhotosByUid
    });
    zip.file("現場拍照報告.html", offlineHtml, { compression: "DEFLATE", compressionOptions: { level: 6 } });

    const csvContent = "\uFEFF" + photoCsvRows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    zip.file("現場相片明細清單.csv", csvContent, { compression: "DEFLATE", compressionOptions: { level: 6 } });

    const notFoundRecs = (filtered.sourceRecords || filtered.records || []).filter(r => r.notFound);
    if (notFoundRecs.length > 0) {
      const nfRows = [
        ["編號", "電號", "用電地址", "土木設備", "圖號座標", "找不到備註"],
        ...notFoundRecs.map(r => [
          r.seqNo || "",
          formatCustNo(r.custNo) || "",
          r.addr || "",
          r.pole || "",
          r.code || "",
          r.notFoundNote || ""
        ])
      ];
      const nfCsv = "\uFEFF" + nfRows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
      zip.file("找不到清單.csv", nfCsv, { compression: "DEFLATE", compressionOptions: { level: 6 } });
    }

    const zipBlob = await zip.generateAsync(
      { type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } },
      (meta) => {
        if (onProgress) {
          const pct = Math.round(meta?.percent || 0);
          onProgress(70 + Math.round(pct * 0.28), `封裝 ZIP 檔案 ${pct}%…`);
        }
      }
    );

    const todayKey = getTodayLocalDateKey();
    const safeTitle = state.shareTitle ? state.shareTitle.replace(/[\\/:*?"<>|]/g, "_").trim() : "";
    const titlePart = safeTitle ? `${safeTitle}_` : "";
    let downloadName = `現場拍照_${titlePart}${todayKey}_共${filtered.totalPhotos}張.zip`;
    if (scope.mode === "dates") {
      if (filtered.selectedDates.length === 1 && filtered.selectedDates[0] !== "unknown") {
        downloadName = `現場拍照_${titlePart}${filtered.selectedDates[0]}_共${filtered.totalPhotos}張.zip`;
      } else if (filtered.selectedDates.length > 1) {
        downloadName = `現場拍照_${titlePart}${todayKey}_篩選${filtered.selectedDates.length}日_共${filtered.totalPhotos}張.zip`;
      }
    }
    return { zipBlob, downloadName };
  }

  // --- 4. 方案 B：整批打包下載相片 ZIP 與離線 HTML 報告 ---
  async function exportAllPhotosZip(scopeOverride = null) {
    if (!state.records.length) {
      showToast("目前沒有批次電表可打包！", "dup");
      return;
    }
    if (!window.BatchPhotoDB) {
      showToast("相片模組未就緒", "error");
      return;
    }

    try {
      const allPhotos = await window.BatchPhotoDB.getAllPhotos();
      const validUids = new Set(state.records.map(r => r.uid));
      const relevantPhotos = (allPhotos || []).filter(p => validUids.has(window.BatchPhotoDB.resolveUid(p)));

      if (!relevantPhotos || !relevantPhotos.length) {
        showToast("💡 目前這批電表尚未拍攝任何照片！請先在卡片上拍照。", "dup");
        return;
      }

      if (allPhotos.length > relevantPhotos.length) {
        cleanupOrphanBatchPhotos(allPhotos, validUids);
      }

      const allPhotosByUid = groupBatchPhotosByUid(relevantPhotos, validUids);
      const hasExplicitScope = Boolean(
        scopeOverride &&
        typeof scopeOverride === "object" &&
        typeof scopeOverride.mode === "string" &&
        !(typeof Event !== "undefined" && scopeOverride instanceof Event)
      );
      const scope = hasExplicitScope
        ? scopeOverride
        : await promptBatchExportScope("zip", state.records, allPhotosByUid);
      if (!scope) return;

      const filtered = filterBatchExportData(state.records, allPhotosByUid, scope);
      if (!filtered.totalPhotos) {
        showToast("所選日期沒有任何相片可打包！", "dup");
        return;
      }

      showToast(`📦 正在打包 ${filtered.scopeLabel} 與 A4 離線報告...`, "dup");
      setBatchExportProgress(5, `準備打包 ${filtered.scopeLabel}…`);
      const { zipBlob, downloadName } = await buildBatchReportZip(filtered, scope, (pct, msg) => {
        setBatchExportProgress(pct, msg);
      });
      setBatchExportProgress(100, "打包完成，開始下載");

      const zipUrl = URL.createObjectURL(zipBlob);
      const a = document.createElement("a");
      a.href = zipUrl;
      a.download = downloadName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(zipUrl), 60000);
      showToast(`✅ ZIP 壓縮檔打包完成（${filtered.scopeLabel}）！`);
    } catch (e) {
      console.error("ZIP 打包失敗：", e);
      showToast("ZIP 打包失敗：" + e.message, "error");
    } finally {
      setTimeout(() => hideBatchExportProgress(), 1200);
    }
  }

  async function uploadShareResultZipToDrive(scopeOverride = null) {
    if (!state.records.length) {
      showToast("目前沒有批次電表可打包！", "dup");
      return;
    }
    if (!window.BatchPhotoDB) {
      showToast("相片模組未就緒", "error");
      return;
    }
    if (typeof window.__uploadBatchResultZipToDrive !== "function") {
      showToast("Google 雲端模組尚未就緒，請稍候重試", "error");
      return;
    }

    const btn = controls.shareUploadResultBtn;
    const origText = btn ? btn.textContent : "";

    try {
      const allPhotos = await window.BatchPhotoDB.getAllPhotos();
      const validUids = new Set(state.records.map(r => r.uid));
      const relevantPhotos = (allPhotos || []).filter(p => validUids.has(window.BatchPhotoDB.resolveUid(p)));
      if (!relevantPhotos.length) {
        showToast("💡 目前尚未拍攝任何現場照片，請先拍照後再上傳成果至雲端！", "dup");
        return;
      }

      const allPhotosByUid = groupBatchPhotosByUid(relevantPhotos, validUids);
      const hasExplicitScope = Boolean(
        scopeOverride &&
        typeof scopeOverride === "object" &&
        typeof scopeOverride.mode === "string" &&
        !(typeof Event !== "undefined" && scopeOverride instanceof Event)
      );
      const scope = hasExplicitScope
        ? scopeOverride
        : await promptBatchExportScope("cloud_zip", state.records, allPhotosByUid);
      if (!scope) return;

      const filtered = filterBatchExportData(state.records, allPhotosByUid, scope);
      if (!filtered.totalPhotos) {
        showToast("所選範圍沒有任何照片可上傳！", "dup");
        return;
      }

      if (btn) { btn.disabled = true; btn.textContent = "☁️ 登入 Google 中…"; }
      setBatchExportProgress(4, "登入 Google 雲端中…");

      // 先確保已取得 Google Token（若為 iOS Safari 跳轉會記錄 scope 並帶回原本 #drive 網址續傳）
      if (typeof window.__ensureBatchDriveAuth === "function") {
        await window.__ensureBatchDriveAuth({
          type: "batch_share_result_upload",
          subType: "batch",
          scope
        });
      }

      if (btn) btn.textContent = "📦 打包成果 ZIP 中…";
      const { zipBlob, downloadName } = await buildBatchReportZip(filtered, scope, (pct, msg) => {
        const mapped = 8 + Math.round((pct / 100) * 47);
        setBatchExportProgress(mapped, msg);
      });

      const sizeText = `${(zipBlob.size / (1024 * 1024)).toFixed(1)} MB`;
      if (btn) btn.textContent = `☁️ 上傳中 (${sizeText})…`;
      setBatchExportProgress(56, `開始上傳成果至個人雲端（${sizeText}）…`);

      const desc = `📸 派工巡查成果包${state.shareTitle ? "【" + state.shareTitle + "】" : ""} · ${filtered.records.length} 戶 / ${filtered.totalPhotos} 張 (${filtered.scopeLabel}) · 含離線互動排版報告`;
      await window.__uploadBatchResultZipToDrive({
        blob: zipBlob,
        fileName: downloadName,
        description: desc,
        resumePayload: { type: "batch_share_result_upload", subType: "batch", scope },
        onProgress: (pct) => {
          const clamped = Math.max(0, Math.min(100, Math.round(pct || 0)));
          setBatchExportProgress(56 + Math.round(clamped * 0.42), `上傳個人雲端 ${clamped}%（${sizeText}）…`);
          if (btn) btn.textContent = `☁️ 上傳 ${clamped}%`;
        }
      });

      setBatchExportProgress(100, "成果已上傳至個人 Google 雲端硬碟");
      const guideHtml = `
        <div style="font-size:13px;line-height:1.6;color:#1e293b;">
          <div style="background:#ecfdf5;border:1px solid #10b981;border-radius:6px;padding:8px 10px;color:#065f46;font-weight:700;margin-bottom:10px;">
            ✅ 已將 <strong>${filtered.records.length} 戶 / ${filtered.totalPhotos} 張照片</strong>（含離線排版報告）上傳至您的個人 Google 雲端硬碟！
          </div>
          <div><strong>📁 存放位置：</strong>我的雲端硬碟根目錄</div>
          <div style="margin-bottom:10px;"><strong>📦 檔案名稱：</strong><code>${escapeHtml(downloadName)}</code></div>
          <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;padding:8px 10px;font-size:12px;color:#334155;">
            <strong>🖨️ 回公司電腦排版列印 3 步驟：</strong><br>
            1. 電腦開啟本地圖網頁 → 點「<strong>☁️ 雲端還原</strong>」一鍵下載此 ZIP（或開 Google 雲端硬碟下載）並解壓縮。<br>
            2. 資料夾內點兩下打開 <strong><code>現場拍照報告.html</code></strong>。<br>
            3. 可用電腦大螢幕調整順序／備註／總表，按右上角一鍵列印 PDF 交件！
          </div>
        </div>
      `;
      if (window.GlobalModal && window.GlobalModal.show) {
        window.GlobalModal.show({
          title: "☁️ 成果上傳完成（可回電腦列印）",
          content: guideHtml,
          type: "alert",
          confirmText: "知道了"
        });
      } else {
        showToast(`✅ 成果已上傳至個人雲端：${downloadName}`);
      }
    } catch (err) {
      console.error("派工成果上傳失敗：", err);
      if (!String(err?.message || "").includes("已取消")) {
        showToast("上傳成果至雲端失敗：" + err.message, "error");
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = origText || "☁️ 上傳成果 ZIP 至 Google 雲端"; }
      setTimeout(() => hideBatchExportProgress(), 1500);
    }
  }

  let _sharedBatchReadyPromise = Promise.resolve(false);
  window.__resumeBatchShareResultUpload = async function(scope = null) {
    try { await _sharedBatchReadyPromise; } catch {}
    if (!state.records.length) {
      showToast("分享清單尚未載入，請重新開啟分享連結", "dup");
      return;
    }
    return uploadShareResultZipToDrive(scope);
  };

  async function getShareLocalPhotos(targetShareHash) {
    if (!targetShareHash || !window.BatchPhotoDB) return [];
    const prefix = getShareUidPrefix(targetShareHash);
    if (!prefix) return [];
    try {
      const allPhotos = await window.BatchPhotoDB.getAllPhotos();
      return (allPhotos || []).filter(p => window.BatchPhotoDB.resolveUid(p).startsWith(prefix));
    } catch {
      return [];
    }
  }

  function stripShareParamsFromUrl() {
    let newHash = window.location.hash
      .replace(/[#&]drive=[A-Za-z0-9_-]+/, "")
      .replace(/[#&]share=[A-Za-z0-9_-]+/, "");
    if (newHash === "#" || !newHash) newHash = "";
    const newSearch = window.location.search
      .replace(/([?&])drive=[A-Za-z0-9_-]+&?/, "$1")
      .replace(/([?&])share=[A-Za-z0-9_-]+&?/, "$1")
      .replace(/[?&]$/, "");
    history.replaceState(null, "", window.location.pathname + newSearch + newHash);
  }

  async function rescueUploadRevokedSharePhotos(targetShareHash, savedTitle = "") {
    if (!window.BatchPhotoDB || !targetShareHash) {
      showToast("無法存取本機相片資料庫", "error");
      return false;
    }
    const sharePhotos = await getShareLocalPhotos(targetShareHash);
    if (!sharePhotos.length) {
      await purgeShareLocalData(targetShareHash);
      stripShareParamsFromUrl();
      showToast("本機目前沒有需要搶救上傳的暫存照片");
      return false;
    }

    const prefix = getShareUidPrefix(targetShareHash);
    const reg = readShareRegistry();
    const effectiveTitle = String(savedTitle || reg[targetShareHash]?.title || "").trim();

    const byUid = new Map();
    sharePhotos.forEach((p) => {
      const pUid = window.BatchPhotoDB.resolveUid(p);
      if (!pUid) return;
      if (!byUid.has(pUid)) byUid.set(pUid, []);
      byUid.get(pUid).push(p);
    });

    const syntheticRecords = [];
    let fallbackIdx = 1;
    for (const [pUid, list] of byUid.entries()) {
      const firstMeta = (list.find(x => x && x.meta) || {}).meta || {};
      const rawSeqStr = prefix && pUid.startsWith(prefix) ? pUid.slice(prefix.length).split("_")[0] : "";
      const parsedSeq = Number.parseInt(rawSeqStr, 10);
      const seqNo = Number.isFinite(parsedSeq) && parsedSeq > 0 ? parsedSeq : fallbackIdx;
      fallbackIdx += 1;
      syntheticRecords.push({
        uid: pUid,
        seqNo,
        custNo: firstMeta.custNo || (list[0] && list[0].custNo) || "",
        addr: firstMeta.addr || "",
        code: firstMeta.code || "",
        pole: firstMeta.pole || "",
        locType: "grid",
        inspected: true,
        extra: null
      });
    }
    syntheticRecords.sort((a, b) => (a.seqNo || 0) - (b.seqNo || 0));

    const validUids = new Set(syntheticRecords.map(r => r.uid));
    const photosByUid = groupBatchPhotosByUid(sharePhotos, validUids);
    const scope = { mode: "all", sortBy: "seq", layoutMode: "auto", onlyFiltered: false };
    const filtered = filterBatchExportData(syntheticRecords, photosByUid, scope);
    if (!filtered.totalPhotos) {
      showToast("找不到可上傳的相片資料", "dup");
      return false;
    }

    try {
      setBatchExportProgress(5, "登入 Google 雲端準備搶救備份…");
      showToast(`☁️ 正在登入 Google 並打包 ${filtered.totalPhotos} 張現場照片…`);

      if (typeof window.__ensureBatchDriveAuth === "function") {
        await window.__ensureBatchDriveAuth({
          type: "batch_share_rescue_upload",
          subType: "batch",
          shareHash: targetShareHash,
          shareTitle: effectiveTitle
        });
      }

      if (typeof window.__uploadBatchResultZipToDrive !== "function") {
        throw new Error("雲端上傳模組未載入完成，請重新整理後再試");
      }

      const prevIsShare = state.isReadOnlyShare;
      const prevShareTitle = state.shareTitle;
      let zipResult;
      try {
        state.isReadOnlyShare = true;
        state.shareTitle = effectiveTitle;
        zipResult = await buildBatchReportZip(filtered, scope, (pct, msg) => {
          setBatchExportProgress(8 + Math.round((pct / 100) * 47), msg);
        });
      } finally {
        state.isReadOnlyShare = prevIsShare;
        state.shareTitle = prevShareTitle;
      }

      const todayKey = getTodayLocalDateKey();
      const safeTitle = effectiveTitle ? effectiveTitle.replace(/[\\/:*?"<>|]/g, "_").trim() : "";
      const safeTitlePart = safeTitle ? `${safeTitle}_` : "";
      const rescueFileName = `現場拍照_搶救備份_${safeTitlePart}${todayKey}_共${filtered.totalPhotos}張.zip`;
      const sizeText = `${(zipResult.zipBlob.size / (1024 * 1024)).toFixed(1)} MB`;
      setBatchExportProgress(56, `正在上傳搶救備份至個人雲端（${sizeText}）…`);

      const desc = `📸 派工分享作廢前搶救備份${effectiveTitle ? "【" + effectiveTitle + "】" : ""} · ${filtered.records.length} 戶 / ${filtered.totalPhotos} 張 · 含離線互動排版報告`;
      await window.__uploadBatchResultZipToDrive({
        blob: zipResult.zipBlob,
        fileName: rescueFileName,
        description: desc,
        resumePayload: {
          type: "batch_share_rescue_upload",
          subType: "batch",
          shareHash: targetShareHash,
          shareTitle: effectiveTitle
        },
        onProgress: (pct) => {
          const clamped = Math.max(0, Math.min(100, Math.round(pct || 0)));
          setBatchExportProgress(56 + Math.round(clamped * 0.42), `上傳搶救備份 ${clamped}%（${sizeText}）…`);
        }
      });

      const clearedCount = await purgeShareLocalData(targetShareHash);
      stripShareParamsFromUrl();
      setBatchExportProgress(100, "已搶救上傳至雲端並清除本機暫存");
      try {
        if (typeof refreshAllBatchPhotoSlots === "function") await refreshAllBatchPhotoSlots();
      } catch {}

      const guideHtml = `
        <div style="font-size:13px;line-height:1.6;color:#1e293b;">
          <div style="background:#ecfdf5;border:1px solid #10b981;border-radius:6px;padding:8px 10px;color:#065f46;font-weight:700;margin-bottom:10px;">
            ✅ 已將 <strong>${filtered.records.length} 戶 / ${filtered.totalPhotos} 張現場照片</strong>（含離線排版報告）搶救上傳至您的個人 Google 雲端硬碟！
          </div>
          <div><strong>📁 存放位置：</strong>我的雲端硬碟根目錄</div>
          <div><strong>📦 檔案名稱：</strong><code>${escapeHtml(rescueFileName)}</code></div>
          <div style="margin:6px 0 10px;font-size:12px;color:#475569;">🗑️ 已自動清除本機留存的 <strong>${clearedCount} 張</strong>作廢分享暫存相片與巡查紀錄。</div>
          <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;padding:8px 10px;font-size:12px;color:#334155;">
            <strong>🖨️ 回公司電腦排版列印 3 步驟：</strong><br>
            1. 電腦開啟本地圖網頁 → 點「<strong>☁️ 雲端還原</strong>」一鍵下載此 ZIP（或開 Google 雲端硬碟下載）並解壓縮。<br>
            2. 資料夾內點兩下打開 <strong><code>現場拍照報告.html</code></strong>。<br>
            3. 可用電腦大螢幕調整順序／備註／總表，按右上角一鍵列印 PDF 交件！
          </div>
        </div>
      `;
      if (window.GlobalModal && window.GlobalModal.show) {
        window.GlobalModal.show({
          title: "☁️ 搶救上傳完成（已同步清除本機暫存）",
          content: guideHtml,
          type: "alert",
          confirmText: "知道了"
        });
      } else {
        showToast(`✅ 搶救備份已上傳至雲端並清除 ${clearedCount} 張暫存照片`);
      }
      return true;
    } catch (err) {
      console.error("作廢分享搶救上傳失敗：", err);
      if (!String(err?.message || "").includes("已取消")) {
        showToast("搶救上傳失敗：" + (err?.message || err) + "（本機相片已保留）", "error");
      }
      return false;
    } finally {
      setTimeout(() => hideBatchExportProgress(), 1500);
    }
  }

  window.__resumeBatchShareRescueUpload = async function(shareHash = "", shareTitle = "") {
    return rescueUploadRevokedSharePhotos(shareHash, shareTitle);
  };

  window.__exportBatchReportZipFromBackup = async function(rawRecords, photoEntries, options = {}) {
    if (!Array.isArray(rawRecords) || !rawRecords.length) {
      showToast("雲端備份檔案無有效電表資料", "dup");
      return null;
    }
    const clonedRecords = normalizeImportedRecords(rawRecords.map(r => ({ ...r, extra: r.extra ? { ...r.extra } : {} })));
    const validUids = new Set(clonedRecords.map(r => r.uid));
    const photosByUid = groupBatchPhotosByUid(Array.isArray(photoEntries) ? photoEntries : [], validUids);

    const prevIsShare = state.isReadOnlyShare;
    const prevShareTitle = state.shareTitle;
    let scope = null;
    try {
      state.isReadOnlyShare = false;
      state.shareTitle = "";
      scope = await promptBatchExportScope("zip", clonedRecords, photosByUid);
    } finally {
      state.isReadOnlyShare = prevIsShare;
      state.shareTitle = prevShareTitle;
    }
    if (!scope) return null;

    const filtered = filterBatchExportData(clonedRecords, photosByUid, scope);
    if (!filtered.totalPhotos) {
      showToast("所選範圍沒有任何照片可匯出！", "dup");
      return null;
    }

    try {
      setBatchExportProgress(5, "從雲端備份轉出報告 ZIP 中…");
      let zipRes;
      try {
        state.isReadOnlyShare = false;
        state.shareTitle = "";
        zipRes = await buildBatchReportZip(filtered, scope, (pct, msg) => {
          setBatchExportProgress(pct, msg);
          if (typeof options.onProgress === "function") options.onProgress(pct, msg);
        });
      } finally {
        state.isReadOnlyShare = prevIsShare;
        state.shareTitle = prevShareTitle;
      }

      const url = URL.createObjectURL(zipRes.zipBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = zipRes.downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 15000);
      setBatchExportProgress(100, "已完成報告 ZIP 轉出");
      showToast(`✅ 已直接轉出報告 ZIP：${zipRes.downloadName}`);
      return {
        downloadName: zipRes.downloadName,
        recordCount: filtered.records.length,
        photoCount: filtered.totalPhotos
      };
    } catch (err) {
      console.error("雲端備份轉出報告 ZIP 失敗：", err);
      showToast("轉出報告 ZIP 失敗：" + (err?.message || err), "error");
      return null;
    } finally {
      setTimeout(() => hideBatchExportProgress(), 1500);
    }
  };

  function generateOfflineHtmlReport(records, archivedFileMap, options = {}) {
    const pagesHtml = buildA4ReportPagesHtml(records, (r) => {
      if (archivedFileMap instanceof Map) {
        return archivedFileMap.get(r.uid) || [];
      }
      return [];
    }, options);
    const scopeTagHtml = options.scopeLabel
      ? `<span class="offline-scope-tag">📅 範圍：${escapeHtml(options.scopeLabel)}</span>`
      : "";

    const rawPhotosMap = options.rawPhotosByUid instanceof Map ? options.rawPhotosByUid : null;
    const initialRecords = (records || []).map((r, origIdx) => {
      let photos = [];
      if (rawPhotosMap && rawPhotosMap.has(r.uid)) {
        photos = (rawPhotosMap.get(r.uid) || []).map((p, idx) => ({
          id: p.id || `${r.uid}_${idx}`,
          src: p.src,
          soloPage: Boolean(p.soloPage),
          createdAt: Number(p.createdAt) || 0,
          timeStr: p.timeStr || "",
          dateKey: p.dateKey || getBatchPhotoDateKey(p),
          rotation: Number(p.rotation) || 0,
          note: p.note || "",
          hidden: false
        }));
      } else if (archivedFileMap instanceof Map) {
        const val = archivedFileMap.get(r.uid);
        const flat = Array.isArray(val)
          ? val
          : (val && Array.isArray(val.chunks) ? val.chunks.flat() : []);
        photos = flat.map((item, idx) => ({
          id: `${r.uid}_${idx}`,
          src: typeof item === "string" ? item : item?.src,
          soloPage: false,
          createdAt: 0,
          timeStr: "",
          dateKey: "unknown",
          rotation: 0,
          note: "",
          hidden: false
        })).filter(p => Boolean(p.src));
      }
      return {
        uid: r.uid || `rec_${origIdx}`,
        origIdx,
        seqNo: r.seqNo || (origIdx + 1),
        custNo: r.custNo || "",
        formattedCustNo: formatCustNo(r.custNo) || "--",
        addr: r.addr || "--",
        code: r.code || "--",
        pole: r.pole || "",
        hidden: false,
        photos
      };
    });

    const initialOrientation = options.paperOrientation === "landscape" ? "landscape" : "portrait";
    const safeJsonForHtml = JSON.stringify({
      version: 2,
      records: initialRecords,
      headerDatePrefix: options.headerDatePrefix || "日期",
      headerDateLabel: options.headerDateLabel || formatDateKeySlash(getTodayLocalDateKey()),
      scopeLabel: options.scopeLabel || "",
      reportTitle: options.reportTitle || "",
      inspectorName: "",
      sortBy: options.sortBy || "seq",
      layoutMode: options.layoutMode || "auto",
      paperOrientation: initialOrientation,
      includeCover: false,
      startPageOffset: 1,
      pageNumMode: "full",
      autoRotate: Boolean(state.a4AutoRotate),
      filterDate: "all",
      filterKeyword: ""
    })
      .replace(/</g, "\\u003c")
      .replace(/>/g, "\\u003e")
      .replace(/&/g, "\\u0026")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");

    return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
  <meta charset="UTF-8">
  <title>現場拍照報告</title>
  <style id="offlinePageSizeStyle">@page { size: A4 ${initialOrientation}; margin: 0; }</style>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Microsoft JhengHei", "Segoe UI", sans-serif;
      background: #f1f5f9;
      color: #1e293b;
      margin: 0;
      padding: 12px 16px 28px;
    }
    .offline-workspace {
      display: flex;
      align-items: flex-start;
      gap: 16px;
      max-width: 1620px;
      margin: 0 auto;
    }
    .offline-toc-sidebar {
      flex: 0 0 256px;
      width: 256px;
      position: sticky;
      top: 12px;
      max-height: calc(100vh - 24px);
      display: flex;
      flex-direction: column;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 12px;
      box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08);
      overflow: hidden;
      z-index: 900;
    }
    .offline-workspace.is-toc-collapsed .offline-toc-sidebar {
      display: none;
    }
    .offline-toc-head {
      padding: 10px 12px;
      border-bottom: 1px solid #e2e8f0;
      background: #f8fafc;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 13px;
      font-weight: 800;
      color: #0f766e;
    }
    .offline-toc-stat {
      font-size: 11px;
      font-weight: 700;
      color: #64748b;
    }
    .offline-toc-list {
      overflow-y: auto;
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .offline-toc-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      width: 100%;
      text-align: left;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 7px 9px;
      cursor: pointer;
      font-family: inherit;
      transition: background 0.12s, border-color 0.12s;
    }
    .offline-toc-item:hover {
      background: #f0fdfa;
      border-color: #99f6e4;
    }
    .offline-toc-item.is-skipped {
      background: #fffbeb;
      border-color: #fde68a;
      opacity: 0.85;
    }
    .offline-toc-item-main {
      min-width: 0;
      flex: 1;
    }
    .offline-toc-item-title {
      font-size: 12px;
      font-weight: 800;
      color: #0f172a;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .offline-toc-item-sub {
      font-size: 11px;
      color: #64748b;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 2px;
    }
    .offline-toc-badge {
      flex-shrink: 0;
      font-size: 11px;
      font-weight: 700;
      padding: 2px 7px;
      border-radius: 999px;
      background: #f1f5f9;
      color: #334155;
    }
    .offline-toc-badge.is-warn {
      background: #fef3c7;
      color: #92400e;
    }
    .offline-main-col {
      flex: 1 1 auto;
      min-width: 0;
    }
    .no-print {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-bottom: 14px;
      position: sticky;
      top: 10px;
      z-index: 1000;
    }
    .offline-toolbar-row {
      display: flex;
      flex-wrap: wrap;
      gap: 7px;
      align-items: center;
      justify-content: space-between;
      background: rgba(248, 250, 252, 0.94);
      backdrop-filter: blur(8px);
      border: 1px solid #cbd5e1;
      border-radius: 14px;
      padding: 8px 12px;
      box-shadow: 0 4px 14px rgba(15, 23, 42, 0.08);
    }
    .offline-toolbar-group {
      display: flex;
      flex-wrap: wrap;
      gap: 7px;
      align-items: center;
    }
    .offline-select-chip,
    .offline-input-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 20px;
      padding: 5px 10px;
      font-size: 12.5px;
      font-weight: 700;
      color: #334155;
      box-shadow: 0 2px 6px rgba(0,0,0,0.05);
    }
    .offline-select-chip select,
    .offline-input-chip input {
      border: none;
      background: transparent;
      font-size: 12.5px;
      font-weight: 700;
      color: #0f766e;
      outline: none;
      font-family: inherit;
    }
    .offline-select-chip select { cursor: pointer; }
    .offline-input-chip input { width: 128px; color: #0f172a; font-weight: 600; }
    .offline-input-chip input::placeholder { color: #94a3b8; font-weight: 500; }
    .offline-tool-btn {
      background: #ffffff;
      color: #334155;
      border: 1px solid #cbd5e1;
      border-radius: 20px;
      padding: 6px 12px;
      font-size: 12.5px;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 2px 6px rgba(0,0,0,0.06);
      font-family: inherit;
    }
    .offline-tool-btn:hover { background: #f8fafc; border-color: #94a3b8; }
    .offline-tool-btn.is-active {
      background: #f0fdfa;
      border-color: #0f766e;
      color: #0f766e;
    }
    .offline-tool-btn.is-warn {
      background: #fffbeb;
      border-color: #fcd34d;
      color: #92400e;
    }
    .offline-tool-btn.is-save {
      background: #eff6ff;
      border-color: #93c5fd;
      color: #1d4ed8;
    }
    .offline-tool-btn.is-save:hover { background: #dbeafe; }
    .offline-check-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 20px;
      padding: 5px 11px;
      font-size: 12.5px;
      font-weight: 700;
      color: #334155;
      cursor: pointer;
      user-select: none;
      box-shadow: 0 2px 6px rgba(0,0,0,0.05);
    }
    .offline-check-chip.is-checked {
      background: #f0fdfa;
      border-color: #0f766e;
      color: #0f766e;
    }
    .offline-check-chip input { accent-color: #0f766e; cursor: pointer; }
    .offline-rotate-toggle {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 20px;
      font-size: 12.5px;
      font-weight: 700;
      color: #334155;
      cursor: pointer;
      user-select: none;
      box-shadow: 0 2px 6px rgba(0,0,0,0.05);
    }
    .offline-rotate-toggle.is-checked {
      background: #f0fdfa;
      border-color: #0f766e;
      color: #0f766e;
    }
    .offline-rotate-toggle input {
      position: absolute;
      opacity: 0;
      width: 0;
      height: 0;
      pointer-events: none;
    }
    .offline-rotate-switch {
      position: relative;
      width: 32px;
      height: 18px;
      background: #cbd5e1;
      border-radius: 999px;
      transition: background 0.15s;
    }
    .offline-rotate-switch::after {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 14px;
      height: 14px;
      background: #ffffff;
      border-radius: 50%;
      transition: transform 0.15s;
    }
    .offline-rotate-toggle.is-checked .offline-rotate-switch {
      background: #0f766e;
    }
    .offline-rotate-toggle.is-checked .offline-rotate-switch::after {
      transform: translateX(14px);
    }
    .print-btn {
      background: #0f766e;
      color: #ffffff;
      border: none;
      border-radius: 20px;
      padding: 8px 18px;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 4px 10px rgba(0,0,0,0.15);
      transition: background 0.15s;
      font-family: inherit;
    }
    .print-btn:hover { background: #115e59; }
    .report-wrap {
      display: flex;
      flex-direction: column;
      gap: 16px;
      align-items: center;
    }
    .batch-a4-page {
      width: 297mm;
      height: 198mm;
      max-height: 198mm;
      page-break-after: always;
      break-after: page;
      page-break-inside: avoid;
      break-inside: avoid;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      padding: 6mm 10mm;
      border: 1px solid #94a3b8;
      background: #ffffff !important;
      box-shadow: 0 2px 8px rgba(0,0,0,0.06);
      overflow: hidden;
      box-sizing: border-box;
    }
    body.is-portrait .batch-a4-page {
      width: 210mm;
      height: 285mm;
      max-height: 285mm;
      padding: 7mm 9mm;
    }
    .batch-a4-page:last-child {
      page-break-after: avoid;
      break-after: avoid;
    }
    .batch-a4-header {
      flex: 0 0 auto;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
      border-bottom: 2px solid #0f766e;
      padding-bottom: 2mm;
      margin-bottom: 2.5mm;
    }
    .batch-a4-custom-title {
      font-size: 11pt;
      font-weight: 800;
      color: #0f172a;
      margin-bottom: 1mm;
    }
    .batch-a4-title {
      font-size: 14.5pt;
      font-weight: 700;
      color: #0f766e;
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }
    .batch-a4-meta-row {
      font-size: 9.5pt;
      color: #1e293b;
      font-weight: 600;
      display: flex;
      flex-wrap: wrap;
      gap: 4mm;
    }
    .offline-skip-rec-btn {
      background: #fef2f2;
      color: #b91c1c;
      border: 1px solid #fecaca;
      border-radius: 999px;
      padding: 2px 9px;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
      margin-top: 2px;
      font-family: inherit;
    }
    .offline-skip-rec-btn:hover { background: #fee2e2; }
    .batch-a4-photos-row {
      flex: 1 1 0;
      min-height: 0;
      width: 100%;
      display: grid;
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr;
      gap: 4mm;
      box-sizing: border-box;
    }
    body.is-portrait .batch-a4-photos-row:not(.is-single):not(.is-grid4) {
      grid-template-columns: 1fr;
      grid-template-rows: 1fr 1fr;
    }
    .batch-a4-photos-row.is-single {
      grid-template-columns: 1fr;
      grid-template-rows: 1fr;
    }
    .batch-a4-photos-row.is-grid4 {
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr 1fr;
      gap: 3.5mm;
    }
    .batch-a4-photo-box {
      position: relative;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      background: #f8fafc;
      display: flex;
      flex-direction: column;
      align-items: stretch;
      justify-content: center;
      overflow: hidden;
      height: 100%;
      min-height: 0;
      box-sizing: border-box;
    }
    .offline-photo-ctrl {
      position: absolute;
      top: 7px;
      right: 7px;
      z-index: 20;
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
      max-width: calc(100% - 14px);
      background: rgba(15, 23, 42, 0.8);
      backdrop-filter: blur(4px);
      padding: 4px 6px;
      border-radius: 999px;
      box-shadow: 0 2px 8px rgba(0,0,0,0.25);
    }
    .offline-photo-idx {
      color: #e2e8f0;
      font-size: 11px;
      font-weight: 800;
      padding: 0 4px;
    }
    .offline-ctrl-btn {
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
      border: 1px solid rgba(255, 255, 255, 0.25);
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      padding: 2px 7px;
      cursor: pointer;
      line-height: 1.35;
      font-family: inherit;
    }
    .offline-ctrl-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.28); }
    .offline-ctrl-btn:disabled { opacity: 0.35; cursor: not-allowed; }
    .offline-ctrl-btn.is-solo.is-active {
      background: #0284c7;
      border-color: #38bdf8;
    }
    .offline-ctrl-btn.is-rot.is-active {
      background: #7c3aed;
      border-color: #c4b5fd;
    }
    .offline-ctrl-btn.is-note.is-active {
      background: #d97706;
      border-color: #fcd34d;
    }
    .offline-ctrl-btn.is-hide:hover {
      background: rgba(220, 38, 38, 0.85);
      border-color: #fca5a5;
    }
    .batch-a4-photo-img-wrap {
      flex: 1 1 0;
      width: 100%;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      padding: 1mm;
      background: #ffffff;
    }
    .batch-a4-photo-img {
      width: 100%;
      height: 100%;
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
      cursor: zoom-in;
    }
    .offline-photo-note {
      flex: 0 0 auto;
      padding: 1.5mm 3mm;
      border-top: 1px solid #cbd5e1;
      background: #f8fafc;
      color: #0f172a;
      font-size: 9pt;
      font-weight: 600;
      line-height: 1.35;
      word-break: break-word;
    }
    .batch-a4-cover-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9pt;
      line-height: 1.28;
      margin-top: 1.5mm;
      table-layout: fixed;
    }
    .batch-a4-cover-table th,
    .batch-a4-cover-table td {
      border: 1px solid #cbd5e1;
      padding: 3px 5px;
      text-align: left;
      vertical-align: middle;
      word-break: break-word;
    }
    .batch-a4-cover-table th {
      background: #f0fdfa;
      color: #0f766e;
      font-weight: 800;
    }
    .batch-a4-cover-row {
      cursor: pointer;
    }
    .batch-a4-cover-row:hover td {
      background: #f8fafc;
    }
    .batch-a4-empty-photo {
      font-size: 13pt;
      color: #94a3b8;
      font-weight: 600;
    }
    .offline-scope-tag {
      background: #e0f2fe;
      color: #0369a1;
      border: 1px solid #bae6fd;
      padding: 5px 11px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
    }
    .offline-lightbox {
      position: fixed;
      inset: 0;
      z-index: 3000;
      background: rgba(15, 23, 42, 0.88);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 20px;
      gap: 12px;
    }
    .offline-lightbox[hidden] { display: none !important; }
    .offline-lightbox-stage {
      flex: 1 1 auto;
      min-height: 0;
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      position: relative;
      user-select: none;
    }
    .offline-lightbox-img {
      max-width: 86vw;
      max-height: 76vh;
      object-fit: contain;
      border-radius: 6px;
      box-shadow: 0 12px 36px rgba(0,0,0,0.45);
      background: #ffffff;
      user-select: none;
      -webkit-user-drag: none;
      transform-origin: center center;
      cursor: zoom-in;
    }
    .offline-lightbox-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 10px;
      background: rgba(30, 41, 59, 0.94);
      border: 1px solid rgba(148, 163, 184, 0.35);
      border-radius: 14px;
      padding: 10px 16px;
      color: #f8fafc;
      max-width: 92vw;
    }
    .offline-lightbox-meta {
      font-size: 13px;
      font-weight: 700;
    }
    .offline-lightbox-note {
      font-size: 12.5px;
      color: #fde68a;
      font-weight: 700;
    }
    .offline-note-modal {
      position: fixed;
      inset: 0;
      z-index: 3200;
      background: rgba(15, 23, 42, 0.55);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .offline-note-modal[hidden] { display: none !important; }
    .offline-note-card {
      width: 100%;
      max-width: 440px;
      background: #ffffff;
      border-radius: 14px;
      padding: 16px;
      box-shadow: 0 16px 40px rgba(15, 23, 42, 0.28);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .offline-note-card h3 {
      margin: 0;
      font-size: 15px;
      color: #0f172a;
    }
    .offline-note-card textarea {
      width: 100%;
      min-height: 78px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 9px 10px;
      font-family: inherit;
      font-size: 13px;
      resize: vertical;
    }
    .offline-note-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .offline-toast {
      position: fixed;
      bottom: 20px;
      right: 20px;
      z-index: 3500;
      background: #0f766e;
      color: #ffffff;
      padding: 10px 16px;
      border-radius: 10px;
      font-size: 13px;
      font-weight: 700;
      box-shadow: 0 10px 24px rgba(15, 23, 42, 0.24);
      max-width: 420px;
    }
    .offline-toast[hidden] { display: none !important; }
    @media print {
      body {
        background: #ffffff !important;
        padding: 0 !important;
        margin: 0 !important;
        width: 297mm !important;
      }
      body.is-portrait {
        width: 210mm !important;
      }
      .offline-workspace,
      .offline-main-col {
        display: block !important;
        max-width: none !important;
        width: auto !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      .no-print,
      .offline-photo-ctrl,
      .offline-toc-sidebar,
      .offline-skip-rec-btn,
      .offline-lightbox,
      .offline-note-modal,
      .offline-toast {
        display: none !important;
      }
      .report-wrap {
        display: block !important;
        width: 297mm !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      body.is-portrait .report-wrap {
        width: 210mm !important;
      }
      .batch-a4-page {
        box-shadow: none !important;
        border: none !important;
        margin: 0 !important;
        width: 297mm !important;
        height: 198mm !important;
        max-height: 198mm !important;
        page-break-after: always !important;
        break-after: page !important;
        page-break-inside: avoid !important;
        break-inside: avoid !important;
        box-sizing: border-box !important;
        padding: 6mm 10mm !important;
      }
      body.is-portrait .batch-a4-page {
        width: 210mm !important;
        height: 285mm !important;
        max-height: 285mm !important;
        padding: 7mm 9mm !important;
      }
      .batch-a4-page:last-child {
        page-break-after: avoid !important;
        break-after: avoid !important;
      }
      body.print-cover-only .batch-a4-page:not(.batch-a4-cover-page) {
        display: none !important;
      }
      body.print-cover-only .batch-a4-cover-page.is-last-cover {
        page-break-after: avoid !important;
        break-after: avoid !important;
      }
      .batch-a4-photo-img {
        cursor: default !important;
      }
    }
  </style>
</head>
<body${initialOrientation === "portrait" ? ' class="is-portrait"' : ""}>
  <div class="offline-workspace" id="offlineWorkspace">
    <aside class="offline-toc-sidebar no-print" id="offlineTocSidebar" aria-label="電表快速目錄">
      <div class="offline-toc-head">
        <span>📑 快速目錄</span>
        <span class="offline-toc-stat" id="offlineTocStat">0 戶</span>
      </div>
      <div class="offline-toc-list" id="offlineTocList"></div>
    </aside>

    <main class="offline-main-col">
      <div class="no-print">
        <div class="offline-toolbar-row">
          <div class="offline-toolbar-group">
            <button type="button" class="offline-tool-btn is-active" id="offlineTocToggleBtn" title="顯示/收合左側目錄">📑 目錄</button>
            ${scopeTagHtml}
            <label class="offline-select-chip" title="篩選拍照日期">
              <span>📅 日期</span>
              <select id="offlineDateFilterSelect">
                <option value="all">全部日期</option>
              </select>
            </label>
            <label class="offline-input-chip" title="搜尋編號、電號、地址或桿名">
              <span>🔍</span>
              <input type="search" id="offlineSearchInput" placeholder="電號 / 地址 / 桿名" />
            </label>
            <label class="offline-select-chip" title="切換報告電表頁次排序">
              <span>排序</span>
              <select id="offlineSortSelect">
                <option value="seq" ${options.sortBy === "seq" || !options.sortBy ? "selected" : ""}>清單原編號</option>
                <option value="date_seq" ${options.sortBy === "date_seq" ? "selected" : ""}>依拍照日期＋編號 (續印總表推)</option>
                <option value="photo_asc" ${options.sortBy === "photo_asc" ? "selected" : ""}>先拍先印</option>
                <option value="photo_desc" ${options.sortBy === "photo_desc" ? "selected" : ""}>後拍先印</option>
                <option value="custNo" ${options.sortBy === "custNo" ? "selected" : ""}>依電號</option>
              </select>
            </label>
            <label class="offline-select-chip" title="切換整批照片分頁版型">
              <span>排版</span>
              <select id="offlineLayoutSelect">
                <option value="auto" ${options.layoutMode === "auto" || !options.layoutMode ? "selected" : ""}>標準 2 張/頁</option>
                <option value="first_solo" ${options.layoutMode === "first_solo" ? "selected" : ""}>首張滿版 (1+2)</option>
                <option value="single" ${options.layoutMode === "single" ? "selected" : ""}>全部 1 張/頁</option>
                <option value="grid4" ${options.layoutMode === "grid4" ? "selected" : ""}>4 張/頁 (2×2 省紙)</option>
              </select>
            </label>
            <label class="offline-select-chip" title="切換 A4 紙張方向">
              <span>紙張</span>
              <select id="offlineOrientationSelect">
                <option value="portrait" ${initialOrientation === "portrait" ? "selected" : ""}>A4 直式</option>
                <option value="landscape" ${initialOrientation === "landscape" ? "selected" : ""}>A4 橫式</option>
              </select>
            </label>
            <label class="offline-input-chip" title="本文第一頁的起始頁碼（隔日續印時填接續頁碼，例如昨日印完70頁今天填71）">
              <span>頁碼起算</span>
              <input type="number" id="offlineStartPageInput" min="1" max="9999" value="1" style="width:52px;" />
            </label>
            <label class="offline-select-chip" title="頁碼顯示格式（跨天續印推薦選「僅印 第 X 頁」）">
              <span>頁碼</span>
              <select id="offlinePageNumModeSelect">
                <option value="full" selected>第 X 頁 / 共 Y 頁</option>
                <option value="simple">僅印 第 X 頁 (續印推)</option>
                <option value="hide">不印頁碼</option>
              </select>
            </label>
          </div>
          <div class="offline-toolbar-group">
            <label class="offline-input-chip" title="可自訂印在每頁上方的報告標題（留白不印出）">
              <span>🏷️ 標題</span>
              <input type="text" id="offlineTitleInput" placeholder="選填報告標題" />
            </label>
            <label class="offline-input-chip" title="可填入巡查人員姓名（留白不印出）">
              <span>👤 人員</span>
              <input type="text" id="offlineInspectorInput" placeholder="選填巡查人員" style="width:92px;" />
            </label>
            <label class="offline-check-chip" id="offlineCoverLabel" title="在第一頁加入各戶彙整目錄總表">
              <input type="checkbox" id="offlineCoverChk" />
              <span>📋 附總表封面</span>
            </label>
            <label class="offline-rotate-toggle ${state.a4AutoRotate ? 'is-checked' : ''}" id="offlineRotateLabel" title="自動依格位方向轉向放大">
              <input type="checkbox" id="offlineAutoRotateChk" ${state.a4AutoRotate ? 'checked' : ''} />
              <span class="offline-rotate-switch" aria-hidden="true"></span>
              <span>🔄 智慧轉向</span>
            </label>
            <button type="button" class="offline-tool-btn is-warn" id="offlineRestoreHiddenBtn" hidden>👁️ 還原略過 (0)</button>
            <button type="button" class="offline-tool-btn" id="offlineResetBtn" title="回復為匯出時的初始順序與排版">↩️ 回復預設</button>
            <button type="button" class="offline-tool-btn is-save" id="offlineSaveHtmlBtn" title="將目前順序、旋轉、備註與排版存成新的 HTML">💾 另存已排版.html</button>
            <button type="button" class="offline-tool-btn is-save" id="offlinePrintCoverOnlyBtn" hidden title="只列印彙整目錄總表封面（不重印後方已印好的照片頁）">🖨️ 僅印總表</button>
            <button type="button" class="print-btn" onclick="window.print()">🖨️ 一鍵列印 / PDF</button>
          </div>
        </div>
      </div>

      <div class="report-wrap" id="offlineReportWrap">
        ${pagesHtml}
      </div>
    </main>
  </div>

  <div class="offline-lightbox no-print" id="offlineLightbox" hidden role="dialog" aria-modal="true" aria-label="相片放大檢視">
    <div class="offline-lightbox-stage" id="offlineLightboxStage">
      <img class="offline-lightbox-img" id="offlineLightboxImg" src="" alt="放大檢視" draggable="false" />
    </div>
    <div class="offline-lightbox-bar">
      <span class="offline-lightbox-meta" id="offlineLightboxMeta"></span>
      <span class="offline-lightbox-note" id="offlineLightboxNote" hidden></span>
      <button type="button" class="offline-ctrl-btn" id="offlineLightboxZoomOutBtn" title="縮小 (-)">－</button>
      <button type="button" class="offline-ctrl-btn" id="offlineLightboxZoomResetBtn" title="重設縮放 100% (0)">100%</button>
      <button type="button" class="offline-ctrl-btn" id="offlineLightboxZoomInBtn" title="放大 (+)；支援滑鼠滾輪縮放、拖曳平移">＋</button>
      <button type="button" class="offline-ctrl-btn" id="offlineLightboxRotateBtn">↻ 旋轉 90°</button>
      <button type="button" class="offline-ctrl-btn" id="offlineLightboxNoteBtn">✎ 編輯備註</button>
      <button type="button" class="offline-ctrl-btn is-hide" id="offlineLightboxCloseBtn">✕ 關閉 (ESC)</button>
    </div>
  </div>

  <div class="offline-note-modal no-print" id="offlineNoteModal" hidden role="dialog" aria-modal="true" aria-labelledby="offlineNoteModalTitle">
    <div class="offline-note-card">
      <h3 id="offlineNoteModalTitle">✎ 編輯相片補註說明</h3>
      <textarea id="offlineNoteInput" placeholder="輸入補註文字（例如：表號異常、封印鬆脫；留空則列印時不佔空間）"></textarea>
      <div class="offline-note-actions">
        <button type="button" class="offline-tool-btn" id="offlineNoteClearBtn">清除</button>
        <button type="button" class="offline-tool-btn" id="offlineNoteCancelBtn">取消</button>
        <button type="button" class="print-btn" id="offlineNoteSaveBtn" style="padding:7px 16px;font-size:12.5px;">儲存備註</button>
      </div>
    </div>
  </div>

  <div class="offline-toast no-print" id="offlineToast" hidden></div>

  <script id="offlineInitialData" type="application/json">${safeJsonForHtml}</script>
  <script>
    (function() {
      const dataEl = document.getElementById("offlineInitialData");
      const INITIAL_DATA = JSON.parse(dataEl ? dataEl.textContent : "{}");

      function normalizeState(raw) {
        const s = JSON.parse(JSON.stringify(raw || {}));
        s.records = (s.records || []).map((r, idx) => ({
          uid: r.uid || ("rec_" + idx),
          origIdx: Number.isFinite(Number(r.origIdx)) ? Number(r.origIdx) : idx,
          seqNo: r.seqNo || (idx + 1),
          custNo: r.custNo || "",
          formattedCustNo: r.formattedCustNo || r.custNo || "--",
          addr: r.addr || "--",
          code: r.code || "--",
          pole: r.pole || "",
          hidden: Boolean(r.hidden),
          photos: (r.photos || []).map((p, pIdx) => ({
            id: p.id || ((r.uid || ("rec_" + idx)) + "_" + pIdx),
            src: p.src || "",
            soloPage: Boolean(p.soloPage),
            createdAt: Number(p.createdAt) || 0,
            timeStr: p.timeStr || "",
            dateKey: p.dateKey || ((p.timeStr || "").slice(0, 10) || "unknown"),
            rotation: (((Number(p.rotation) || 0) % 360) + 360) % 360,
            note: p.note || "",
            hidden: Boolean(p.hidden)
          }))
        }));
        s.headerDatePrefix = s.headerDatePrefix || "日期";
        s.headerDateLabel = s.headerDateLabel || "";
        s.reportTitle = s.reportTitle || "";
        s.inspectorName = s.inspectorName || "";
        s.sortBy = s.sortBy || "seq";
        s.layoutMode = s.layoutMode || "auto";
        s.paperOrientation = s.paperOrientation === "landscape" ? "landscape" : "portrait";
        s.includeCover = Boolean(s.includeCover);
        const rawOffset = parseInt(s.startPageOffset, 10);
        s.startPageOffset = (Number.isFinite(rawOffset) && rawOffset >= 1) ? rawOffset : 1;
        s.pageNumMode = (s.pageNumMode === "simple" || s.pageNumMode === "hide") ? s.pageNumMode : "full";
        s.autoRotate = Boolean(s.autoRotate);
        s.filterDate = s.filterDate || "all";
        s.filterKeyword = s.filterKeyword || "";
        return s;
      }

      const DEFAULT_STATE = normalizeState(INITIAL_DATA);
      let docState = normalizeState(INITIAL_DATA);

      const workspaceEl = document.getElementById("offlineWorkspace");
      const tocToggleBtn = document.getElementById("offlineTocToggleBtn");
      const tocListEl = document.getElementById("offlineTocList");
      const tocStatEl = document.getElementById("offlineTocStat");
      const pageSizeStyleEl = document.getElementById("offlinePageSizeStyle");
      const wrapEl = document.getElementById("offlineReportWrap");
      const dateFilterSel = document.getElementById("offlineDateFilterSelect");
      const searchInput = document.getElementById("offlineSearchInput");
      const sortSel = document.getElementById("offlineSortSelect");
      const layoutSel = document.getElementById("offlineLayoutSelect");
      const orientSel = document.getElementById("offlineOrientationSelect");
      const startPageInput = document.getElementById("offlineStartPageInput");
      const pageNumModeSel = document.getElementById("offlinePageNumModeSelect");
      const titleInput = document.getElementById("offlineTitleInput");
      const inspectorInput = document.getElementById("offlineInspectorInput");
      const coverChk = document.getElementById("offlineCoverChk");
      const coverLbl = document.getElementById("offlineCoverLabel");
      const restoreBtn = document.getElementById("offlineRestoreHiddenBtn");
      const resetBtn = document.getElementById("offlineResetBtn");
      const saveHtmlBtn = document.getElementById("offlineSaveHtmlBtn");
      const printCoverOnlyBtn = document.getElementById("offlinePrintCoverOnlyBtn");
      const chk = document.getElementById("offlineAutoRotateChk");
      const lbl = document.getElementById("offlineRotateLabel");

      const lightboxEl = document.getElementById("offlineLightbox");
      const lightboxStageEl = document.getElementById("offlineLightboxStage");
      const lightboxImgEl = document.getElementById("offlineLightboxImg");
      const lightboxMetaEl = document.getElementById("offlineLightboxMeta");
      const lightboxNoteEl = document.getElementById("offlineLightboxNote");
      const lightboxZoomOutBtn = document.getElementById("offlineLightboxZoomOutBtn");
      const lightboxZoomResetBtn = document.getElementById("offlineLightboxZoomResetBtn");
      const lightboxZoomInBtn = document.getElementById("offlineLightboxZoomInBtn");
      const lightboxRotateBtn = document.getElementById("offlineLightboxRotateBtn");
      const lightboxNoteBtn = document.getElementById("offlineLightboxNoteBtn");
      const lightboxCloseBtn = document.getElementById("offlineLightboxCloseBtn");

      const noteModalEl = document.getElementById("offlineNoteModal");
      const noteInputEl = document.getElementById("offlineNoteInput");
      const noteSaveBtn = document.getElementById("offlineNoteSaveBtn");
      const noteClearBtn = document.getElementById("offlineNoteClearBtn");
      const noteCancelBtn = document.getElementById("offlineNoteCancelBtn");
      const toastEl = document.getElementById("offlineToast");

      let activeLightboxTarget = null;
      let activeNoteTarget = null;
      let toastTimer = null;
      let lbZoom = 1;
      let lbPanX = 0;
      let lbPanY = 0;
      let lbDragging = false;
      let lbDidDrag = false;
      let lbDragStartX = 0;
      let lbDragStartY = 0;
      let lbDragBasePanX = 0;
      let lbDragBasePanY = 0;

      if (window.innerWidth < 1280 && workspaceEl && tocToggleBtn) {
        workspaceEl.classList.add("is-toc-collapsed");
        tocToggleBtn.classList.remove("is-active");
      }

      function showOfflineToast(msg) {
        if (!toastEl) return;
        toastEl.textContent = msg;
        toastEl.hidden = false;
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { toastEl.hidden = true; }, 4500);
      }

      function esc(str) {
        return String(str == null ? "" : str)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      }

      function applyPaperOrientation(orientation) {
        const isPortrait = orientation === "portrait";
        docState.paperOrientation = isPortrait ? "portrait" : "landscape";
        if (pageSizeStyleEl) {
          pageSizeStyleEl.textContent = isPortrait
            ? "@page { size: A4 portrait; margin: 0; }"
            : "@page { size: A4 landscape; margin: 0; }";
        }
        document.body.classList.toggle("is-portrait", isPortrait);
        if (orientSel) orientSel.value = docState.paperOrientation;
      }

      function isPhotoVisibleUnderFilter(photo) {
        if (!photo || photo.hidden || !photo.src) return false;
        if (docState.filterDate && docState.filterDate !== "all") {
          const dk = photo.dateKey || "unknown";
          if (dk !== docState.filterDate) return false;
        }
        return true;
      }

      function isRecordMatchingSearch(rec) {
        const kw = String(docState.filterKeyword || "").normalize("NFKC").trim().toLowerCase();
        if (!kw) return true;
        const kwCompact = kw.replace(/[-_\s\u3000]+/g, "");
        const hay = [rec.seqNo, rec.custNo, rec.formattedCustNo, rec.addr, rec.code, rec.pole].join(" ").normalize("NFKC").toLowerCase();
        if (hay.includes(kw)) return true;
        return Boolean(kwCompact) && hay.replace(/[-_\s\u3000]+/g, "").includes(kwCompact);
      }

      function paginateOfflinePhotos(photos, layoutMode) {
        const list = (photos || []).filter(p => p && !p.hidden && p.src);
        if (!list.length) return [];
        if (layoutMode === "single") return list.map(p => [p]);
        const maxPerChunk = layoutMode === "grid4" ? 4 : 2;
        const splitChunk = (items) => {
          const chunks = [];
          let buf = [];
          for (let i = 0; i < items.length; i++) {
            const item = items[i];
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
        };
        if (layoutMode === "first_solo" && list.length >= 3) {
          return [[list[0]], ...splitChunk(list.slice(1))];
        }
        return splitChunk(list);
      }

      function sortOfflineRecords(records, sortBy) {
        const arr = [...(records || [])];
        if (sortBy === "date_seq") {
          const getDateKey = (rec) => {
            const keys = (rec.photos || [])
              .filter(p => !p.hidden && p.dateKey && p.dateKey !== "unknown")
              .map(p => String(p.dateKey))
              .sort();
            return keys.length ? keys[0] : "9999-99-99";
          };
          arr.sort((a, b) => {
            const da = getDateKey(a), db = getDateKey(b);
            if (da !== db) return da.localeCompare(db);
            return (Number(a.seqNo) || a.origIdx) - (Number(b.seqNo) || b.origIdx);
          });
        } else if (sortBy === "photo_asc" || sortBy === "photo_desc") {
          const getTime = (rec) => {
            const times = (rec.photos || []).filter(p => !p.hidden).map(p => Number(p.createdAt) || 0).filter(t => t > 0);
            if (!times.length) return null;
            return sortBy === "photo_asc" ? Math.min(...times) : Math.max(...times);
          };
          arr.sort((a, b) => {
            const ta = getTime(a), tb = getTime(b);
            if (ta !== null && tb !== null && ta !== tb) return sortBy === "photo_asc" ? (ta - tb) : (tb - ta);
            if (ta !== null && tb === null) return -1;
            if (ta === null && tb !== null) return 1;
            return (Number(a.seqNo) || a.origIdx) - (Number(b.seqNo) || b.origIdx);
          });
        } else if (sortBy === "custNo") {
          arr.sort((a, b) => {
            const cmp = String(a.custNo || "").localeCompare(String(b.custNo || ""), "zh-Hant", { numeric: true });
            if (cmp !== 0) return cmp;
            return (Number(a.seqNo) || a.origIdx) - (Number(b.seqNo) || b.origIdx);
          });
        } else {
          arr.sort((a, b) => a.origIdx - b.origIdx);
        }
        return arr;
      }

      function populateDateFilterOptions() {
        if (!dateFilterSel) return;
        const counts = new Map();
        docState.records.forEach(r => {
          (r.photos || []).forEach(p => {
            if (!p.hidden && p.src) {
              const dk = p.dateKey || "unknown";
              counts.set(dk, (counts.get(dk) || 0) + 1);
            }
          });
        });
        const sortedKeys = Array.from(counts.keys()).sort((a, b) => {
          if (a === "unknown") return 1;
          if (b === "unknown") return -1;
          return b.localeCompare(a);
        });
        const prev = docState.filterDate || "all";
        let totalActive = 0;
        counts.forEach(v => { totalActive += v; });
        const opts = [\`<option value="all">全部日期 (\${totalActive})</option>\`];
        sortedKeys.forEach(dk => {
          const label = dk === "unknown" ? "未註記日期" : dk;
          opts.push(\`<option value="\${esc(dk)}">\${esc(label)} (\${counts.get(dk)})</option>\`);
        });
        dateFilterSel.innerHTML = opts.join("");
        if (prev !== "all" && !counts.has(prev)) {
          docState.filterDate = "all";
        }
        dateFilterSel.value = docState.filterDate;
      }

      function applyOfflineTransforms(enabled) {
        docState.autoRotate = Boolean(enabled);
        if (lbl) lbl.classList.toggle("is-checked", docState.autoRotate);
        document.querySelectorAll(".batch-a4-photos-row").forEach(row => {
          row.querySelectorAll(".batch-a4-photo-img-wrap").forEach(wrap => {
            const img = wrap.querySelector("img.batch-a4-photo-img");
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
              const needsAuto = Boolean(enabled) && effW !== effH && ((bw > bh) !== (effW > effH));
              const totalDeg = (manualRot + (needsAuto ? 90 : 0)) % 360;

              if (totalDeg === 90 || totalDeg === 270) {
                const s = Math.min(bw / nh, bh / nw);
                img.style.width = (nw * s).toFixed(1) + "px";
                img.style.height = (nh * s).toFixed(1) + "px";
                img.style.maxWidth = "none";
                img.style.maxHeight = "none";
                img.style.flex = "0 0 auto";
                img.style.transform = \`rotate(\${totalDeg}deg)\`;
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
        });
      }

      function renderPhotoBoxHtml(rec, photo, visIdx, visTotal) {
        const uidAttr = esc(rec.uid);
        const pidAttr = esc(photo.id);
        const soloActive = photo.soloPage ? "is-active" : "";
        const soloLabel = photo.soloPage ? "✓ 獨佔滿版" : "🖼️ 獨佔";
        const rot = (((Number(photo.rotation) || 0) % 360) + 360) % 360;
        const rotActive = rot > 0 ? "is-active" : "";
        const rotLabel = rot > 0 ? \`↻ \${rot}°\` : "↻";
        const noteText = String(photo.note || "").trim();
        const noteActive = noteText ? "is-active" : "";
        const noteLabel = noteText ? "✎ 已註" : "✎ 備註";
        const noteHtml = noteText
          ? \`<div class="offline-photo-note">\${esc(noteText)}</div>\`
          : "";
        return \`
          <div class="batch-a4-photo-box">
            <div class="offline-photo-ctrl no-print">
              <span class="offline-photo-idx">#\${visIdx + 1}</span>
              <button type="button" class="offline-ctrl-btn" data-act="prev" data-uid="\${uidAttr}" data-pid="\${pidAttr}" \${visIdx <= 0 ? "disabled" : ""} title="往前移一格">◀</button>
              <button type="button" class="offline-ctrl-btn" data-act="next" data-uid="\${uidAttr}" data-pid="\${pidAttr}" \${visIdx >= visTotal - 1 ? "disabled" : ""} title="往後移一格">▶</button>
              <button type="button" class="offline-ctrl-btn is-rot \${rotActive}" data-act="rotate" data-uid="\${uidAttr}" data-pid="\${pidAttr}" title="順時針手動旋轉 90°">\${rotLabel}</button>
              <button type="button" class="offline-ctrl-btn is-note \${noteActive}" data-act="note" data-uid="\${uidAttr}" data-pid="\${pidAttr}" title="編輯單張照片補註說明">\${noteLabel}</button>
              <button type="button" class="offline-ctrl-btn is-solo \${soloActive}" data-act="solo" data-uid="\${uidAttr}" data-pid="\${pidAttr}" title="切換此照片獨佔 A4 滿版一頁">\${soloLabel}</button>
              <button type="button" class="offline-ctrl-btn is-hide" data-act="hide" data-uid="\${uidAttr}" data-pid="\${pidAttr}" title="暫時略過不印（不刪原圖）">✕ 略過</button>
            </div>
            <div class="batch-a4-photo-img-wrap">
              <img class="batch-a4-photo-img" src="\${esc(photo.src)}" data-uid="\${uidAttr}" data-pid="\${pidAttr}" data-rotation="\${rot}" alt="照片\${visIdx + 1}" title="點擊放大檢視" />
            </div>
            \${noteHtml}
          </div>
        \`;
      }

      function calcTextVisualLen(str) {
        let len = 0;
        const s = String(str || "");
        for (let i = 0; i < s.length; i++) {
          len += s.charCodeAt(i) > 255 ? 1 : 0.55;
        }
        return len;
      }

      function paginateCoverBlocks(blocks, isPortrait) {
        if (!blocks || !blocks.length) return [];
        const addrCap = isPortrait ? 18 : 28;
        const codeCap = isPortrait ? 13 : 20;
        const budget = isPortrait ? 34.5 : 22.5;
        const pages = [];
        let cur = [];
        let used = 0;
        blocks.forEach((b) => {
          const rec = b.rec || {};
          const addrLines = Math.max(1, Math.ceil(calcTextVisualLen(rec.addr) / addrCap));
          const codeStr = String(rec.code || "") + (rec.pole ? " (" + rec.pole + ")" : "");
          const codeLines = Math.max(1, Math.ceil(calcTextVisualLen(codeStr) / codeCap));
          const cost = 1 + (Math.max(addrLines, codeLines) - 1) * 0.65;
          if (cur.length > 0 && used + cost > budget) {
            pages.push(cur);
            cur = [];
            used = 0;
          }
          cur.push(b);
          used += cost;
        });
        if (cur.length) pages.push(cur);
        return pages;
      }

      function renderCoverPagesHtml(summaryPageChunks, totalRecordsCount, totalPhotosSum) {
        const coverPageCount = (summaryPageChunks || []).length;
        if (!coverPageCount) return "";
        const customTitle = String(docState.reportTitle || "").trim();
        const inspector = String(docState.inspectorName || "").trim();
        const mainTitle = customTitle ? \`\${customTitle} — 彙整目錄總表\` : "現場拍照 — 彙整目錄總表";
        const inspectorSpan = inspector ? \`<span>巡查人員：<strong>\${esc(inspector)}</strong></span>\` : "";
        const hidePageNums = docState.pageNumMode === "hide";
        return summaryPageChunks.map((slice, cIdx) => {
          const isLastCover = cIdx === coverPageCount - 1;
          const rowsHtml = slice.map(row => \`
            <tr class="batch-a4-cover-row" data-jump-uid="\${esc(row.rec.uid)}">
              <td style="text-align:center;font-weight:700;">#\${esc(row.rec.seqNo)}</td>
              <td style="font-weight:700;">\${esc(row.rec.formattedCustNo)}</td>
              <td>\${esc(row.rec.addr)}</td>
              <td>\${esc(row.rec.code)}\${row.rec.pole ? " (" + esc(row.rec.pole) + ")" : ""}</td>
              <td style="text-align:center;">\${row.photoCount} 張</td>
              <td>\${esc(row.dateSummary)}</td>
              \${hidePageNums ? "" : \`<td style="text-align:center;font-weight:700;color:#0f766e;">\${esc(row.pageRangeText)}</td>\`}
            </tr>
          \`).join("");
          return \`
            <div class="batch-a4-page batch-a4-cover-page \${isLastCover ? 'is-last-cover' : ''}">
              <div class="batch-a4-header">
                <div>
                  <div class="batch-a4-title">\${esc(mainTitle)}</div>
                  <div class="batch-a4-meta-row" style="margin-top:1.5mm;">
                    <span>彙整戶數：<strong>\${totalRecordsCount} 戶</strong></span>
                    <span>總照片數：<strong>\${totalPhotosSum} 張</strong></span>
                    \${inspectorSpan}
                  </div>
                </div>
                <div style="text-align:right;font-size:9.5pt;color:#475569;">
                  <div>\${esc(docState.headerDatePrefix)}：<strong>\${esc(docState.headerDateLabel)}</strong></div>
                  <div style="font-size:9pt;color:#64748b;margin-top:1mm;">目錄 第 \${cIdx + 1} 頁 / 共 \${coverPageCount} 頁</div>
                </div>
              </div>
              <div style="flex:1 1 0;min-height:0;overflow:hidden;">
                <table class="batch-a4-cover-table">
                  <thead>
                    <tr>
                      <th style="width:6%;text-align:center;">序號</th>
                      <th style="width:14%;">電號</th>
                      <th style="width:\${hidePageNums ? '45%' : '36%'};">用電地址</th>
                      <th style="width:19%;">圖號 / 桿名</th>
                      <th style="width:6%;text-align:center;">張數</th>
                      <th style="width:10%;">拍攝日期</th>
                      \${hidePageNums ? "" : '<th style="width:9%;text-align:center;">頁碼</th>'}
                    </tr>
                  </thead>
                  <tbody>\${rowsHtml}</tbody>
                </table>
              </div>
            </div>
          \`;
        }).join("");
      }

      function renderTocSidebar(orderedAllRecs, summaryByUid) {
        if (!tocListEl || !tocStatEl) return;
        const activeCount = summaryByUid.size;
        const totalCount = orderedAllRecs.length;
        tocStatEl.textContent = \`\${activeCount}/\${totalCount} 戶\`;
        tocListEl.innerHTML = orderedAllRecs.map(rec => {
          const info = summaryByUid.get(rec.uid);
          if (rec.hidden) {
            return \`
              <button type="button" class="offline-toc-item is-skipped" data-toc-restore="\${esc(rec.uid)}" title="點擊還原此戶">
                <div class="offline-toc-item-main">
                  <div class="offline-toc-item-title">#\${esc(rec.seqNo)} · \${esc(rec.formattedCustNo)}</div>
                  <div class="offline-toc-item-sub">\${esc(rec.addr)}</div>
                </div>
                <span class="offline-toc-badge is-warn">已略過 ↺</span>
              </button>
            \`;
          }
          if (!info) return "";
          const badgeText = docState.pageNumMode === "hide"
            ? \`\${info.photoCount}張\`
            : \`\${info.photoCount}張 · P\${info.startPage}\`;
          return \`
            <button type="button" class="offline-toc-item" data-toc-uid="\${esc(rec.uid)}" title="跳轉至\${docState.pageNumMode === "hide" ? "#" + esc(rec.seqNo) : esc(info.pageRangeText)}">
              <div class="offline-toc-item-main">
                <div class="offline-toc-item-title">#\${esc(rec.seqNo)} · \${esc(rec.formattedCustNo)}</div>
                <div class="offline-toc-item-sub">\${esc(rec.addr)}</div>
              </div>
              <span class="offline-toc-badge">\${badgeText}</span>
            </button>
          \`;
        }).join("");
      }

      function syncToolbarControls() {
        if (sortSel) sortSel.value = docState.sortBy || "seq";
        if (layoutSel) layoutSel.value = docState.layoutMode || "auto";
        if (orientSel) orientSel.value = docState.paperOrientation || "landscape";
        if (startPageInput && document.activeElement !== startPageInput) {
          startPageInput.value = String(Math.max(1, parseInt(docState.startPageOffset, 10) || 1));
        }
        if (pageNumModeSel) pageNumModeSel.value = docState.pageNumMode || "full";
        if (titleInput && titleInput.value !== (docState.reportTitle || "")) {
          titleInput.value = docState.reportTitle || "";
        }
        if (inspectorInput && inspectorInput.value !== (docState.inspectorName || "")) {
          inspectorInput.value = docState.inspectorName || "";
        }
        if (searchInput && searchInput.value !== (docState.filterKeyword || "")) {
          searchInput.value = docState.filterKeyword || "";
        }
        if (coverChk) coverChk.checked = Boolean(docState.includeCover);
        if (coverLbl) coverLbl.classList.toggle("is-checked", Boolean(docState.includeCover));
        if (chk) chk.checked = Boolean(docState.autoRotate);
        if (lbl) lbl.classList.toggle("is-checked", Boolean(docState.autoRotate));
        const customTitle = String(docState.reportTitle || "").trim();
        document.title = customTitle || "現場拍照報告";
      }

      function renderOfflineReport() {
        applyPaperOrientation(docState.paperOrientation);
        populateDateFilterOptions();
        syncToolbarControls();

        const orderedRecs = sortOfflineRecords(docState.records, docState.sortBy);
        const contentPages = [];
        const activeRecordBlocks = [];
        let hiddenPhotoCount = 0;
        let hiddenRecCount = 0;

        orderedRecs.forEach((rec) => {
          const allRecPhotos = rec.photos || [];
          hiddenPhotoCount += allRecPhotos.filter(p => p.hidden).length;
          if (rec.hidden) {
            hiddenRecCount++;
            return;
          }
          if (!isRecordMatchingSearch(rec)) return;

          const visPhotos = allRecPhotos.filter(isPhotoVisibleUnderFilter);
          const visIndexMap = new Map(visPhotos.map((p, idx) => [p.id, idx]));
          const chunks = paginateOfflinePhotos(visPhotos, docState.layoutMode);
          if (!chunks.length) {
            if (!allRecPhotos.length && docState.filterDate === "all") {
              activeRecordBlocks.push({ rec, visPhotos: [], chunks: [[]], visIndexMap, isEmptyNoPhoto: true });
            }
            return;
          }
          activeRecordBlocks.push({ rec, visPhotos, chunks, visIndexMap, isEmptyNoPhoto: false });
        });

        const coverChunks = (docState.includeCover && activeRecordBlocks.length > 0)
          ? paginateCoverBlocks(activeRecordBlocks, docState.paperOrientation === "portrait")
          : [];
        const coverPageCount = coverChunks.length;
        if (printCoverOnlyBtn) {
          printCoverOnlyBtn.hidden = !(docState.includeCover && coverPageCount > 0);
        }

        const basePageNo = Math.max(1, parseInt(docState.startPageOffset, 10) || 1);
        const summaryRows = [];
        const summaryByUid = new Map();
        let totalVisiblePhotosCount = 0;
        let contentCursor = 0;
        activeRecordBlocks.forEach((block) => {
          const startPage = basePageNo + contentCursor;
          const pageSpan = block.chunks.length;
          const endPage = startPage + pageSpan - 1;
          const pageRangeText = startPage === endPage ? \`第 \${startPage} 頁\` : \`第 \${startPage}~\${endPage} 頁\`;
          const dateSet = Array.from(new Set(
            block.visPhotos.map(p => p.dateKey).filter(k => k && k !== "unknown")
          )).sort();
          const dateSummary = dateSet.length ? dateSet.join("、") : "--";
          totalVisiblePhotosCount += block.visPhotos.length;
          const rowInfo = {
            rec: block.rec,
            photoCount: block.visPhotos.length,
            startPage,
            endPage,
            pageRangeText,
            dateSummary
          };
          summaryRows.push(rowInfo);
          summaryByUid.set(block.rec.uid, rowInfo);

          block.chunks.forEach((chunk, subIdx) => {
            contentPages.push({
              rec: block.rec,
              chunk: block.isEmptyNoPhoto ? [] : chunk,
              subIdx,
              totalSub: block.chunks.length,
              totalPhotos: block.visPhotos.length,
              visTotal: block.visPhotos.length,
              visIndexMap: block.visIndexMap
            });
          });
          contentCursor += pageSpan;
        });

        const totalHidden = hiddenRecCount + hiddenPhotoCount;
        if (restoreBtn) {
          restoreBtn.hidden = totalHidden === 0;
          const parts = [];
          if (hiddenRecCount > 0) parts.push(\`\${hiddenRecCount}戶\`);
          if (hiddenPhotoCount > 0) parts.push(\`\${hiddenPhotoCount}張\`);
          restoreBtn.textContent = \`👁️ 還原略過 (\${parts.join("/")})\`;
        }

        renderTocSidebar(orderedRecs, summaryByUid);

        const contentTotalPages = contentPages.length;
        if (!contentTotalPages && !coverPageCount) {
          wrapEl.innerHTML = '<div style="padding:40px;text-align:center;color:#64748b;font-weight:700;">目前篩選條件或略過設定後無可列印的頁面，請調整日期／搜尋關鍵字，或點擊上方「👁️ 還原略過」／「↩️ 回復預設」。</div>';
          return;
        }

        const customTitle = String(docState.reportTitle || "").trim();
        const inspector = String(docState.inspectorName || "").trim();
        const summaryPageChunks = coverChunks.map(c => c.map(b => summaryByUid.get(b.rec.uid)).filter(Boolean));
        const coverHtml = renderCoverPagesHtml(summaryPageChunks, summaryRows.length, totalVisiblePhotosCount);
        const lastPageNo = basePageNo + contentTotalPages - 1;

        const bodyHtml = contentPages.map((item, globalIdx) => {
          const { rec, chunk, subIdx, totalSub, totalPhotos, visTotal, visIndexMap } = item;
          let rowHtml = "";
          if (!chunk.length) {
            rowHtml = \`
              <div class="batch-a4-photos-row is-single">
                <div class="batch-a4-photo-box is-empty-status" style="flex-direction:column;justify-content:center;align-items:center;background:#f8fafc;gap:8px;text-align:center;">
                  <div style="font-size:16pt;font-weight:700;color:#64748b;">無拍照記錄</div>
                </div>
              </div>
            \`;
          } else if (chunk.length === 1) {
            const p0 = chunk[0];
            rowHtml = \`<div class="batch-a4-photos-row is-single">\${renderPhotoBoxHtml(rec, p0, visIndexMap.get(p0.id) || 0, visTotal)}</div>\`;
          } else {
            const rowCls = chunk.length > 2 ? "batch-a4-photos-row is-grid4" : "batch-a4-photos-row";
            rowHtml = \`<div class="\${rowCls}">\${chunk.map((p, idx) => renderPhotoBoxHtml(rec, p, visIndexMap.get(p.id) ?? idx, visTotal)).join("")}</div>\`;
          }
          const subBadge = totalSub > 1
            ? \` <span style="font-size:10.5pt;font-weight:600;color:#475569;">（第 \${subIdx + 1}/\${totalSub} 頁，共 \${totalPhotos} 張）</span>\`
            : "";
          const customTitleHtml = customTitle
            ? \`<div class="batch-a4-custom-title">\${esc(customTitle)}</div>\`
            : "";
          const inspectorMeta = inspector
            ? \`<span>巡查人員：<strong>\${esc(inspector)}</strong></span>\`
            : "";
          const pageNo = basePageNo + globalIdx;
          const pageNumText = docState.pageNumMode === "hide"
            ? ""
            : (docState.pageNumMode === "simple"
              ? \`第 \${pageNo} 頁\`
              : \`第 \${pageNo} 頁 / 共 \${lastPageNo} 頁\`);
          const pageNumHtml = pageNumText
            ? \`<div class="offline-page-num-label" style="font-size:9pt;color:#64748b;margin-top:0.8mm;">\${pageNumText}</div>\`
            : "";
          return \`
            <div class="batch-a4-page" data-uid="\${esc(rec.uid)}">
              <div class="batch-a4-header">
                <div style="min-width:0;flex:1;">
                  \${customTitleHtml}
                  <div class="batch-a4-title">現場拍照 #\${esc(rec.seqNo)}\${subBadge}</div>
                  <div class="batch-a4-meta-row" style="margin-top:1.2mm;">
                    <span>電號：<strong>\${esc(rec.formattedCustNo)}</strong></span>
                    <span>用電地址：<strong>\${esc(rec.addr)}</strong></span>
                    <span>圖號/桿名：<strong>\${esc(rec.code)}\${rec.pole ? " (" + esc(rec.pole) + ")" : ""}</strong></span>
                    \${inspectorMeta}
                  </div>
                </div>
                <div style="text-align:right;font-size:9.5pt;color:#475569;flex-shrink:0;">
                  <div>\${esc(docState.headerDatePrefix)}：<strong>\${esc(docState.headerDateLabel)}</strong></div>
                  \${pageNumHtml}
                  <button type="button" class="offline-skip-rec-btn no-print" data-act="hideRec" data-uid="\${esc(rec.uid)}" title="暫時略過此戶所有頁面">✕ 略過此戶</button>
                </div>
              </div>
              \${rowHtml}
            </div>
          \`;
        }).join("");

        wrapEl.innerHTML = coverHtml + bodyHtml;
        applyOfflineTransforms(docState.autoRotate);
      }

      function findPhotoRecord(uid, pid) {
        const rec = docState.records.find(r => r.uid === uid);
        if (!rec) return null;
        const photo = (rec.photos || []).find(p => p.id === pid);
        if (!photo) return null;
        return { rec, photo };
      }

      function applyLightboxTransform() {
        if (!lightboxImgEl) return;
        const rot = (((Number(lightboxImgEl.dataset.rotation) || 0) % 360) + 360) % 360;
        if (lbZoom <= 1.01) {
          lbZoom = 1;
          lbPanX = 0;
          lbPanY = 0;
        }
        const parts = [];
        if (lbPanX || lbPanY) parts.push(\`translate(\${lbPanX.toFixed(1)}px, \${lbPanY.toFixed(1)}px)\`);
        if (lbZoom !== 1) parts.push(\`scale(\${lbZoom.toFixed(3)})\`);
        if (rot) parts.push(\`rotate(\${rot}deg)\`);
        lightboxImgEl.style.transform = parts.join(" ");
        lightboxImgEl.style.cursor = lbDragging ? "grabbing" : (lbZoom > 1.01 ? "grab" : "zoom-in");
        if (lightboxZoomResetBtn) {
          lightboxZoomResetBtn.textContent = \`\${Math.round(lbZoom * 100)}%\`;
        }
      }

      function setLightboxZoom(nextZoom, clientX, clientY) {
        const clamped = Math.max(1, Math.min(6, nextZoom));
        const prev = lbZoom;
        if (Math.abs(clamped - prev) < 0.001) return;
        if (clamped <= 1.01) {
          lbZoom = 1;
          lbPanX = 0;
          lbPanY = 0;
        } else {
          if (lightboxImgEl && Number.isFinite(clientX) && Number.isFinite(clientY)) {
            const rect = lightboxImgEl.getBoundingClientRect();
            const curCx = rect.left + rect.width / 2;
            const curCy = rect.top + rect.height / 2;
            const k = clamped / prev;
            lbPanX += (1 - k) * (clientX - curCx);
            lbPanY += (1 - k) * (clientY - curCy);
          }
          lbZoom = clamped;
        }
        applyLightboxTransform();
      }

      function openLightbox(uid, pid, preserveZoom = false) {
        const found = findPhotoRecord(uid, pid);
        if (!found || !lightboxEl || !lightboxImgEl) return;
        activeLightboxTarget = { uid, pid };
        if (!preserveZoom) {
          lbZoom = 1;
          lbPanX = 0;
          lbPanY = 0;
        }
        lbDragging = false;
        lbDidDrag = false;
        const { rec, photo } = found;
        const rot = (((Number(photo.rotation) || 0) % 360) + 360) % 360;
        lightboxImgEl.src = photo.src;
        lightboxImgEl.dataset.rotation = String(rot);
        lightboxImgEl.style.maxWidth = (rot % 180 !== 0) ? "66vh" : "86vw";
        lightboxImgEl.style.maxHeight = (rot % 180 !== 0) ? "78vw" : "76vh";
        if (lightboxMetaEl) {
          lightboxMetaEl.textContent = \`#\${rec.seqNo} ｜ \${rec.formattedCustNo} ｜ \${rec.addr}\${photo.timeStr ? " ｜ " + photo.timeStr : ""}\`;
        }
        if (lightboxNoteEl) {
          const note = String(photo.note || "").trim();
          lightboxNoteEl.hidden = !note;
          lightboxNoteEl.textContent = note ? \`備註：\${note}\` : "";
        }
        lightboxEl.hidden = false;
        applyLightboxTransform();
      }

      function closeLightbox() {
        if (!lightboxEl) return;
        lightboxEl.hidden = true;
        activeLightboxTarget = null;
        lbZoom = 1;
        lbPanX = 0;
        lbPanY = 0;
        lbDragging = false;
        lbDidDrag = false;
      }

      function openNoteModal(uid, pid) {
        const found = findPhotoRecord(uid, pid);
        if (!found || !noteModalEl || !noteInputEl) return;
        activeNoteTarget = { uid, pid };
        noteInputEl.value = found.photo.note || "";
        noteModalEl.hidden = false;
        setTimeout(() => noteInputEl.focus(), 20);
      }

      function closeNoteModal() {
        if (!noteModalEl) return;
        noteModalEl.hidden = true;
        activeNoteTarget = null;
      }

      function saveEditedHtml() {
        docState.autoRotate = Boolean(chk && chk.checked);
        const clone = document.documentElement.cloneNode(true);
        const cloneDataEl = clone.querySelector("#offlineInitialData");
        if (cloneDataEl) {
          cloneDataEl.textContent = JSON.stringify(docState)
            .replace(/</g, "\\\\u003c")
            .replace(/>/g, "\\\\u003e")
            .replace(/&/g, "\\\\u0026")
            .replace(/\\u2028/g, "\\\\u2028")
            .replace(/\\u2029/g, "\\\\u2029");
        }
        const lb = clone.querySelector("#offlineLightbox");
        if (lb) lb.setAttribute("hidden", "");
        const nm = clone.querySelector("#offlineNoteModal");
        if (nm) nm.setAttribute("hidden", "");
        const tst = clone.querySelector("#offlineToast");
        if (tst) tst.setAttribute("hidden", "");
        const cloneBody = clone.querySelector("body");
        if (cloneBody) cloneBody.classList.remove("print-cover-only");

        const htmlStr = "<!DOCTYPE html>\\n" + clone.outerHTML;
        const blob = new Blob([htmlStr], { type: "text/html;charset=utf-8" });
        const now = new Date();
        const pad = (n) => String(n).padStart(2, "0");
        const stamp = \`\${now.getFullYear()}\${pad(now.getMonth() + 1)}\${pad(now.getDate())}_\${pad(now.getHours())}\${pad(now.getMinutes())}\`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = \`現場拍照報告_已排版_\${stamp}.html\`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        showOfflineToast("已匯出目前排版 HTML，儲存至與 photos 資料夾同層即可延續編輯。");
      }

      wrapEl?.addEventListener("click", (e) => {
        const coverRow = e.target.closest?.(".batch-a4-cover-row[data-jump-uid]");
        if (coverRow) {
          const targetPage = wrapEl.querySelector(\`.batch-a4-page[data-uid="\${CSS.escape(coverRow.dataset.jumpUid)}"]\`);
          targetPage?.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
        const imgEl = e.target.closest?.("img.batch-a4-photo-img");
        if (imgEl && !e.target.closest?.(".offline-photo-ctrl")) {
          openLightbox(imgEl.dataset.uid, imgEl.dataset.pid);
          return;
        }
        const btn = e.target.closest?.(".offline-ctrl-btn, .offline-skip-rec-btn");
        if (!btn) return;
        const act = btn.dataset.act;
        const uid = btn.dataset.uid;
        const pid = btn.dataset.pid;
        const rec = docState.records.find(r => r.uid === uid);
        if (!rec) return;
        if (act === "hideRec") {
          rec.hidden = true;
          renderOfflineReport();
        } else if (act === "solo") {
          const target = rec.photos.find(p => p.id === pid);
          if (target) target.soloPage = !target.soloPage;
          renderOfflineReport();
        } else if (act === "rotate") {
          const target = rec.photos.find(p => p.id === pid);
          if (target) target.rotation = ((Number(target.rotation) || 0) + 90) % 360;
          renderOfflineReport();
        } else if (act === "note") {
          openNoteModal(uid, pid);
        } else if (act === "hide") {
          const target = rec.photos.find(p => p.id === pid);
          if (target) target.hidden = true;
          renderOfflineReport();
        } else if (act === "prev" || act === "next") {
          const visIndices = [];
          rec.photos.forEach((p, i) => { if (isPhotoVisibleUnderFilter(p)) visIndices.push(i); });
          const curRawIdx = rec.photos.findIndex(p => p.id === pid);
          const pos = visIndices.indexOf(curRawIdx);
          if (pos < 0) return;
          const targetPos = act === "prev" ? pos - 1 : pos + 1;
          if (targetPos < 0 || targetPos >= visIndices.length) return;
          const swapRawIdx = visIndices[targetPos];
          const tmp = rec.photos[curRawIdx];
          rec.photos[curRawIdx] = rec.photos[swapRawIdx];
          rec.photos[swapRawIdx] = tmp;
          renderOfflineReport();
        }
      });

      tocToggleBtn?.addEventListener("click", () => {
        if (!workspaceEl) return;
        const collapsed = workspaceEl.classList.toggle("is-toc-collapsed");
        tocToggleBtn.classList.toggle("is-active", !collapsed);
        setTimeout(() => applyOfflineTransforms(docState.autoRotate), 50);
      });

      tocListEl?.addEventListener("click", (e) => {
        const restoreItem = e.target.closest?.("[data-toc-restore]");
        if (restoreItem) {
          const rec = docState.records.find(r => r.uid === restoreItem.dataset.tocRestore);
          if (rec) {
            rec.hidden = false;
            renderOfflineReport();
          }
          return;
        }
        const jumpItem = e.target.closest?.("[data-toc-uid]");
        if (jumpItem) {
          const targetPage = wrapEl?.querySelector(\`.batch-a4-page[data-uid="\${CSS.escape(jumpItem.dataset.tocUid)}"]\`);
          targetPage?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });

      dateFilterSel?.addEventListener("change", () => {
        docState.filterDate = dateFilterSel.value || "all";
        renderOfflineReport();
      });
      searchInput?.addEventListener("input", () => {
        docState.filterKeyword = searchInput.value || "";
        renderOfflineReport();
      });
      sortSel?.addEventListener("change", () => {
        docState.sortBy = sortSel.value;
        renderOfflineReport();
      });
      layoutSel?.addEventListener("change", () => {
        docState.layoutMode = layoutSel.value;
        renderOfflineReport();
      });
      orientSel?.addEventListener("change", () => {
        docState.paperOrientation = orientSel.value === "portrait" ? "portrait" : "landscape";
        renderOfflineReport();
      });
      startPageInput?.addEventListener("input", () => {
        const val = parseInt(startPageInput.value, 10);
        docState.startPageOffset = (Number.isFinite(val) && val >= 1) ? val : 1;
        renderOfflineReport();
      });
      pageNumModeSel?.addEventListener("change", () => {
        docState.pageNumMode = pageNumModeSel.value || "full";
        renderOfflineReport();
      });
      printCoverOnlyBtn?.addEventListener("click", () => {
        if (!docState.includeCover) return;
        document.body.classList.add("print-cover-only");
        const cleanup = () => document.body.classList.remove("print-cover-only");
        window.addEventListener("afterprint", cleanup, { once: true });
        try {
          window.print();
        } finally {
          setTimeout(cleanup, 1200);
        }
      });
      titleInput?.addEventListener("input", () => {
        docState.reportTitle = titleInput.value || "";
        renderOfflineReport();
      });
      inspectorInput?.addEventListener("input", () => {
        docState.inspectorName = inspectorInput.value || "";
        renderOfflineReport();
      });
      coverChk?.addEventListener("change", () => {
        docState.includeCover = Boolean(coverChk.checked);
        renderOfflineReport();
      });
      restoreBtn?.addEventListener("click", () => {
        docState.records.forEach(r => {
          r.hidden = false;
          (r.photos || []).forEach(p => { p.hidden = false; });
        });
        renderOfflineReport();
      });
      resetBtn?.addEventListener("click", () => {
        docState = normalizeState(DEFAULT_STATE);
        renderOfflineReport();
      });
      saveHtmlBtn?.addEventListener("click", saveEditedHtml);
      chk?.addEventListener("change", () => applyOfflineTransforms(chk.checked));

      lightboxCloseBtn?.addEventListener("click", closeLightbox);
      lightboxEl?.addEventListener("click", (e) => {
        if (lbDidDrag) {
          lbDidDrag = false;
          return;
        }
        if (e.target === lightboxEl || e.target === lightboxStageEl) {
          closeLightbox();
        }
      });
      lightboxZoomInBtn?.addEventListener("click", () => setLightboxZoom(lbZoom * 1.35));
      lightboxZoomOutBtn?.addEventListener("click", () => setLightboxZoom(lbZoom / 1.35));
      lightboxZoomResetBtn?.addEventListener("click", () => setLightboxZoom(1));
      lightboxStageEl?.addEventListener("wheel", (e) => {
        if (!lightboxEl || lightboxEl.hidden) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.18 : (1 / 1.18);
        setLightboxZoom(lbZoom * factor, e.clientX, e.clientY);
      }, { passive: false });
      lightboxImgEl?.addEventListener("dblclick", (e) => {
        if (!lightboxEl || lightboxEl.hidden) return;
        e.preventDefault();
        setLightboxZoom(lbZoom > 1.05 ? 1 : 2.5, e.clientX, e.clientY);
      });
      lightboxImgEl?.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || lbZoom <= 1.01) return;
        e.preventDefault();
        lbDragging = true;
        lbDidDrag = false;
        lbDragStartX = e.clientX;
        lbDragStartY = e.clientY;
        lbDragBasePanX = lbPanX;
        lbDragBasePanY = lbPanY;
        applyLightboxTransform();
      });
      window.addEventListener("mousemove", (e) => {
        if (!lbDragging) return;
        const dx = e.clientX - lbDragStartX;
        const dy = e.clientY - lbDragStartY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) lbDidDrag = true;
        lbPanX = lbDragBasePanX + dx;
        lbPanY = lbDragBasePanY + dy;
        applyLightboxTransform();
      });
      window.addEventListener("mouseup", () => {
        if (!lbDragging) return;
        lbDragging = false;
        applyLightboxTransform();
        if (lbDidDrag) setTimeout(() => { lbDidDrag = false; }, 40);
      });
      lightboxRotateBtn?.addEventListener("click", () => {
        if (!activeLightboxTarget) return;
        const found = findPhotoRecord(activeLightboxTarget.uid, activeLightboxTarget.pid);
        if (!found) return;
        found.photo.rotation = ((Number(found.photo.rotation) || 0) + 90) % 360;
        renderOfflineReport();
        openLightbox(activeLightboxTarget.uid, activeLightboxTarget.pid, true);
      });
      lightboxNoteBtn?.addEventListener("click", () => {
        if (!activeLightboxTarget) return;
        openNoteModal(activeLightboxTarget.uid, activeLightboxTarget.pid);
      });

      noteSaveBtn?.addEventListener("click", () => {
        if (!activeNoteTarget || !noteInputEl) return;
        const found = findPhotoRecord(activeNoteTarget.uid, activeNoteTarget.pid);
        if (found) {
          found.photo.note = noteInputEl.value.trim();
          renderOfflineReport();
          if (activeLightboxTarget && activeLightboxTarget.uid === found.rec.uid && activeLightboxTarget.pid === found.photo.id && lightboxEl && !lightboxEl.hidden) {
            openLightbox(found.rec.uid, found.photo.id);
          }
        }
        closeNoteModal();
      });
      noteClearBtn?.addEventListener("click", () => {
        if (noteInputEl) noteInputEl.value = "";
        noteSaveBtn?.click();
      });
      noteCancelBtn?.addEventListener("click", closeNoteModal);
      noteModalEl?.addEventListener("click", (e) => {
        if (e.target === noteModalEl) closeNoteModal();
      });

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          if (noteModalEl && !noteModalEl.hidden) { closeNoteModal(); return; }
          if (lightboxEl && !lightboxEl.hidden) { closeLightbox(); return; }
        }
        if (lightboxEl && !lightboxEl.hidden && (!noteModalEl || noteModalEl.hidden)) {
          if (e.key === "+" || e.key === "=") {
            e.preventDefault();
            setLightboxZoom(lbZoom * 1.25);
          } else if (e.key === "-" || e.key === "_") {
            e.preventDefault();
            setLightboxZoom(lbZoom / 1.25);
          } else if (e.key === "0") {
            e.preventDefault();
            setLightboxZoom(1);
          }
        }
      });

      let resizeTimer = null;
      window.addEventListener("resize", () => {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => applyOfflineTransforms(docState.autoRotate), 120);
      });
      window.addEventListener("beforeprint", () => {
        applyPaperOrientation(docState.paperOrientation);
        applyOfflineTransforms(docState.autoRotate);
      });

      renderOfflineReport();
    })();
  </script>
</body>
</html>`;
  }

  async function exportToExcel(recordsOverride = null, options = {}) {
    if (state.isReadOnlyShare) {
      showToast("現場巡查模式禁止匯出資料！", "dup");
      return;
    }
    const targetRecords = (Array.isArray(recordsOverride) && recordsOverride.length > 0)
      ? recordsOverride
      : state.records;
    if (!targetRecords.length) {
      showToast("沒有標記結果可匯出！", "dup");
      return;
    }

    try {
      await ensureXLSX();

      // 收集所有在 extra 中的自訂欄位（如型式、契約、相別、以及使用者匯入之其他欄位）
      const allExtraKeys = new Set();
      targetRecords.forEach(r => {
        if (r.extra && typeof r.extra === "object") {
          Object.keys(r.extra).forEach(k => {
            const cleanK = String(k || "").trim();
            if (cleanK && !["序號", "原序號", "編號", "電號", "用電地址", "地址", "土木設備", "桿名", "設備", "圖號座標", "圖號", "定位型態", "電表表號", "檢定期限"].includes(cleanK)) {
              allExtraKeys.add(cleanK);
            }
          });
        }
      });
      const extraKeyList = Array.from(allExtraKeys);

      const includeDispatchCol = targetRecords.some(r => Boolean(r.dispatchBatch));
      const headerRow = [
        "序號", "電號", "用電地址", "土木設備(桿名)", "圖號座標", "電表表號", "檢定期限", "定位型態", "巡檢狀態", "找不到備註",
        ...(includeDispatchCol ? ["派工批次"] : []),
        ...extraKeyList,
        "緯度(Lat)", "經度(Lng)", "Google導航網址"
      ];
      const exportRows = [headerRow];

      targetRecords.forEach((r) => {
        const row = [
          r.seqNo,
          r.custNo || "",
          r.addr || "",
          r.pole || "",
          r.code || "",
          r.meterNo || "",
          r.inspectTerm || "",
          r.locLabel || "",
          r.notFound ? "找不到" : (r.inspected ? "已巡檢(已跑)" : "待巡檢"),
          r.notFound ? (r.notFoundNote || "") : "",
          ...(includeDispatchCol ? [r.dispatchBatch || ""] : [])
        ];
        extraKeyList.forEach(k => {
          row.push(r.extra?.[k] || "");
        });
        row.push(
          Number(r.lat.toFixed(6)),
          Number(r.lng.toFixed(6)),
          googleNavUrl(r.lat, r.lng)
        );
        exportRows.push(row);
      });

      const ws = XLSX.utils.aoa_to_sheet(exportRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "批次電表標記");
      const dateStr = new Date().toISOString().slice(0, 10);
      const prefix = String(options?.filenamePrefix || "").trim();
      const fileName = prefix ? `${prefix}_${targetRecords.length}筆_${dateStr}.xlsx` : `電表標記清單_${dateStr}.xlsx`;
      XLSX.writeFile(wb, fileName);
      showToast(prefix ? `📥 已下載 ${targetRecords.length} 筆 Excel 檔案！` : "📥 Excel 檔案已順利下載！");
    } catch (e) {
      showToast("匯出失敗：" + e.message, "error");
    }
  }

  function normalizeImportedRecords(records) {
    if (!Array.isArray(records)) return [];
    // 若原始匯入欄位帶有不重複的「序號／編號／項次」，自動無損升級 seqNo（不動 uid 與相片關聯）
    const origSeqList = records.map(r => extractOriginalSeqFromExtra(r?.extra));
    const nonNullOrigSeqs = origSeqList.filter(n => n !== null);
    const canUpgradeFromExtra = nonNullOrigSeqs.length > 0 && new Set(nonNullOrigSeqs).size === nonNullOrigSeqs.length;
    const upgradedUsedSeqs = new Set(canUpgradeFromExtra ? nonNullOrigSeqs : []);
    let fallbackSeq = 0;

    records.forEach((r, idx) => {
      if (canUpgradeFromExtra && origSeqList[idx] !== null) {
        r.seqNo = origSeqList[idx];
      } else if (!r.seqNo || typeof r.seqNo !== "number") {
        if (canUpgradeFromExtra) {
          do { fallbackSeq += 1; } while (upgradedUsedSeqs.has(fallbackSeq));
          r.seqNo = fallbackSeq;
          upgradedUsedSeqs.add(fallbackSeq);
        } else {
          r.seqNo = idx + 1;
        }
      }
      if (!r.uid) {
        r.uid = "bm_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8) + "_" + r.seqNo;
      }
      r.inspected = Boolean(r.inspected);
      r.notFound = r.inspected ? false : Boolean(r.notFound);
      r.notFoundNote = r.notFound ? String(r.notFoundNote || "").trim().slice(0, 60) : "";
      r.dispatchBatch = String(r.dispatchBatch || "").trim().slice(0, 40);
      if (!r.addr && (r.address || r.fullAddress || r.rawAddress || r.name || r.title)) {
        r.addr = r.address || r.fullAddress || r.rawAddress || r.name || r.title;
      }
      // 支援 lat/lng, la/ln, coordinates.lat/lng, latDeg/lngDeg, y/x 與字串型態經緯度
      const rawLat = (r.lat !== undefined && r.lat !== null && r.lat !== "")
        ? r.lat
        : (r.la !== undefined && r.la !== null && r.la !== ""
            ? r.la
            : (r.coordinates?.lat ?? r.latDeg ?? r.y));
      const rawLng = (r.lng !== undefined && r.lng !== null && r.lng !== "")
        ? r.lng
        : (r.ln !== undefined && r.ln !== null && r.ln !== ""
            ? r.ln
            : (r.coordinates?.lng ?? r.lngDeg ?? r.x));
      const numLat = typeof rawLat === "number" ? rawLat : parseFloat(rawLat);
      const numLng = typeof rawLng === "number" ? rawLng : parseFloat(rawLng);
      if (Number.isFinite(numLat) && Number.isFinite(numLng)) {
        r.lat = numLat;
        r.lng = numLng;
      }

      if (!r.extra || typeof r.extra !== "object") r.extra = {};
      if (r.locType && !r.extra["定位型態"]) {
        r.extra["定位型態"] = r.locType === "doorplate" ? "🏠 門牌定位" : (r.locType === "fallback" ? "⚡ 圖號保底" : "⚡ 圖號定位");
      }
      if (r.pole && !r.extra["土木設備"]) r.extra["土木設備"] = r.pole;
      if (r.inspectTerm && !r.extra["檢定期限"]) r.extra["檢定期限"] = r.inspectTerm;
      if (r.meterType && !r.extra["型式"]) r.extra["型式"] = r.meterType;
      if (r.contract && !r.extra["契約"]) r.extra["契約"] = r.contract;
      if (r.phase && !r.extra["相別"]) r.extra["相別"] = r.phase;
    });
    return records;
  }

  function getCleanRecords() {
    return state.records.map(r => ({
      seqNo: r.seqNo,
      uid: r.uid,
      inspected: Boolean(r.inspected),
      notFound: r.inspected ? false : Boolean(r.notFound),
      notFoundNote: (r.notFound && !r.inspected) ? String(r.notFoundNote || "").trim().slice(0, 60) : "",
      dispatchBatch: String(r.dispatchBatch || "").trim().slice(0, 40),
      custNo: r.custNo || "",
      addr: r.addr || "",
      pole: r.pole || "",
      code: r.code || "",
      meterNo: r.meterNo || "",
      inspectTerm: r.inspectTerm || "",
      locType: r.locType || "grid",
      locLabel: r.locLabel || "",
      lat: r.lat,
      lng: r.lng,
      extra: r.extra || null
    }));
  }

  // --- 本機檔案備份與讀取 (免登入、公司內網最佳、支援含相片完整 ZIP 與純 JSON 向下相容) ---
  async function downloadBatchJson(formatOverride = null) {
    if (state.isReadOnlyShare) {
      showToast("現場巡查模式禁止下載備份檔！", "dup");
      return;
    }
    if (!state.records.length) {
      showToast("目前沒有批次電表標記可下載！", "dup");
      return;
    }
    const cleanRecords = getCleanRecords();
    const validUids = new Set(cleanRecords.map(r => r.uid));
    let validPhotos = [];
    if (window.BatchPhotoDB) {
      try {
        const allPhotos = await window.BatchPhotoDB.getAllPhotos();
        validPhotos = (allPhotos || []).filter(p => p && p.blob && validUids.has(window.BatchPhotoDB.resolveUid(p)));
      } catch {}
    }

    let chosenFormat = (formatOverride === "zip" || formatOverride === "json") ? formatOverride : null;
    if (!chosenFormat) {
      if (validPhotos.length > 0 && window.GlobalModal && window.GlobalModal.show) {
        chosenFormat = await new Promise((resolve) => {
          window.GlobalModal.show({
            title: "💾 選擇本機備份格式",
            content: `本批共 <strong>${cleanRecords.length}</strong> 筆電表與 <strong>${validPhotos.length}</strong> 張現場照片。<br><br>若要完整帶走照片（跨裝置或重整後還原不遺失），建議選「含相片完整備份 (.zip)」。`,
            type: "confirm",
            confirmText: `📦 含相片完整備份 (.zip)`,
            discardText: `📄 僅文字清單 (.json)`,
            cancelText: "取消",
            onConfirm: () => resolve("zip"),
            onDiscard: () => resolve("json"),
            onCancel: () => resolve("cancel")
          });
        });
        if (chosenFormat === "cancel") return;
      } else {
        chosenFormat = "json";
      }
    }

    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const timeStr = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;

    if (chosenFormat === "zip" && validPhotos.length > 0) {
      try {
        window.__bookmarkDriveProgress?.update("batch", 10, `正在壓縮打包 ${validPhotos.length} 張照片…`);
        await ensureJSZip();
        const zip = new JSZip();
        zip.file("records.json", JSON.stringify(cleanRecords, null, 2), { compression: "DEFLATE", compressionOptions: { level: 6 } });
        const pFolder = zip.folder("photos");
        validPhotos.forEach((p, idx) => {
          pFolder.file(p.id + ".jpg", p.blob, { compression: "STORE" });
          const rawOrder = p.sortOrder ?? p.meta?.sortOrder;
          const metaPayload = {
            ...(p.meta || {}),
            width: Number(p.width) || 0,
            height: Number(p.height) || 0,
            watermarked: (p.watermarked === false || p.meta?.watermarked === false) ? false : true,
            createdAt: p.createdAt || p.meta?.createdAt || Date.now(),
            timeStr: p.timeStr || p.meta?.timeStr || "",
            soloPage: Boolean(p.soloPage || p.meta?.soloPage)
          };
          if (rawOrder !== undefined && rawOrder !== null && rawOrder !== "" && Number.isFinite(Number(rawOrder))) {
            metaPayload.sortOrder = Number(rawOrder);
          }
          zip.file("meta_" + p.id + ".json", JSON.stringify(metaPayload), { compression: "DEFLATE", compressionOptions: { level: 6 } });
          if (idx % 5 === 0 || idx === validPhotos.length - 1) {
            window.__bookmarkDriveProgress?.update("batch", 15 + Math.round(((idx + 1) / validPhotos.length) * 35), `整理照片 ${idx + 1} / ${validPhotos.length}…`);
          }
        });
        const zipBlob = await zip.generateAsync(
          { type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } },
          (meta) => {
            const pct = Math.round(meta?.percent || 0);
            window.__bookmarkDriveProgress?.update("batch", 50 + Math.round(pct * 0.48), `產出本機 ZIP 檔 ${pct}%…`);
          }
        );
        const filename = `批次電表完整備份_${timeStr}_${cleanRecords.length}只_${validPhotos.length}照.zip`;
        const a = document.createElement("a");
        a.href = URL.createObjectURL(zipBlob);
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        window.__bookmarkDriveProgress?.update("batch", 100, "備份完成");
        showToast(`💾 已下載完整備份 ${cleanRecords.length} 筆、${validPhotos.length} 張照片 (${filename})！`);
      } catch (err) {
        console.error("本機 ZIP 備份失敗：", err);
        showToast("本機 ZIP 備份失敗：" + err.message, "error");
      } finally {
        window.__bookmarkDriveProgress?.hide("batch");
      }
      return;
    }

    const jsonStr = JSON.stringify(cleanRecords, null, 2);
    const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
    const filename = `批次電表標記_${timeStr}.json`;

    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
    showToast(`💾 已下載 ${cleanRecords.length} 筆電表備份檔 (${filename})！`);
  }

  async function restoreBatchJson(file, modeOverride = null) {
    if (!file) return;
    const isZip = /\.zip$/i.test(file.name || "") || file.type === "application/zip";
    try {
      let parsed = null;
      const pendingPhotoEntries = [];

      if (isZip) {
        window.__bookmarkDriveProgress?.update("batch", 10, "正在讀取並解壓本機 ZIP 備份…");
        await ensureJSZip();
        const zip = await JSZip.loadAsync(file);
        const recordsFile = zip.file("records.json") || zip.file("batch.json") || zip.file("meters.json");
        if (!recordsFile) {
          showToast("ZIP 備份檔缺少 records.json，無法還原！", "error");
          return;
        }
        parsed = JSON.parse(await recordsFile.async("string"));
        if (!Array.isArray(parsed) && parsed && typeof parsed === "object") {
          if (Array.isArray(parsed.records)) parsed = parsed.records;
          else if (Array.isArray(parsed.meters)) parsed = parsed.meters;
          else if (Array.isArray(parsed.data)) parsed = parsed.data;
          else if (Array.isArray(parsed.items)) parsed = parsed.items;
          else if (Array.isArray(parsed.bookmarks)) parsed = parsed.bookmarks;
        }
        if (window.BatchPhotoDB) {
          const photoFiles = zip.file(/^photos\//).filter(pf => !pf.dir);
          for (let idx = 0; idx < photoFiles.length; idx++) {
            const pf = photoFiles[idx];
            const pBlob = await pf.async("blob");
            const pId = pf.name.replace(/^photos\//, "").replace(/\.jpg$/i, "");
            let meta = {};
            const metaFile = zip.file("meta_" + pId + ".json");
            if (metaFile) {
              try { meta = JSON.parse(await metaFile.async("string")); } catch {}
            }
            const parts = pId.split("_");
            const pType = parts.pop();
            const uid = parts.join("_");
            const entry = {
              id: pId,
              uid,
              custNo: meta.custNo || "",
              type: pType || "meter",
              blob: pBlob,
              width: Number(meta.width) || 1600,
              height: Number(meta.height) || 1200,
              size: pBlob.size,
              createdAt: Number(meta.createdAt) || Date.now(),
              timeStr: meta.timeStr || "",
              watermarked: meta.watermarked === false ? false : true,
              soloPage: Boolean(meta.soloPage),
              meta
            };
            if (meta.sortOrder !== undefined && meta.sortOrder !== null && meta.sortOrder !== "" && Number.isFinite(Number(meta.sortOrder))) {
              entry.sortOrder = Number(meta.sortOrder);
            }
            pendingPhotoEntries.push(entry);
            if (idx % 5 === 0 || idx === photoFiles.length - 1) {
              window.__bookmarkDriveProgress?.update("batch", 15 + Math.round(((idx + 1) / Math.max(1, photoFiles.length)) * 65), `解壓相片 ${idx + 1} / ${photoFiles.length}…`);
            }
          }
        }
      } else {
        const text = await file.text();
        parsed = JSON.parse(text);
      }

      if (!Array.isArray(parsed)) {
        showToast("備份檔格式不符（須為 JSON 陣列或完整 ZIP）！", "error");
        return;
      }
      if (!parsed.length) {
        showToast("備份檔為空資料！", "dup");
        return;
      }

      const rawUidPresence = parsed.map(r => Boolean(r && r.uid));
      const incoming = normalizeImportedRecords(parsed);
      let finalRecords = incoming;
      let mode = (modeOverride === "merge" || modeOverride === "replace") ? modeOverride : "replace";
      if (!modeOverride && state.records.length > 0 && window.GlobalModal && window.GlobalModal.show) {
        const photoHint = pendingPhotoEntries.length > 0 ? `（含 <strong>${pendingPhotoEntries.length}</strong> 張相片）` : "";
        mode = await new Promise((resolve) => {
          window.GlobalModal.show({
            title: "選擇還原方式",
            content: `備份檔有 <strong>${incoming.length}</strong> 筆${photoHint}，本機目前已有 <strong>${state.records.length}</strong> 筆批次電表。請選擇還原方式（點取消不會異動本機資料）：`,
            type: "confirm",
            confirmText: "合併到現有",
            discardText: "完全取代覆蓋",
            cancelText: "取消",
            onConfirm: () => resolve("merge"),
            onDiscard: () => resolve("replace"),
            onCancel: () => resolve("cancel")
          });
        });
        if (mode === "cancel") return;
      }

      if (mode === "merge") {
        const getMergeKey = (r, hadUid = true) => {
          if (hadUid && r.uid) return `u_${r.uid}`;
          const cn = String(r.custNo || "").replace(/\D+/g, "");
          if (cn) return `c_${cn}`;
          const addr = String(r.addr || "").trim();
          const code = String(r.code || "").trim();
          if (addr || code) return `ac_${addr}|${code}`;
          return r.uid ? `u_${r.uid}` : JSON.stringify(r);
        };
        const findLocalMatch = (inc, hadUid) => {
          if (hadUid && inc.uid) {
            const byUid = state.records.find(r => r.uid === inc.uid);
            if (byUid) return byUid;
          }
          const incCn = String(inc.custNo || "").replace(/\D+/g, "");
          if (incCn) {
            const byCn = state.records.find(r => String(r.custNo || "").replace(/\D+/g, "") === incCn);
            if (byCn) return byCn;
          }
          const incAddr = String(inc.addr || "").trim();
          const incCode = String(inc.code || "").trim();
          if (incAddr || incCode) {
            const byAc = state.records.find(r => String(r.addr || "").trim() === incAddr && String(r.code || "").trim() === incCode);
            if (byAc) return byAc;
          }
          return null;
        };
        const matchedMap = new Map();
        const newItems = [];
        incoming.forEach((inc, i) => {
          const match = findLocalMatch(inc, rawUidPresence[i]);
          if (match) {
            matchedMap.set(match.uid, inc);
          } else {
            newItems.push(inc);
          }
        });
        const merged = state.records.map(r => {
          const match = matchedMap.get(r.uid);
          if (match) {
            const nextInsp = Boolean(r.inspected) || Boolean(match.inspected);
            const nextNf = nextInsp ? false : (Boolean(r.notFound) || Boolean(match.notFound));
            const localNote = String(r.notFoundNote || "").trim().slice(0, 60);
            const matchNote = String(match.notFoundNote || "").trim().slice(0, 60);
            const nextNote = nextNf ? (matchNote || localNote) : "";
            const localBatch = String(r.dispatchBatch || "").trim().slice(0, 40);
            const matchBatch = String(match.dispatchBatch || "").trim().slice(0, 40);
            const nextBatch = localBatch || matchBatch;
            return { ...r, inspected: nextInsp, notFound: nextNf, notFoundNote: nextNote, dispatchBatch: nextBatch };
          }
          return r;
        });
        const usedSeqNos = new Set(merged.map(r => Number(r.seqNo)).filter(n => Number.isFinite(n) && n > 0));
        let maxSeq = Math.max(0, ...usedSeqNos);
        newItems.forEach(item => {
          const n = Number(item.seqNo);
          if (!Number.isFinite(n) || n <= 0 || usedSeqNos.has(n)) {
            maxSeq += 1;
            item.seqNo = maxSeq;
          }
          usedSeqNos.add(Number(item.seqNo));
        });
        finalRecords = [...merged, ...newItems];
      } else if (window.BatchPhotoDB) {
        try {
          if (typeof window.BatchPhotoDB.clearOwnPhotos === "function") await window.BatchPhotoDB.clearOwnPhotos();
          else if (typeof window.BatchPhotoDB.clearAllPhotos === "function") await window.BatchPhotoDB.clearAllPhotos();
        } catch {}
      }

      let restoredPhotosCount = 0;
      if (pendingPhotoEntries.length > 0 && window.BatchPhotoDB) {
        window.__bookmarkDriveProgress?.update("batch", 85, `寫入 ${pendingPhotoEntries.length} 張相片至本機…`);
        restoredPhotosCount = await window.BatchPhotoDB.importPhotoEntries(pendingPhotoEntries);
      }

      state.records = finalRecords;
      state.activeFilters = {};
      state.patrolStatusFilter = "all";
      state.photoStatusFilter = "all";
      _dispatchHideAssigned = false;
      updatePatrolFilterUI();
      clearQuickSearchInput(false);
      localStorage.setItem("tp_batch_meter_bookmarks_v1", JSON.stringify(getCleanRecords()));
      hideBackgroundPoleLabels();
      renderBatchMarkers();
      renderBatchList();
      updateSummaryBadges();
      updateFilterStatusUI(state.records.length);
      switchTab("list");
      const map = getMap();
      if (map && state.records.length > 0) {
        const bounds = getBatchRecordsBounds();
        if (bounds && bounds.isValid()) map.fitBounds(bounds, { padding: [50, 50], maxZoom: 18 });
      }
      window.__bookmarkDriveProgress?.update("batch", 100, "還原完成");
      const photoMsg = restoredPhotosCount > 0 ? `（含 ${restoredPhotosCount} 張現場相片）` : "";
      showToast(mode === "merge"
        ? `📂 已合併匯入批次電表${photoMsg}，目前共 ${state.records.length} 筆！`
        : `📂 成功還原 ${state.records.length} 筆電表標記${photoMsg}！`);
    } catch (err) {
      console.error("解析備份檔失敗：", err);
      showToast("解析備份檔失敗：" + err.message, "error");
    } finally {
      window.__bookmarkDriveProgress?.hide("batch");
    }
  }
  window.__downloadBatchBackup = downloadBatchJson;
  window.__restoreBatchBackup = restoreBatchJson;

  // --- Google Drive 備份、還原與刪除 (獨立批次電表清單) ---
  window.__getBatchRecords = () => getCleanRecords();

  function uploadBatchToDrive() {
    if (state.isReadOnlyShare) {
      showToast("現場巡查模式禁止上傳雲端！", "dup");
      return;
    }
    if (!state.records.length) {
      showToast("目前沒有批次電表標記可上傳！", "dup");
      return;
    }
    const clean = getCleanRecords();
    localStorage.setItem("tp_batch_meter_bookmarks_v1", JSON.stringify(clean));
    const doneCount = clean.filter(r => r.inspected).length;
    showToast(`☁️ 正在上傳 ${clean.length} 筆電表 (含 ${doneCount} 筆已跑進度) 至雲端...`);
    if (window.__bookmarkDrive) {
      window.__bookmarkDrive.upload("batch");
    } else {
      showToast("Google Drive 模組尚未就緒，請稍候重試", "error");
    }
  }

  function restoreBatchFromDrive() {
    if (window.__bookmarkDrive) {
      window.__bookmarkDrive.restore("batch");
    } else {
      showToast("Google Drive 模組尚未就緒，請稍候重試", "error");
    }
  }

  function deleteBatchFromDrive() {
    if (window.__bookmarkDrive) {
      window.__bookmarkDrive.deleteCloud("batch");
    } else {
      showToast("Google Drive 模組尚未就緒，請稍候重試", "error");
    }
  }

  // 清空所有標記 (二次確認防誤觸機制)
  let _clearAllPending = false;
  let _clearAllTimer = null;

  function resetClearAllBtn() {
    _clearAllPending = false;
    if (_clearAllTimer) {
      clearTimeout(_clearAllTimer);
      _clearAllTimer = null;
    }
    if (controls.clearAllBtn) {
      controls.clearAllBtn.textContent = "🗑️ 清空清單";
      controls.clearAllBtn.title = "清空此批次所有定位標記與資料";
      controls.clearAllBtn.classList.remove("is-confirming");
    }
  }

  function handleClearAllClick(e) {
    if (e) e.stopPropagation();
    if (state.isReadOnlyShare) {
      showToast("此地圖為唯讀巡查模式，無法清空清單！", "dup");
      resetClearAllBtn();
      return;
    }

    if (!state.records || !state.records.length) {
      showToast("目前沒有批次電表標記可清空！", "dup");
      return;
    }

    if (!_clearAllPending) {
      // 第一次點擊：進入二次確認狀態
      _clearAllPending = true;
      if (controls.clearAllBtn) {
        controls.clearAllBtn.textContent = "⚠️ 確定清空？";
        controls.clearAllBtn.title = "再次點擊將立即清空全部標記與資料 (4秒後自動取消)";
        controls.clearAllBtn.classList.add("is-confirming");
      }
      showToast("⚠️ 請再次點擊「確定清空」以確認刪除全體清單", "dup");

      if (_clearAllTimer) clearTimeout(_clearAllTimer);
      _clearAllTimer = setTimeout(() => {
        resetClearAllBtn();
      }, 4000);
      return;
    }

    // 第二次點擊：真正執行清空
    resetClearAllBtn();
    clearAllMarkers();
  }

  // 清空所有標記
  async function clearAllMarkers() {
    if (state.isReadOnlyShare) {
      showToast("此地圖為唯讀巡查模式，無法清空清單！", "dup");
      return;
    }
    if (!state.records.length) return;
    exitBatchDispatchSelectMode({ clearSelection: true });
    if (state.layerGroup) state.layerGroup.clearLayers();
    state.records = [];
    _expandedBatchCardUids.clear();
    _batchPhotosByUidCache.clear();
    _batchListFilteredItems = [];
    _batchListRenderedCount = 0;
    disconnectBatchListObserver();
    state.activeFilters = {};
    state.patrolStatusFilter = "all";
    state.photoStatusFilter = "all";
    _dispatchHideAssigned = false;
    updatePatrolFilterUI();
    clearQuickSearchInput(false);
    updateFilterStatusUI(0);
    updatePhotoFilterUI();
    updateBatchPhotoStorageStat();
    localStorage.removeItem("tp_batch_meter_bookmarks_v1");
    // 同步清空個人批次相片資料庫（保留進行中的派工分享照片）
    if (window.BatchPhotoDB) {
      try {
        if (typeof window.BatchPhotoDB.clearOwnPhotos === "function") await window.BatchPhotoDB.clearOwnPhotos();
        else if (typeof window.BatchPhotoDB.clearAllPhotos === "function") await window.BatchPhotoDB.clearAllPhotos();
      } catch (e) {}
    }
    renderBatchList();
    updateSummaryBadges(0, 0, 0);
    updateBatchLabelFabVisibility();
    showToast("🗑️ 已清空批次電表標記、清單與現場相片");
  }

  // 綁定所有使用者介面事件
  let _eventsBound = false;
  function bindEvents() {
    if (_eventsBound) return;
    _eventsBound = true;
    document.addEventListener("v2-cadastre-open", () => setPanelOpen(false));
    document.addEventListener("v2-address-open", () => setPanelOpen(false));
    document.addEventListener("v2-inspection-open", () => setPanelOpen(false));
    document.addEventListener("v2-search-open", () => setPanelOpen(false));
    document.addEventListener("v2-layer-open", () => setPanelOpen(false));

    controls.toggle?.addEventListener("click", () => setPanelOpen(!controls.panel?.classList.contains("is-open")));
    controls.close?.addEventListener("click", () => setPanelOpen(false));

    // 方案 A：批次頂部工具總抽屜滑出頂端視野自動收折（含高度差防跳動補償＋進度條保護）
    (function initBatchToolsFoldAutoCollapse() {
      const fold = document.getElementById("batchToolsMasterFold");
      const advFold = document.getElementById("batchAdvancedFold");
      const scrollEl = controls.panel?.querySelector(".v2-batch-inner") || null;
      const listPane = controls.panel?.querySelector('.v2-tab-pane[data-pane="list"]') || null;
      if (!fold || !scrollEl) return;
      const isBatchToolsBusy = () => {
        const expP = document.getElementById("batchExportProgress");
        const drvP = document.getElementById("batchDriveProgress");
        return Boolean((expP && !expP.hidden) || (drvP && !drvP.hidden));
      };
      let lastScrollTop = scrollEl.scrollTop;
      const collapseBatchTools = ({ compensate = false } = {}) => {
        if (!fold.open || isBatchToolsBusy()) return false;
        const anchorEl = compensate ? fold.nextElementSibling : null;
        const anchorBeforeTop = anchorEl ? anchorEl.getBoundingClientRect().top : null;
        fold.open = false;
        if (advFold) advFold.open = false;
        if (anchorEl && anchorBeforeTop !== null) {
          const anchorShift = anchorEl.getBoundingClientRect().top - anchorBeforeTop;
          if (Math.abs(anchorShift) > 0.5) {
            scrollEl.scrollTop = Math.max(0, scrollEl.scrollTop + anchorShift);
          }
          lastScrollTop = scrollEl.scrollTop;
        }
        return true;
      };
      let foldRaf = 0;
      scrollEl.addEventListener("scroll", () => {
        if (foldRaf) return;
        foldRaf = window.requestAnimationFrame(() => {
          foldRaf = 0;
          const curTop = scrollEl.scrollTop;
          const scrollingDown = curTop > lastScrollTop;
          lastScrollTop = curTop;
          if (!scrollingDown || !fold.open || isBatchToolsBusy()) return;
          if (listPane && listPane.hidden) return;
          const foldRect = fold.getBoundingClientRect();
          const wrapRect = scrollEl.getBoundingClientRect();
          if (wrapRect.height > 0 && foldRect.bottom <= wrapRect.top + 8) {
            collapseBatchTools({ compensate: true });
          }
        });
      }, { passive: true });
      const collapseOnLowerInteract = () => {
        collapseBatchTools({ compensate: scrollEl.scrollTop > 0 });
      };
      document.getElementById("batchQuickSearchInput")?.addEventListener("focus", collapseOnLowerInteract);
      document.getElementById("batchPhotoFilterRow")?.addEventListener("click", collapseOnLowerInteract);
      document.getElementById("batchPatrolBar")?.addEventListener("click", collapseOnLowerInteract);
      document.getElementById("batchMeterList")?.addEventListener("click", collapseOnLowerInteract);
    })();

    // 清單區單一事件委派（涵蓋載入更多與點擊卡片聚焦地圖，避免上千筆重複綁定）
    controls.list?.addEventListener("click", (e) => {
      const moreBtn = e.target.closest("#batchListLoadMoreBtn");
      if (moreBtn) {
        e.preventDefault();
        e.stopPropagation();
        appendNextBatchListChunk(BATCH_LIST_PAGE_SIZE);
        return;
      }
      if (e.target.closest("button, a, summary, details, input, .batch-photo-thumb-wrap")) return;
      const el = e.target.closest(".v2-batch-item");
      if (!el) return;
      const uid = el.dataset.meterUid;
      releaseEditingHold(uid);
      clearTempInspectPeeks(uid);
      const r = state.records.find(item => item.uid === uid) || state.records[parseInt(el.dataset.meterIdx, 10)];
      const map = getMap();
      if (map && r && Number.isFinite(r.lat) && Number.isFinite(r.lng)) {
        if (!state.showLabels) {
          toggleBatchLabels(true); // 使用者點選特定項目查看時，自動還原顯示標籤與標記
        }
        r._tempInspectPeek = true;
        if (r.marker && !state.layerGroup.hasLayer(r.marker)) {
          state.layerGroup.addLayer(r.marker);
          syncBatchMarkerTooltip(r.marker);
        }
        const flySeq = ++_pendingFlyPopupSeq;
        map.flyTo([r.lat, r.lng], Math.max(map.getZoom(), 17), { duration: 0.8 });
        if (r.marker) {
          setTimeout(() => {
            if (flySeq !== _pendingFlyPopupSeq) return;
            if (!state.layerGroup.hasLayer(r.marker)) {
              state.layerGroup.addLayer(r.marker);
              syncBatchMarkerTooltip(r.marker);
            }
            r.marker.openPopup();
            // 若為同變壓器多電表，自動將彈窗內對應電表捲入視野並短暫高亮
            setTimeout(() => {
              const targetEl = document.querySelector(`.batch-popup-meter-item[data-popup-meter-uid="${r.uid}"]`)
                || document.querySelector(`.batch-popup-meter-item[data-popup-meter-idx="${el.dataset.meterIdx}"]`);
              if (targetEl) {
                targetEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
                targetEl.style.boxShadow = "0 0 0 2px #0f766e";
                setTimeout(() => { targetEl.style.boxShadow = ""; }, 1800);
              }
            }, 120);
          }, 400);
        }
      }
    });

    controls.tabs?.forEach(btn => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    controls.sampleBtn?.addEventListener("click", () => {
      if (controls.input) {
        controls.input.value = SAMPLE_TEXT;
        showToast("已載入新化區測試範例資料！請點擊開始標記");
      }
    });

    function handleClearInput() {
      if (controls.input) {
        controls.input.value = "";
        controls.input.focus();
        showToast("已清空輸入框內容");
      }
    }
    controls.clearInputBtn?.addEventListener("click", handleClearInput);
    controls.clearInputBtnTop?.addEventListener("click", handleClearInput);

    controls.startBtn?.addEventListener("click", runBatchGeocoding);

    controls.fileBtn?.addEventListener("click", () => controls.fileInput?.click());
    controls.fileInput?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      const lowerName = String(file.name || "").toLowerCase();
      const isTxt = lowerName.endsWith(".txt");
      const isCsv = lowerName.endsWith(".csv");
      try {
        if (isCsv || isTxt) {
          const buf = await file.arrayBuffer();
          const u8 = new Uint8Array(buf);
          let decoded = "";
          try {
            decoded = new TextDecoder("utf-8", { fatal: true }).decode(u8);
          } catch {
            decoded = new TextDecoder("big5").decode(u8);
          }
          decoded = decoded.replace(/^\uFEFF/, "");
          if (isTxt) {
            if (controls.input) {
              controls.input.value = decoded;
              showToast(`成功讀取「${file.name}」，已填入輸入框！請點擊開始標記`);
            }
            return;
          }
          await ensureXLSX();
          const workbook = XLSX.read(decoded, { type: "string" });
          const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
          const tsv = XLSX.utils.sheet_to_csv(firstSheet, { FS: "\t" });
          if (controls.input) {
            controls.input.value = tsv;
            showToast(`成功讀取「${file.name}」，已填入輸入框！請點擊開始標記`);
          }
          return;
        }
        await ensureXLSX();
        const reader = new FileReader();
        reader.onload = evt => {
          try {
            const data = new Uint8Array(evt.target.result);
            const workbook = XLSX.read(data, { type: "array" });
            const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
            const tsv = XLSX.utils.sheet_to_csv(firstSheet, { FS: "\t" });
            if (controls.input) {
              controls.input.value = tsv;
              showToast(`成功讀取「${file.name}」，已填入輸入框！請點擊開始標記`);
            }
          } catch (err) {
            showToast("檔案讀取失敗：" + err.message, "error");
          }
        };
        reader.readAsArrayBuffer(file);
      } catch (err) {
        showToast("解析失敗：" + err.message, "error");
      }
    });

    function fitBatchAllMarkers() {
      const map = getMap();
      if (map && state.records.length > 0) {
        let switchedToShowAll = false;
        let resetFilters = false;
        if (state.hideInspected !== false) {
          state.hideInspected = false;
          switchedToShowAll = true;
          updatePatrolToggleUI();
        }
        if (state.patrolStatusFilter !== "all" || state.photoStatusFilter !== "all") {
          state.patrolStatusFilter = "all";
          state.photoStatusFilter = "all";
          resetFilters = true;
          updatePatrolFilterUI();
          updatePhotoFilterUI();
        }
        if (switchedToShowAll || resetFilters) {
          state.records.forEach(r => {
            r._keepVisibleWhileEditing = false;
            r._tempInspectPeek = false;
          });
          applyBatchCardVisibility();
          updateSummaryBadges();
        }
        if (!state.showLabels) {
          toggleBatchLabels(true); // 點擊全體視野時自動還原批次標記
        } else if (switchedToShowAll || resetFilters) {
          updateBatchViewportCulling();
        }
        hideBackgroundPoleLabels(); // 總覽整批點位時一併隱藏底圖設備標籤，保持地圖清爽
        const bounds = getBatchRecordsBounds();
        if (bounds && bounds.isValid()) {
          map.fitBounds(bounds, { padding: [50, 50], maxZoom: 18 });
        }
        if (switchedToShowAll) {
          showToast("🔍 全體視野：已自動切換為「全部顯示」（已跑＋待跑一併檢視）");
        }
      }
    }

    window.__markerLayerAdapters = window.__markerLayerAdapters || {};
    window.__markerLayerAdapters.batch = {
      key: "batch",
      label: "批次清單",
      icon: "📋",
      hasData: () => Boolean(state.records && state.records.length > 0),
      count: () => (state.records || []).length,
      visibleCount: () => state.labelMode === "hidden" ? 0 : (state.records || []).length,
      isVisible: () => Boolean(state.records && state.records.length > 0) && state.labelMode !== "hidden",
      getMode: () => state.labelMode,
      setMode: (mode) => setBatchLabelMode(mode),
      cycleMode: () => cycleBatchLabelMode(),
      setVisible: (v) => setBatchLabelMode(v ? (_lastVisibleBatchLabelMode || "auto") : "hidden"),
      isReadOnlyShare: () => Boolean(state.isReadOnlyShare),
      getBounds: () => getBatchRecordsBounds(),
      hideBackgroundLabels: () => hideBackgroundPoleLabels(),
      fitOnly: () => fitBatchAllMarkers(),
    };

    controls.fitBoundsBtn?.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (window.__mapMarkersHub?.onFitAllClick) {
        window.__mapMarkersHub.onFitAllClick();
        return;
      }
      fitBatchAllMarkers();
    });

    controls.exportBtn?.addEventListener("click", exportToExcel);
    controls.clearAllBtn?.addEventListener("click", handleClearAllClick);
    document.addEventListener("click", (e) => {
      if (_clearAllPending && !e.target.closest("#batchClearAllBtn")) {
        resetClearAllBtn();
      }
    });

    // 條件篩選按鈕與手機抽屜控制
    controls.filterBtn?.addEventListener("click", openFilterDrawer);
    controls.mapSelectBtn?.addEventListener("click", () => {
      if (state.isReadOnlyShare) {
        showToast("現場派工巡查模式無法使用圈選匯出！", "dup");
        return;
      }
      if (!state.records || !state.records.length) {
        showToast("目前沒有批次電表標記可圈選！請先進行標記。", "dup");
        return;
      }
      enterBatchDispatchSelectMode();
    });
    controls.filterCloseBtn?.addEventListener("click", closeFilterDrawer);
    controls.filterBackdrop?.addEventListener("click", closeFilterDrawer);
    controls.filterApplyBtn?.addEventListener("click", applyDrawerFilters);
    controls.filterResetAllBtn?.addEventListener("click", resetAllFilters);
    controls.filterResetQuickBtn?.addEventListener("click", resetAllFilters);
    controls.filterModeQuickBtn?.addEventListener("click", () => {
      state.filterDisplayMode = state.filterDisplayMode === "highlight" ? "hide" : "highlight";
      applyFilters();
      showToast(
        state.filterDisplayMode === "highlight"
          ? "✨ 已切換為「高亮顯示全部」：符合條件標金高亮，其餘鄰近點保留顯示"
          : "🙈 已切換為「只看符合」：隱藏不符合條件的點位"
      );
    });

    // 標籤控制
    controls.toggleBgLabelsBtn?.addEventListener("click", toggleBackgroundPoleLabels);
    controls.toggleLabelsBtn?.addEventListener("click", () => cycleBatchLabelMode());
    document.getElementById("batchLabelModeFab")?.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (window.__mapMarkersHub?.onMarkerFabClick) {
        window.__mapMarkersHub.onMarkerFabClick();
        return;
      }
      cycleBatchLabelMode();
    });
    updateBatchLabelModeUI();

    // 本機檔案備份與還原 (公司內網 / 手機互傳)
    controls.downloadJsonBtn?.addEventListener("click", () => downloadBatchJson());
    controls.restoreJsonBtn?.addEventListener("click", () => controls.jsonFileInput?.click());
    controls.jsonFileInput?.addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) restoreBatchJson(file);
      e.target.value = "";
    });

    // 手動清除本機門牌定位快取（不影響照片與清單）
    const clearDpCacheBtn = document.getElementById("batchClearDoorplateCacheBtn");
    clearDpCacheBtn?.addEventListener("click", async () => {
      const prevCount = await DoorplateGeoCache.count();
      doorplateCache.clear();
      doorplateInFlight.clear();
      await DoorplateGeoCache.clear();
      showToast(prevCount > 0
        ? `🧹 已清除 ${prevCount} 筆本機門牌定位快取，下次解析將重新查詢`
        : "🧹 本機門牌定位快取目前為空");
    });

    // 巡檢進度快速篩選（待跑 / 已跑，可與下方「未拍 / 已拍 / 今日」疊加）
    controls.patrolFilterGroup?.addEventListener("click", (e) => {
      const btn = e.target.closest?.(".v2-batch-patrol-pill[data-patrol-filter]");
      if (!btn) return;
      const target = btn.dataset.patrolFilter || "all";
      const nextFilter = state.patrolStatusFilter === target ? "all" : target;
      state.patrolStatusFilter = nextFilter;
      if (nextFilter === "done" && state.photoStatusFilter === "not_found") {
        state.photoStatusFilter = "all";
      }
      clearTempInspectPeeks();
      updatePatrolFilterUI();
      updatePhotoFilterUI();
      applyBatchCardVisibility();
      updateBatchViewportCulling();
    });

    // 拍照狀態快速篩選膠囊
    controls.photoFilterRow?.addEventListener("click", (e) => {
      const btn = e.target.closest?.(".batch-photo-filter-pill");
      if (!btn) return;
      const nextFilter = btn.dataset.photoFilter || "all";
      state.photoStatusFilter = nextFilter;
      if (nextFilter === "not_found" && state.patrolStatusFilter === "done") {
        state.patrolStatusFilter = "all";
        updatePatrolFilterUI();
      }
      clearTempInspectPeeks();
      updatePhotoFilterUI();
      applyBatchCardVisibility();
      updateBatchViewportCulling();
    });

    // 單行快速搜尋（支援免打 "-" 搜電號、序號、地址、桿名）
    controls.quickSearchInput?.addEventListener("input", () => {
      state.quickSearchQuery = controls.quickSearchInput.value || "";
      applyBatchCardVisibility();
    });
    controls.quickSearchInput?.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        clearQuickSearchInput(true);
        controls.quickSearchInput.blur();
      } else if (e.key === "Enter") {
        controls.quickSearchInput.blur();
      }
    });
    controls.quickSearchClearBtn?.addEventListener("click", () => {
      clearQuickSearchInput(true);
      controls.quickSearchInput?.focus();
    });

    // 專屬分享短網址 (訪客唯讀巡查模式)
    controls.shareBtn?.addEventListener("click", handleShareLinkClick);

    // 雲端備份
    controls.driveUploadBtn?.addEventListener("click", uploadBatchToDrive);
    controls.driveRestoreBtn?.addEventListener("click", restoreBatchFromDrive);
    controls.driveDeleteBtn?.addEventListener("click", deleteBatchFromDrive);
    controls.templateBtn?.addEventListener("click", downloadStandardTemplate);
    controls.a4ReportBtn?.addEventListener("click", openA4PrintReport);
    controls.exportZipBtn?.addEventListener("click", exportAllPhotosZip);
    controls.shareUploadResultBtn?.addEventListener("click", () => uploadShareResultZipToDrive());
    controls.exitShareBtn?.addEventListener("click", exitReadOnlyShareMode);
    controls.a4AutoRotateChk?.addEventListener("change", (e) => {
      const checked = Boolean(e.target.checked);
      state.a4AutoRotate = checked;
      controls.a4AutoRotateWrap?.classList.toggle("is-checked", checked);
      try { localStorage.setItem(A4_AUTO_ROTATE_LS_KEY, checked ? "1" : "0"); } catch {}
      showToast(checked
        ? "🔄 已開啟：雙照橫圖轉直、單照直圖轉橫放大列印（不影響原圖）"
        : "🖼️ 已關閉：報表將維持相片原始方向"
      );
    });
    if (Array.isArray(controls.watermarkModeBtns)) {
      controls.watermarkModeBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          const nextMode = normalizeWatermarkMode(btn.dataset.wmMode);
          state.watermarkMode = nextMode;
          updateWatermarkModeUI();
          try { localStorage.setItem(BATCH_WATERMARK_MODE_LS_KEY, nextMode); } catch {}
          const msg = nextMode === "extend"
            ? "📏 浮水印模式：底部延伸（不遮蓋照片畫面）"
            : nextMode === "off"
              ? "🚫 已關閉浮水印：輸出乾淨原圖"
              : "🖼️ 浮水印模式：內嵌底部";
          showToast(msg);
          const lbModal = document.getElementById("batchPhotoLightboxModal");
          if (lbModal && lbModal.style.display === "flex" && _lightboxState.list.length) {
            renderBatchLightboxFrame();
          }
        });
      });
    }
        syncBgLabelsBtnWithMap();

    // 監聽標籤/點位圖層切換事件，實現與圖層控制選單雙向即時連動
    window.addEventListener("poleLabelsToggled", (e) => {
      const isHidden = e && e.detail && typeof e.detail.hidden === "boolean"
        ? e.detail.hidden
        : (document.getElementById("toggleLabelsBtn")?.classList.contains("is-hidden") || false);
      updateBgLabelsBtnUI(isHidden);
    });

    // 監聽 Drive 還原事件
    window.addEventListener("batchMetersRestored", (e) => {
      try {
        // 優先讀取事件 detail 內傳遞的已解析資料，徹底避開 localStorage 延遲或舊版快取
        let saved = (e && e.detail && Array.isArray(e.detail.records) && e.detail.records.length > 0)
          ? e.detail.records
          : null;
        if (!saved || !saved.length) {
          try {
            const raw = JSON.parse(localStorage.getItem("tp_batch_meter_bookmarks_v1") || "[]");
            if (Array.isArray(raw) && raw.length > 0) saved = raw;
          } catch {}
        }
        // 若前面曾被舊版寫入 "undefined"，自動搶救還原
        if (!saved || !saved.length) {
          try {
            const undefRaw = JSON.parse(localStorage.getItem("undefined") || "[]");
            if (Array.isArray(undefRaw) && undefRaw.length > 0) {
              saved = undefRaw;
              localStorage.setItem("tp_batch_meter_bookmarks_v1", JSON.stringify(saved));
              localStorage.removeItem("undefined");
            }
          } catch {}
        }

        // 若備份檔物件結構包含 records 或 meters，自動解包
        if (!Array.isArray(saved) && saved && typeof saved === "object") {
          if (Array.isArray(saved.records)) saved = saved.records;
          else if (Array.isArray(saved.meters)) saved = saved.meters;
          else if (Array.isArray(saved.data)) saved = saved.data;
          else if (Array.isArray(saved.items)) saved = saved.items;
          else if (Array.isArray(saved.bookmarks)) saved = saved.bookmarks;
        }

        if (Array.isArray(saved) && saved.length > 0) {
          state.records = normalizeImportedRecords(saved);
          state.activeFilters = {};
          _dispatchHideAssigned = false;
          clearQuickSearchInput(false);
          localStorage.setItem("tp_batch_meter_bookmarks_v1", JSON.stringify(getCleanRecords()));
          hideBackgroundPoleLabels();
          renderBatchMarkers();
          renderBatchList();
          updateSummaryBadges();
          updateFilterStatusUI(state.records.length);
          setPanelOpen(true);
          switchTab("list");
          const map = getMap();
          if (map && state.records.length > 0) {
            const bounds = getBatchRecordsBounds();
            if (bounds && bounds.isValid()) map.fitBounds(bounds, { padding: [50, 50], maxZoom: 18 });
          }
          const doneCount = state.records.filter(r => r.inspected).length;
          showToast(`☁️ 已從 Google Drive 還原 ${state.records.length} 筆電表 (已跑 ${doneCount} 筆已自動同步隱藏)！`);
        } else {
          showToast("還原失敗：備份檔內無有效電表資料", "error");
        }
      } catch (err) {
        console.error("還原批次電表失敗：", err);
        showToast("還原解析錯誤：" + err.message, "error");
      }
    });

    // 監聽巡檢進度列按鈕
    if (controls.toggleHideDoneBtn) {
      controls.toggleHideDoneBtn.addEventListener("click", () => {
        toggleHideInspected();
      });
    }
    if (controls.viewModeBtn) {
      controls.viewModeBtn.addEventListener("click", () => {
        const nextMode = state.listViewMode === "compact" ? "full" : "compact";
        applyListViewMode(nextMode, { persist: true });
      });
    }

    // 監聽標記已跑與單筆移除
    document.addEventListener("click", (e) => {
      // 1. 移除單筆
      const delBtn = e.target.closest(".batch-remove-single-btn");
      if (delBtn && !delBtn.hasAttribute("onclick")) {
        const uid = delBtn.dataset.removeUid;
        if (uid) {
          removeRecordByUid(uid);
          return;
        }
        const idx = parseInt(delBtn.dataset.removeIdx, 10);
        if (!isNaN(idx) && state.records[idx]) {
          removeRecordByUid(state.records[idx].uid);
        }
        return;
      }

      // 2. 標記已跑 / 復原切換
      const inspectBtn = e.target.closest(".is-inspect[data-act-uid]");
      if (inspectBtn && !inspectBtn.hasAttribute("onclick")) {
        const uid = inspectBtn.dataset.actUid;
        if (uid) {
          toggleRecordInspected(uid);
        }
        return;
      }
    });
  }

  // 標記已跑 / 找不到切換 (依永久 uid 鎖定)
  function confirmToggleBatchInspected(uid) {
    const record = state.records.find(r => r.uid === uid);
    if (!record) return;
    const custText = escapeHtml(formatCustNo(record.custNo) || "--");
    const addrText = escapeHtml(record.addr || "--");
    const willMarkDone = !record.inspected;
    const willAutoHide = willMarkDone && state.hideInspected !== false && state.patrolStatusFilter !== "done";
    const infoHtml = `<div style="font-size:13px;line-height:1.6;color:#1e293b;">
      <div><strong>#${record.seqNo}</strong> 電號 <strong>${custText}</strong></div>
      <div style="color:#475569;margin-top:2px;">📍 ${addrText}</div>
      ${willMarkDone
        ? `<div style="margin-top:8px;font-size:12px;color:#0f766e;">${willAutoHide ? "確定標記為「已跑」？標記後將自動從地圖隱藏，可於清單「已跑」頁籤找回復原。" : "確定將此電表標記為「已跑」？"}</div>`
        : `<div style="margin-top:8px;font-size:12px;color:#475569;">確定取消「已跑」並復原為「待巡檢」？</div>`}
    </div>`;

    if (window.GlobalModal && window.GlobalModal.show) {
      window.GlobalModal.show({
        title: willMarkDone ? "確認標記已跑" : "確認復原待跑",
        content: infoHtml,
        type: "confirm",
        confirmText: willMarkDone ? "✓ 確定標記已跑" : "👁️ 確定復原",
        cancelText: "取消",
        onConfirm: () => toggleRecordInspected(uid)
      });
    } else {
      const msg = willMarkDone
        ? `確定標記 #${record.seqNo}（${formatCustNo(record.custNo) || "--"}）為已跑？`
        : `確定復原 #${record.seqNo}（${formatCustNo(record.custNo) || "--"}）為待巡檢？`;
      if (window.confirm(msg)) toggleRecordInspected(uid);
    }
  }

  function confirmRemoveBatchMeter(uid) {
    if (state.isReadOnlyShare) {
      showToast("此地圖為唯讀巡查模式，無法移除點位！", "dup");
      return;
    }
    const record = state.records.find(r => r.uid === uid);
    if (!record) return;
    const custText = escapeHtml(formatCustNo(record.custNo) || "--");
    const addrText = escapeHtml(record.addr || "--");
    const photoCount = Number(record._photoCount) || 0;
    const photoNote = photoCount > 0
      ? `並一併刪除已拍攝的 <strong>${photoCount} 張現場照片</strong>`
      : "若有拍攝現場照片亦會一併清除";
    const infoHtml = `<div style="font-size:13px;line-height:1.6;color:#1e293b;">
      <div><strong>#${record.seqNo}</strong> 電號 <strong>${custText}</strong></div>
      <div style="color:#475569;margin-top:2px;">📍 ${addrText}</div>
      <div style="margin-top:8px;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:8px 10px;color:#991b1b;font-size:12px;">
        將從批次清單與地圖永久移除，${photoNote}，移除後無法復原。
      </div>
    </div>`;

    if (window.GlobalModal && window.GlobalModal.show) {
      window.GlobalModal.show({
        title: "⚠️ 確認移除此電表",
        content: infoHtml,
        type: "confirm",
        confirmText: "🗑️ 確定移除",
        cancelText: "取消",
        onConfirm: () => removeRecordByUid(uid)
      });
    } else {
      const msg = `確定永久移除 #${record.seqNo}（${formatCustNo(record.custNo) || "--"}）與相關現場照片？移除後無法復原。`;
      if (window.confirm(msg)) removeRecordByUid(uid);
    }
  }

  window.__toggleBatchInspected = function(uid, opts) {
    if (opts && opts.confirm) confirmToggleBatchInspected(uid);
    else toggleRecordInspected(uid);
  };
  window.__toggleBatchNotFound = function(uid) { promptToggleRecordNotFound(uid); };
  window.__removeBatchMeter = function(uid, opts) {
    if (opts && opts.confirm) confirmRemoveBatchMeter(uid);
    else removeRecordByUid(uid);
  };

  window.__toggleBatchCardExpand = function(uid) {
    const card = document.querySelector(`.v2-batch-item[data-meter-uid="${uid}"]`);
    if (!card) return;
    const willExpand = !card.classList.contains("is-expanded");
    if (willExpand) {
      if (card.dataset.cardHydrated !== "1") {
        const idx = state.records.findIndex(item => item.uid === uid);
        if (idx >= 0) hydrateBatchCardDetails(card, state.records[idx], idx);
      }
      _expandedBatchCardUids.add(uid);
      card.classList.add("is-expanded");
    } else {
      _expandedBatchCardUids.delete(uid);
      card.classList.remove("is-expanded");
    }
  };

  function syncHoldBarDOM(container, record, hintText) {
    if (!container || !record) return;
    const showHold = Boolean(state.hideInspected !== false && record.inspected && record._keepVisibleWhileEditing);
    container.classList.toggle("has-editing-hold", showHold);
    let bar = container.querySelector(".batch-editing-hold-bar");
    if (showHold) {
      if (!bar) {
        bar = document.createElement("div");
        bar.className = "batch-editing-hold-bar";
        bar.innerHTML = `
          <span>${hintText}</span>
          <button type="button" class="batch-editing-hold-btn" onclick="event.stopPropagation(); window.__finishEditingBatchPhoto?.('${record.uid}');">✓ 完成隱藏</button>
        `;
        const anchor = container.querySelector(".v2-batch-item-footer, .batch-popup-item-actions");
        if (anchor) container.insertBefore(bar, anchor);
        else container.appendChild(bar);
      }
    } else if (bar) {
      bar.remove();
    }
  }

  function syncNotFoundNoteDOM(container, record, anchorSelector) {
    if (!container || !record) return;
    let noteEl = container.querySelector(".v2-batch-not-found-note");
    if (record.notFound && record.notFoundNote) {
      if (!noteEl) {
        noteEl = document.createElement("div");
        noteEl.className = "v2-batch-not-found-note";
        const anchor = anchorSelector ? container.querySelector(anchorSelector) : null;
        if (anchor && anchor.parentNode) {
          anchor.parentNode.insertBefore(noteEl, anchor);
        } else {
          container.appendChild(noteEl);
        }
      }
      noteEl.textContent = `❓ 找不到備註：${record.notFoundNote}`;
    } else if (noteEl) {
      noteEl.remove();
    }
  }

      // --- 局部精準更新 (O(1)) 效能核心：直接更新對應 DOM 與 Marker，避免全量重繪 ---
  function updateCardInspectedUI(record) {
    const card = document.querySelector(`.v2-batch-item[data-meter-uid="${record.uid}"]`);
    if (!card) {
      if (!shouldHideRecordCard(record)) {
        applyBatchCardVisibility();
      }
      return;
    }

    if (record._keepVisibleWhileEditing && card.dataset.cardHydrated !== "1") {
      const idx = state.records.indexOf(record);
      if (idx >= 0) hydrateBatchCardDetails(card, record, idx);
    }

    card.classList.toggle("is-inspected", record.inspected);
    card.classList.toggle("is-not-found", Boolean(record.notFound));

    const btn = card.querySelector(".batch-item-act-btn.is-inspect");
    if (btn) {
      btn.classList.toggle("is-done", record.inspected);
      btn.textContent = record.inspected ? "✓ 已跑 (復原)" : "👁️ 標記已跑";
      btn.title = record.inspected ? "點擊取消已跑並恢復顯示" : "標記此點已巡檢並隱藏";
    }

    const nfBtn = card.querySelector(".batch-item-act-btn.is-not-found");
    if (nfBtn) {
      nfBtn.classList.toggle("is-active", Boolean(record.notFound));
      nfBtn.textContent = record.notFound ? "❓ 找不到(編輯)" : "❓ 找不到";
      nfBtn.title = record.notFound ? "點擊編輯或取消找不到標記" : "標記此點找不到（可加備註）";
    }

    const titleSpan = card.querySelector(".v2-batch-item-title > span");
    if (titleSpan) {
      let badge = titleSpan.querySelector(".v2-batch-badge-inspected");
      if (record.inspected && !badge) {
        const span = document.createElement("span");
        span.className = "v2-batch-badge-inspected";
        span.textContent = "✓ 已跑";
        titleSpan.prepend(span);
      } else if (!record.inspected && badge) {
        badge.remove();
      }
      let nfBadge = titleSpan.querySelector(".v2-batch-badge-not-found");
      if (record.notFound && !nfBadge) {
        const span = document.createElement("span");
        span.className = "v2-batch-badge-not-found";
        span.textContent = "❓ 找不到";
        titleSpan.prepend(span);
      } else if (!record.notFound && nfBadge) {
        nfBadge.remove();
      }
    }

    if (card.dataset.cardHydrated === "1") {
      syncNotFoundNoteDOM(card, record, ".v2-batch-chips-row, .v2-batch-card-details, .batch-card-photo-actions, .v2-batch-item-footer");
    }
    syncHoldBarDOM(card, record, "📸 已標記已跑，暫保留供續拍第 2 張或刪照");
    card.style.display = shouldHideRecordCard(record) ? "none" : "";
  }

  function updatePopupInspectedUI(record) {
    const popupCard = document.querySelector(`.batch-popup-meter-item[data-popup-meter-uid="${record.uid}"]`);
    if (!popupCard) return;

    popupCard.classList.toggle("is-inspected", record.inspected);
    popupCard.classList.toggle("is-not-found", Boolean(record.notFound));

    const btn = popupCard.querySelector(".batch-popup-act-btn.is-inspect");
    if (btn) {
      btn.classList.toggle("is-done", record.inspected);
      btn.textContent = record.inspected ? "✓ 已跑(復原)" : "👁️ 標記已跑";
      btn.title = record.inspected ? "點擊取消已跑並恢復顯示" : "標記此點已巡檢並隱藏";
    }

    const nfBtn = popupCard.querySelector(".batch-popup-act-btn.is-not-found");
    if (nfBtn) {
      nfBtn.classList.toggle("is-active", Boolean(record.notFound));
      nfBtn.textContent = record.notFound ? "❓ 找不到(編輯)" : "❓ 找不到";
      nfBtn.title = record.notFound ? "點擊編輯或取消找不到標記" : "標記此點找不到（可加備註）";
    }

    const titleStrong = popupCard.querySelector("strong");
    if (titleStrong) {
      let badge = titleStrong.querySelector(".v2-batch-badge-inspected");
      if (record.inspected && !badge) {
        const newBadge = document.createElement("span");
        newBadge.className = "v2-batch-badge-inspected";
        newBadge.textContent = "✓ 已跑";
        titleStrong.appendChild(newBadge);
      } else if (!record.inspected && badge) {
        badge.remove();
      }
      let nfBadge = titleStrong.querySelector(".v2-batch-badge-not-found");
      if (record.notFound && !nfBadge) {
        const newBadge = document.createElement("span");
        newBadge.className = "v2-batch-badge-not-found";
        newBadge.textContent = "❓ 找不到";
        titleStrong.appendChild(newBadge);
      } else if (!record.notFound && nfBadge) {
        nfBadge.remove();
      }
    }

    syncNotFoundNoteDOM(popupCard, record, ".v2-batch-chips-row, .batch-popup-collapse, .batch-card-photo-actions, .batch-popup-item-actions");
    syncHoldBarDOM(popupCard, record, "📸 已標記已跑（關閉彈窗後自動隱藏）");
  }

  function updateMarkerInspectedUI(record) {
    if (!record || !state.records.includes(record)) return;
    if (!record.marker || !state.layerGroup) return;

    const group = record.marker._batchClusterGroup || [{ r: record }];
    const isClusterAllDone = group.every(g => g.r.inspected);
    const hasNotFound = group.some(g => g.r.notFound);
    const map = getMap();
    const bounds = map ? map.getBounds().pad(0.25) : null;
    const inView = bounds ? bounds.contains(record.marker.getLatLng()) : true;

    if (shouldHideMarkerGroup(record.marker)) {
      if (state.layerGroup.hasLayer(record.marker)) {
        state.layerGroup.removeLayer(record.marker);
      }
      if (record.marker.isPopupOpen && record.marker.isPopupOpen()) {
        getMap()?.closePopup();
      }
      return;
    }

    // 保留或還原可視範圍內點位，並同步已跑/找不到標記樣式
    if (inView) {
      if (!state.layerGroup.hasLayer(record.marker)) {
        state.layerGroup.addLayer(record.marker);
        syncBatchMarkerTooltip(record.marker);
      }
    }
    applyBatchMarkerDoneClass(record.marker, isClusterAllDone, true, hasNotFound);
    applyBatchMarkerClusterBadge(record.marker, true);
  }

  // 標記已跑切換 (O(1) 局部即時更新)
  function toggleRecordInspected(uid) {
    const record = state.records.find(r => r.uid === uid);
    if (!record) return;
    record._keepVisibleWhileEditing = false;
    setRecordInspectedState(record, !record.inspected);

    const actuallyHidden = record.inspected && state.hideInspected !== false && state.patrolStatusFilter !== "done";
    const hideSuffix = actuallyHidden ? " (已隱藏)" : "";
    showToast(record.inspected ? `✓ 已標記 #${record.seqNo} 為已跑${hideSuffix}` : `👁️ 已復原 #${record.seqNo} 為待巡檢`);
  }

  // 永久刪除單筆 (O(1) 局部即時移除)
  function removeRecordByUid(uid) {
    if (state.isReadOnlyShare) {
      showToast("此地圖為唯讀巡查模式，無法移除點位！", "dup");
      return;
    }
    const idx = state.records.findIndex(r => r.uid === uid);
    if (idx === -1) return;
    const removed = state.records.splice(idx, 1)[0];

    // 1. 局部移除地圖圖標（單戶或多戶皆須先移出 _batchClusterGroup，防止 popupclose 將已刪圖標復活）
    const marker = removed.marker;
    if (marker) {
      const group = marker._batchClusterGroup;
      if (Array.isArray(group)) {
        const gIdx = group.findIndex(g => g.r.uid === uid);
        if (gIdx !== -1) group.splice(gIdx, 1);
      }
      if (Array.isArray(group) && group.length > 0) {
        const primaryRec = group[0].r;
        group.forEach(item => { item.r._clusterSize = group.length; });
        marker._batchPopupAppliedKey = null;
        if (typeof marker.setPopupContent === "function") {
          marker.setPopupContent(buildBatchMarkerPopupHtml(group));
        }
        applyBatchMarkerClusterBadge(marker, true);
        updateRecordMarkerLabel(primaryRec);
        applyBatchMarkerDoneClass(marker, group.every(g => g.r.inspected), true, group.some(g => g.r.notFound));
        refreshAllBatchPhotoSlots();
      } else {
        marker._batchClusterGroup = [];
        marker._batchPopupAppliedKey = null;
        try { marker.closeTooltip?.(); } catch (e) {}
        try { marker.unbindTooltip?.(); } catch (e) {}
        try { marker.closePopup?.(); } catch (e) {}
        try { marker.unbindPopup?.(); } catch (e) {}
        if (state.layerGroup && state.layerGroup.hasLayer(marker)) {
          state.layerGroup.removeLayer(marker);
        }
        try { marker.remove?.(); } catch (e) {}
      }
    }
    removed.marker = null;

    // 2. 釋放 blob 縮圖並局部移除抽屜卡片與分頁快取
    const card = document.querySelector(`.v2-batch-item[data-meter-uid="${uid}"]`);
    if (card) {
      card.querySelectorAll('img[src^="blob:"]').forEach(img => { try { URL.revokeObjectURL(img.src); } catch {} });
      card.remove();
    }
    if (Array.isArray(_batchListFilteredItems)) {
      const fIdx = _batchListFilteredItems.findIndex(it => it?.r?.uid === uid);
      if (fIdx !== -1) {
        _batchListFilteredItems.splice(fIdx, 1);
        _batchListRenderedCount = Math.max(0, _batchListRenderedCount - 1);
      }
    }
    if (_dispatchSelectedUids?.has?.(uid)) {
      _dispatchSelectedUids.delete(uid);
      if (_dispatchSelectActive) syncDispatchBarUI();
    }

    // 3. 釋放彈窗 blob 並局部移除地圖彈窗項目
    const popupItem = document.querySelector(`.batch-popup-meter-item[data-popup-meter-uid="${uid}"]`);
    if (popupItem) {
      popupItem.querySelectorAll('img[src^="blob:"]').forEach(img => { try { URL.revokeObjectURL(img.src); } catch {} });
      popupItem.remove();
    }
    const remainingInPopup = document.querySelectorAll(".batch-popup-meter-item");
    if (!remainingInPopup || remainingInPopup.length === 0) {
      getMap()?.closePopup();
    }

    // 4. 同步清除該點位現場照片，避免成為無主幽靈相片
    if (window.BatchPhotoDB) {
      try { window.BatchPhotoDB.deletePhotosForUid(uid); } catch (e) {}
    }

    persistBatchRecordsToStorage();
    updateSummaryBadges();
    updateFilterStatusUI();
    updatePhotoFilterUI();
    updateBatchPhotoStorageStat();
    updateBatchLabelFabVisibility();
    updateBatchViewportCulling();
    showToast(`已移除 #${removed.seqNo} 標記與相片`);
  }

  // 切換是否隱藏已跑點位 (就地切換 DOM 與圖層，避免重算與重建)
  function toggleHideInspected() {
    state.hideInspected = !state.hideInspected;
    updatePatrolToggleUI();

    const isHiding = state.hideInspected !== false;
    state.records.forEach(r => {
      r._keepVisibleWhileEditing = false;
      r._tempInspectPeek = false;
    });
    applyBatchCardVisibility();

    // 2. 地圖圖層與視野動態裁切
    updateBatchViewportCulling();

    if (isHiding && state.photoStatusFilter !== "has_photo" && state.photoStatusFilter !== "today_photo") {
      // 若當前開啟的彈窗所屬點位已被隱藏，關閉彈窗
      const activePopupUid = document.querySelector(".batch-popup-meter-item")?.dataset?.popupMeterUid;
      if (activePopupUid) {
        const activeRec = state.records.find(r => r.uid === activePopupUid);
        if (activeRec && activeRec.inspected) {
          getMap()?.closePopup();
        }
      }
    }

    updateSummaryBadges();
    showToast(state.hideInspected ? "已開啟：隱藏已跑點位" : "已開啟：顯示全部點位 (包含已跑)");
  }

  // 嘗試還原本地暫存
  function restoreLocalCachedBatch() {
    try {
      const cached = JSON.parse(localStorage.getItem("tp_batch_meter_bookmarks_v1") || "[]");
      if (Array.isArray(cached) && cached.length > 0) {
        state.records = normalizeImportedRecords(cached);
        renderBatchMarkers();
        renderBatchList();
        updateSummaryBadges();
        updateFilterStatusUI(state.records.length);
      } else {
        state.records = [];
    _expandedBatchCardUids.clear();
    _batchPhotosByUidCache.clear();
    _batchListFilteredItems = [];
    _batchListRenderedCount = 0;
    disconnectBatchListObserver();
        state._dominantDistrict = "";
        if (state.layerGroup) state.layerGroup.clearLayers();
        renderBatchList();
        updateSummaryBadges(0, 0, 0);
        updateFilterStatusUI(0);
        updatePhotoFilterUI();
        updateBatchPhotoStorageStat();
        updateBatchLabelFabVisibility();
      }
    } catch (err) {
      console.error("restoreLocalCachedBatch error:", err);
    }
  }

  // --- 專屬分享連結與訪客巡查模式 (方案二：綁定 Google 雲端硬碟，可透過刪除雲端作廢) ---

  function getDriveShareProxyUrl(fileId) {
    const host = typeof window !== "undefined" ? window.location.hostname : "";
    const base = (host === "localhost" || host === "127.0.0.1" || host.includes("vercel.app"))
      ? "/api/drive-share"
      : "https://taipower-taiwan-map.vercel.app/api/drive-share";
    return `${base}?id=${encodeURIComponent(fileId)}`;
  }

  function ensureQRCode() {
    if (window.QRCode) return Promise.resolve();
    return new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js";
      s.onload = () => resolve();
      s.onerror = () => resolve();
      document.head.appendChild(s);
    });
  }

  function uint8ArrayToBase64Url(bytes) {
    let binary = "";
    const len = bytes.byteLength;
    const chunk = 0x8000;
    for (let i = 0; i < len; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunk, len)));
    }
    return btoa(binary)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }

  function base64UrlToUint8Array(base64url) {
    let base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
    while (base64.length % 4) {
      base64 += "=";
    }
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  async function compressShareData(data) {
    const jsonStr = JSON.stringify(data);
    if (typeof CompressionStream !== "undefined") {
      const stream = new Blob([jsonStr]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      const buffer = await new Response(stream).arrayBuffer();
      return uint8ArrayToBase64Url(new Uint8Array(buffer));
    }
    return btoa(unescape(encodeURIComponent(jsonStr))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  async function decompressShareData(b64) {
    if (typeof DecompressionStream !== "undefined") {
      try {
        const bytes = base64UrlToUint8Array(b64);
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        const text = await new Response(stream).text();
        return JSON.parse(text);
      } catch (err) {
        console.warn("DecompressionStream 解壓失敗，嘗試降級解析：", err);
      }
    }
    const base64 = b64.replace(/-/g, "+").replace(/_/g, "/");
    const jsonStr = decodeURIComponent(escape(atob(base64)));
    return JSON.parse(jsonStr);
  }

  function hashString(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) {
      h = Math.imul(31, h) + s.charCodeAt(i) | 0;
    }
    return Math.abs(h).toString(36);
  }

  function cleanExtraForShare(extra, rec) {
    if (!extra || typeof extra !== "object") return "";
    const skipKeys = new Set([
      "電號", "custno", "用電地址", "地址", "addr", "address",
      "土木設備", "桿名", "設備", "pole", "圖號座標", "圖號", "code", "定位型態"
    ]);
    const filtered = {};
    for (const [k, v] of Object.entries(extra)) {
      const cleanK = String(k || "").trim();
      const cleanV = String(v ?? "").trim();
      if (!cleanK || !cleanV) continue;
      if (skipKeys.has(cleanK) || skipKeys.has(cleanK.toLowerCase())) continue;
      filtered[cleanK] = cleanV;
    }
    return Object.entries(filtered).map(([k, v]) => `${k}:${v}`).join(";");
  }

  function tupleToRecord(t, idx) {
    const extra = {};
    if (t[11]) {
      String(t[11]).split(";").forEach(pair => {
        const p = pair.split(":");
        if (p[0]) extra[p[0]] = p.slice(1).join(":");
      });
    }
    const isDoorplate = Number(t[9]) === 1;
    const isInspected = Number(t[10]) === 1;
    const custNo = String(t[3] || "");
    const addr = String(t[4] || "");
    const pole = String(t[5] || "");
    const code = String(t[6] || "");
    const meterNo = String(t[7] || "");
    const inspectTerm = String(t[8] || "");

    if (custNo && !extra["電號"]) extra["電號"] = custNo;
    if (addr && !extra["用電地址"]) extra["用電地址"] = addr;
    if (pole && !extra["土木設備"]) extra["土木設備"] = pole;
    if (code && !extra["圖號座標"]) extra["圖號座標"] = code;
    if (meterNo && !extra["表號"]) extra["表號"] = meterNo;
    if (inspectTerm && !extra["檢驗期別"]) extra["檢驗期別"] = inspectTerm;
    if (!extra["定位型態"]) extra["定位型態"] = isDoorplate ? "🏠 門牌定位" : "⚡ 圖號定位";

    return {
      seqNo: Number(t[0]) || (idx + 1),
      uid: `bm_share_${Date.now()}_${t[0] || idx}_${Math.random().toString(36).slice(2, 6)}`,
      lat: Number(t[1]),
      lng: Number(t[2]),
      custNo,
      addr,
      pole,
      code,
      meterNo,
      inspectTerm,
      locType: isDoorplate ? "doorplate" : "grid",
      locLabel: isDoorplate ? "🏠 電子門牌精準定位（用戶住家）" : "⚡ 圖號座標定位（現場掛表電桿）",
      inspected: isInspected,
      extra: Object.keys(extra).length > 0 ? extra : null
    };
  }

  function saveGuestInspectedState() {
    if (!state.isReadOnlyShare || !state.shareHash) return;
    try {
      const inspectedSeqNos = state.records.filter(r => r.inspected).map(r => r.seqNo);
      localStorage.setItem(getShareInspectedKey(state.shareHash), JSON.stringify(inspectedSeqNos));
      const notFoundMap = {};
      state.records.forEach(r => {
        if (r.notFound) notFoundMap[String(r.seqNo)] = String(r.notFoundNote || "").trim().slice(0, 60);
      });
      localStorage.setItem(getShareNotFoundKey(state.shareHash), JSON.stringify(notFoundMap));
      touchShareRegistry(state.shareHash, state.shareTitle);
    } catch (e) {}
  }

  function loadGuestNotFoundMap(shareHash) {
    try {
      const raw = localStorage.getItem(getShareNotFoundKey(shareHash));
      if (!raw) return null;
      const obj = JSON.parse(raw);
      return (obj && typeof obj === "object" && !Array.isArray(obj)) ? obj : null;
    } catch {
      return null;
    }
  }

  function applyDeterministicShareUids(records, shareHash) {
    const pfx = getShareUidPrefix(shareHash);
    return (records || []).map((r, idx) => {
      const seq = r.seqNo || (idx + 1);
      const cleanCust = String(r.custNo || r.code || idx).replace(/[^a-zA-Z0-9_-]/g, "") || String(idx);
      return {
        ...r,
        seqNo: seq,
        uid: `${pfx}${seq}_${cleanCust}`
      };
    });
  }

  function loadGuestInspectedSeqSet(shareHash) {
    try {
      const rawSaved = localStorage.getItem(getShareInspectedKey(shareHash))
        || sessionStorage.getItem("tp_guest_inspected_" + shareHash);
      if (!rawSaved) return null;
      const arr = JSON.parse(rawSaved);
      return Array.isArray(arr) ? new Set(arr) : null;
    } catch {
      return null;
    }
  }

  async function createShortUrl(longUrl) {
    // 1. 優先透過 is.gd 產生極簡短網址 (直接支援 CORS，且 301 重定向保留 Hash)
    try {
      const isGdUrl = `https://is.gd/create.php?format=json&url=${encodeURIComponent(longUrl)}`;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const tid = ctrl ? setTimeout(() => ctrl.abort(), 4000) : null;
      const res = await fetch(isGdUrl, { signal: ctrl?.signal, method: "GET" });
      if (tid) clearTimeout(tid);
      if (res.ok) {
        const json = await res.json();
        if (json && json.shorturl) {
          return json.shorturl;
        }
      }
    } catch (e) {
      console.warn("is.gd 短網址嘗試失敗，切換備用短網址服務：", e);
    }

    // 2. 備用：呼叫專屬 Vercel 邊緣 API 短網址轉址 (自動串接 TinyURL)
    try {
      const vercelEndpoint = "https://taipower-taiwan-map.vercel.app/api/shorten";
      const ctrl2 = typeof AbortController !== "undefined" ? new AbortController() : null;
      const tid2 = ctrl2 ? setTimeout(() => ctrl2.abort(), 4500) : null;
      const res2 = await fetch(`${vercelEndpoint}?url=${encodeURIComponent(longUrl)}`, { signal: ctrl2?.signal });
      if (tid2) clearTimeout(tid2);
      if (res2.ok) {
        const json2 = await res2.json();
        if (json2 && json2.shortUrl) {
          return json2.shortUrl;
        }
      }
    } catch (e2) {
      console.warn("Vercel 短網址服務連線跳過：", e2);
    }

    // 3. 降級回傳完整網址
    return longUrl;
  }

  // 彙整目前生效中的條件篩選設定，供派工分享帶入（無篩選時回傳 null，確保分享視窗零干擾）
  function buildSharePresetFilter() {
    if (!state.records || !state.records.length) return null;
    const dims = getFilterableDimensions();
    const filtersObj = {};
    const summaryParts = [];

    dims.forEach(dim => {
      const set = state.activeFilters[dim.key];
      if (!set || !(set instanceof Set) || set.size === 0 || set.size >= dim.values.length) return;
      const vals = Array.from(set);
      filtersObj[dim.key] = vals;

      const yearGroups = extractYearGroups(dim);
      if (yearGroups.length > 0) {
        const coveredVals = new Set();
        const fullYears = [];
        yearGroups.forEach(g => {
          const hit = g.vals.filter(v => set.has(v)).length;
          if (hit === g.vals.length) {
            fullYears.push(g.year);
            g.vals.forEach(v => coveredVals.add(v));
          }
        });
        if (fullYears.length > 0 && coveredVals.size === set.size) {
          summaryParts.push(`${dim.key} ${fullYears.join("、")}年`);
          return;
        }
      }
      summaryParts.push(`${dim.key} ${vals.length}項`);
    });

    if (summaryParts.length === 0) return null;
    return {
      mode: state.filterDisplayMode === "highlight" ? "highlight" : "hide",
      filters: filtersObj,
      summary: summaryParts.join(" · "),
      matchedCount: state.records.filter(r => !r.filteredOut).length,
      totalCount: state.records.length
    };
  }

  // 於載入派工分享時還原預設篩選設定（向下相容完整格式與 #share= 精簡格式）
  function applySharePresetFilter(presetFilter) {
    state.activeFilters = {};
    state.filterDisplayMode = "hide";
    if (!presetFilter || typeof presetFilter !== "object" || !state.records || !state.records.length) {
      return null;
    }
    const rawFilters = (presetFilter.filters && typeof presetFilter.filters === "object")
      ? presetFilter.filters
      : ((presetFilter.f && typeof presetFilter.f === "object") ? presetFilter.f : null);
    if (!rawFilters) return null;

    const rawMode = String(presetFilter.mode || presetFilter.m || "hide");
    const dims = getFilterableDimensions();
    let appliedCount = 0;

    dims.forEach(dim => {
      const arr = rawFilters[dim.key];
      if (!Array.isArray(arr) || !arr.length) return;
      const validAll = new Set(dim.values.map(v => v.val));
      const valid = arr.map(v => String(v)).filter(v => validAll.has(v));
      if (valid.length > 0 && valid.length < dim.values.length) {
        state.activeFilters[dim.key] = new Set(valid);
        appliedCount++;
      }
    });

    if (!appliedCount) {
      state.activeFilters = {};
      state.filterDisplayMode = "hide";
      return null;
    }

    state.filterDisplayMode = (rawMode === "highlight" || rawMode === "h") ? "highlight" : "hide";
    state.records.forEach(r => {
      r.filteredOut = !isRecordVisible(r);
    });
    return {
      mode: state.filterDisplayMode,
      matchedCount: state.records.filter(r => !r.filteredOut).length
    };
  }

  function toCleanShareRecordList(records) {
    return (records || []).map(r => ({
      seqNo: r.seqNo,
      uid: r.uid,
      inspected: Boolean(r.inspected),
      notFound: r.inspected ? false : Boolean(r.notFound),
      notFoundNote: (r.notFound && !r.inspected) ? String(r.notFoundNote || "").trim().slice(0, 60) : "",
      custNo: r.custNo || "",
      addr: r.addr || "",
      pole: r.pole || "",
      code: r.code || "",
      meterNo: r.meterNo || "",
      inspectTerm: r.inspectTerm || "",
      locType: r.locType || "grid",
      locLabel: r.locLabel || "",
      lat: r.lat,
      lng: r.lng,
      extra: r.extra || null
    }));
  }

  function getShareScopeCandidates(preselectedUids = null) {
    const all = (state.records || []).slice();
    const hasQuickSearch = Boolean(String(state.quickSearchQuery || "").trim());
    const hasCondFilter = hasActiveConditionFilter();
    const filtered = (hasCondFilter || hasQuickSearch)
      ? all.filter(r => (!hasCondFilter || !r.filteredOut) && (!hasQuickSearch || recordMatchesQuickSearch(r, state.quickSearchQuery)))
      : [];
    const pending = all.filter(r => !r.inspected);
    const map = getMap();
    const viewBounds = map && typeof map.getBounds === "function" ? map.getBounds() : null;
    const viewport = viewBounds
      ? all.filter(r => isRecordSelectableOnMap(r) && viewBounds.contains([r.lat, r.lng]))
      : [];
    const seqs = all.map(r => Number(r.seqNo)).filter(n => Number.isFinite(n) && n > 0);
    const minSeq = seqs.length ? Math.min(...seqs) : 1;
    const maxSeq = seqs.length ? Math.max(...seqs) : all.length;
    const custom = (preselectedUids instanceof Set && preselectedUids.size > 0)
      ? all.filter(r => preselectedUids.has(r.uid))
      : [];
    return {
      all,
      filtered,
      hasFilteredSubset: filtered.length > 0 && filtered.length < all.length,
      pending,
      hasPendingSubset: pending.length > 0 && pending.length < all.length,
      viewport,
      minSeq,
      maxSeq,
      custom,
      hasCustom: custom.length > 0
    };
  }

  // 點擊「分享連結」時：支援方案 A（範圍選擇）與方案 B（地圖拉框／點選派工），保留原始序號且不動母檔
  async function handleShareLinkClick(arg = null) {
    if (state.isReadOnlyShare) {
      showToast("現場派工巡查模式禁止再次分享！", "dup");
      return;
    }
    if (!state.records || !state.records.length) {
      showToast("目前沒有批次電表標記可分享！請先進行標記。", "dup");
      return;
    }

    const preselectedUids = (arg && !(arg instanceof Event) && arg.preselectedUids instanceof Set && arg.preselectedUids.size > 0)
      ? new Set(arg.preselectedUids)
      : null;
    const scopes = getShareScopeCandidates(preselectedUids);
    const defaultScope = scopes.hasCustom ? "custom" : "all";
    const currentPreset = buildSharePresetFilter();
    const nextAutoBatch = getNextAutoDispatchBatchName();
    const defaultMarkChecked = defaultScope !== "all";

    const getRangeRecords = (startVal, endVal) => {
      const s = Number(startVal);
      const e = Number(endVal);
      if (!Number.isFinite(s) || !Number.isFinite(e)) return [];
      const lo = Math.min(s, e);
      const hi = Math.max(s, e);
      return scopes.all.filter(r => Number(r.seqNo) >= lo && Number(r.seqNo) <= hi);
    };

    let shareOpts = {
      shareTitle: "",
      resetInspected: true,
      presetFilter: null,
      records: toCleanShareRecordList(scopes.all),
      recordUids: scopes.all.map(r => r.uid),
      scopeLabel: ""
    };

    if (window.GlobalModal && window.GlobalModal.show) {
      const initialRecs = defaultScope === "custom" ? scopes.custom : scopes.all;
      const initialDone = initialRecs.filter(r => r.inspected).length;
      const scopeOptHtml = (val, label, extra = "", disabled = false) => `
        <label class="bm-share-scope-opt${disabled ? " is-disabled" : ""}${defaultScope === val ? " is-checked" : ""}">
          <input type="radio" name="bmShareScope" value="${val}" ${defaultScope === val ? "checked" : ""} ${disabled ? "disabled" : ""} />
          <span>${label}</span>
          ${extra}
        </label>
      `;
      const customHtml = scopes.hasCustom
        ? scopeOptHtml("custom", `🟩 地圖框選點位（已選 <strong>${scopes.custom.length}</strong> 只）`, `<button type="button" id="bmShareEditMapSelectBtn" class="bm-share-inline-btn">重新框選</button>`)
        : "";
      const filteredHtml = scopes.hasFilteredSubset
        ? scopeOptHtml("filtered", `🌪️ 僅目前篩選／搜尋結果（<strong>${scopes.filtered.length}</strong> 只）`)
        : "";
      const pendingHtml = scopes.hasPendingSubset
        ? scopeOptHtml("pending", `⏳ 僅尚未已跑（待跑 <strong>${scopes.pending.length}</strong> 只）`)
        : "";
      const viewportHtml = scopeOptHtml(
        "viewport",
        scopes.viewport.length > 0
          ? `🗺️ 目前地圖視野內（<strong>${scopes.viewport.length}</strong> 只）`
          : `🗺️ 目前地圖視野內（視野內無點位）`,
        "",
        scopes.viewport.length === 0
      );
      const rangeHtml = `
        <label class="bm-share-scope-opt">
          <input type="radio" name="bmShareScope" value="range" />
          <span class="bm-share-range-row">
            🔢 序號
            <input type="number" id="bmShareRangeStart" min="${scopes.minSeq}" max="${scopes.maxSeq}" value="${scopes.minSeq}" />
            ～
            <input type="number" id="bmShareRangeEnd" min="${scopes.minSeq}" max="${scopes.maxSeq}" value="${Math.min(scopes.maxSeq, scopes.minSeq + Math.max(0, Math.min(99, scopes.maxSeq - scopes.minSeq)))}" />
            <span id="bmShareRangeCount" class="bm-share-range-count"></span>
          </span>
        </label>
      `;

      const presetFilterOptionHtml = currentPreset ? `
              <label id="bmSharePresetFilterWrap" style="display:flex;align-items:flex-start;gap:8px;margin-top:8px;padding:8px 10px;background:#fffbeb;border:1px solid #fcd34d;border-radius:6px;cursor:pointer;font-size:12px;color:#92400e;">
                <input id="bmShareIncludeFilterChk" type="checkbox" checked style="margin-top:2px;flex-shrink:0;" />
                <span>
                  <strong>一併帶入目前的篩選設定（${currentPreset.mode === "highlight" ? "✨ 高亮顯示全部" : "🙈 只看符合"}）</strong><br>
                  <span style="color:#b45309;">${escapeHtml(currentPreset.summary)}（符合 ${currentPreset.matchedCount} / ${currentPreset.totalCount} 筆）；同仁開啟即自動套用，仍可隨時切換或重設。</span>
                </span>
              </label>
      ` : "";

      const getCurrentSelection = () => {
        const checkedScope = document.querySelector('input[name="bmShareScope"]:checked')?.value || defaultScope;
        let recs = scopes.all;
        let label = "";
        if (checkedScope === "custom") { recs = scopes.custom; label = `地圖框選 ${recs.length}只`; }
        else if (checkedScope === "filtered") { recs = scopes.filtered; label = `篩選結果 ${recs.length}只`; }
        else if (checkedScope === "pending") { recs = scopes.pending; label = `僅待跑 ${recs.length}只`; }
        else if (checkedScope === "viewport") { recs = scopes.viewport; label = `地圖視野內 ${recs.length}只`; }
        else if (checkedScope === "range") {
          const s = document.getElementById("bmShareRangeStart")?.value;
          const e = document.getElementById("bmShareRangeEnd")?.value;
          recs = getRangeRecords(s, e);
          const lo = Math.min(Number(s), Number(e));
          const hi = Math.max(Number(s), Number(e));
          label = `序號 #${lo}~#${hi}`;
        }
        return { scope: checkedScope, recs, label };
      };

      const modalRes = await new Promise((resolve) => {
        let settled = false;
        const finish = (val) => {
          if (settled) return;
          settled = true;
          const gmConfirm = document.getElementById("gmConfirmBtn");
          if (gmConfirm) gmConfirm.disabled = false;
          resolve(val);
        };

        window.GlobalModal.show({
          title: "🔗 建立現場派工分享連結",
          content: `
            <div style="font-size:13px;line-height:1.5;color:#334155;">
              <div style="margin-bottom:8px;">
                派工名稱（自己與同仁皆可一眼辨識，最多 40 字；可留空）：
                <input id="bmShareTitleInput" type="text" maxlength="40" placeholder="例：新化洋子段巡檢、王小明 12/31"
                  style="width:100%;margin-top:5px;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;box-sizing:border-box;" />
              </div>
              <div class="bm-share-scope-box">
                <div class="bm-share-scope-title">📦 本次派工範圍 <small>（保留原始序號，不影響本機母檔）</small></div>
                ${customHtml}
                ${scopeOptHtml("all", `🌐 全部電表（<strong>${scopes.all.length}</strong> 只）`)}
                ${filteredHtml}
                ${pendingHtml}
                ${viewportHtml}
                ${rangeHtml}
                <button type="button" id="bmShareOpenMapSelectBtn" class="bm-share-map-btn">🟩 改用地圖拉框／點選派工…</button>
              </div>
              <label style="display:flex;align-items:flex-start;gap:8px;padding:8px 10px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;cursor:pointer;font-size:12px;color:#065f46;">
                <input id="bmShareResetInspectedChk" type="checkbox" checked style="margin-top:2px;flex-shrink:0;" />
                <span>
                  <strong>全部重置為「待跑」給同仁重新巡查</strong>（推薦）<br>
                  <span id="bmShareResetSubText" style="color:#047857;">目前選取範圍已有 ${initialDone} / ${initialRecs.length} 戶為已跑；勾選後同仁點開會看見完整 ${initialRecs.length} 戶待跑，不影響您本機進度。</span>
                </span>
              </label>
              <label id="bmShareMarkDispatchWrap" style="display:flex;align-items:flex-start;gap:8px;margin-top:8px;padding:8px 10px;background:#f5f3ff;border:1px solid #c4b5fd;border-radius:6px;cursor:pointer;font-size:12px;color:#5b21b6;">
                <input id="bmShareMarkDispatchChk" type="checkbox" ${defaultMarkChecked ? "checked" : ""} style="margin-top:2px;flex-shrink:0;" />
                <span>
                  <strong id="bmShareMarkDispatchLabel">🏷️ 同時在母清單標記為已派工（批號：${escapeHtml(nextAutoBatch)}）</strong><br>
                  <span style="color:#6d28d9;">獨立記錄於母清單，完全不影響現場已跑與相片；下次圈選可一鍵隱藏已派工點位。</span>
                </span>
              </label>
              ${presetFilterOptionHtml}
            </div>
          `,
          type: "confirm",
          confirmText: `☁️ 建立分享連結（${initialRecs.length} 只）`,
          cancelText: "取消",
          onConfirm: () => {
            const titleVal = document.getElementById("bmShareTitleInput")?.value?.trim() || "";
            const resetVal = Boolean(document.getElementById("bmShareResetInspectedChk")?.checked);
            const includeFilter = Boolean(document.getElementById("bmShareIncludeFilterChk")?.checked);
            const markDispatched = Boolean(document.getElementById("bmShareMarkDispatchChk")?.checked);
            const sel = getCurrentSelection();
            const hasMixedFilter = sel.recs.some(r => !r.filteredOut) && sel.recs.some(r => r.filteredOut);
            finish({
              ok: true,
              shareTitle: titleVal,
              resetInspected: resetVal,
              markDispatched,
              dispatchBatchName: titleVal || nextAutoBatch,
              recs: sel.recs,
              scopeLabel: sel.label,
              presetFilter: (currentPreset && sel.scope !== "filtered" && includeFilter && hasMixedFilter)
                ? { mode: currentPreset.mode, filters: currentPreset.filters, summary: currentPreset.summary }
                : null
            });
          },
          onCancel: () => finish({ ok: false })
        });

        setTimeout(() => {
          const rangeStart = document.getElementById("bmShareRangeStart");
          const rangeEnd = document.getElementById("bmShareRangeEnd");
          const rangeCount = document.getElementById("bmShareRangeCount");
          const resetSub = document.getElementById("bmShareResetSubText");
          const presetWrap = document.getElementById("bmSharePresetFilterWrap");
          const presetChk = document.getElementById("bmShareIncludeFilterChk");
          const markChk = document.getElementById("bmShareMarkDispatchChk");
          const markLabel = document.getElementById("bmShareMarkDispatchLabel");
          const titleInp = document.getElementById("bmShareTitleInput");
          const gmConfirm = document.getElementById("gmConfirmBtn");
          let markChkTouched = false;

          const syncMarkDispatchLabel = () => {
            if (!markLabel) return;
            const bn = titleInp?.value?.trim() || nextAutoBatch;
            markLabel.textContent = `🏷️ 同時在母清單標記為已派工（批號：${bn}）`;
          };
          markChk?.addEventListener("change", () => { markChkTouched = true; });
          titleInp?.addEventListener("input", syncMarkDispatchLabel);

          const syncModalScopeUI = () => {
            document.querySelectorAll(".bm-share-scope-opt").forEach(lbl => {
              const r = lbl.querySelector('input[name="bmShareScope"]');
              lbl.classList.toggle("is-checked", Boolean(r?.checked));
            });
            if (rangeStart && rangeEnd && rangeCount) {
              const rRecs = getRangeRecords(rangeStart.value, rangeEnd.value);
              rangeCount.textContent = `共 ${rRecs.length} 只`;
            }
            const sel = getCurrentSelection();
            const count = sel.recs.length;
            const doneCnt = sel.recs.filter(r => r.inspected).length;
            if (gmConfirm) {
              gmConfirm.disabled = count === 0;
              gmConfirm.textContent = count > 0 ? `☁️ 建立分享連結（${count} 只）` : "所選範圍無電表";
            }
            if (resetSub) {
              resetSub.textContent = `目前選取範圍已有 ${doneCnt} / ${count} 戶為已跑；勾選後同仁點開會看見完整 ${count} 戶待跑，不影響您本機進度。`;
            }
            if (presetWrap) {
              const hidePreset = sel.scope === "filtered";
              presetWrap.style.display = hidePreset ? "none" : "flex";
              if (hidePreset && presetChk) presetChk.checked = false;
            }
            if (!markChkTouched && markChk) {
              markChk.checked = sel.scope !== "all";
            }
            syncMarkDispatchLabel();
          };

          document.querySelectorAll('input[name="bmShareScope"]').forEach(el => {
            el.addEventListener("change", syncModalScopeUI);
          });
          [rangeStart, rangeEnd].forEach(inp => {
            inp?.addEventListener("input", () => {
              const rangeRadio = document.querySelector('input[name="bmShareScope"][value="range"]');
              if (rangeRadio && !rangeRadio.checked) rangeRadio.checked = true;
              syncModalScopeUI();
            });
          });

          const openMapSelect = (seedSet) => {
            if (window.GlobalModal?.overlay) window.GlobalModal.overlay.style.display = "none";
            finish({ ok: false, openMapSelect: true, seedUids: seedSet });
          };
          document.getElementById("bmShareOpenMapSelectBtn")?.addEventListener("click", () => {
            openMapSelect(preselectedUids ? new Set(preselectedUids) : null);
          });
          document.getElementById("bmShareEditMapSelectBtn")?.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            openMapSelect(preselectedUids ? new Set(preselectedUids) : null);
          });

          syncModalScopeUI();
        }, 30);
      });

      if (modalRes && modalRes.openMapSelect) {
        enterBatchDispatchSelectMode(modalRes.seedUids || null);
        return;
      }
      if (!modalRes || !modalRes.ok) return;
      if (!modalRes.recs || !modalRes.recs.length) {
        showToast("所選範圍內沒有符合的電表，請調整範圍後再試", "dup");
        return;
      }
      shareOpts = {
        shareTitle: modalRes.shareTitle,
        resetInspected: modalRes.resetInspected,
        presetFilter: modalRes.presetFilter,
        records: toCleanShareRecordList(modalRes.recs),
        recordUids: modalRes.recs.map(r => r.uid),
        scopeLabel: modalRes.scopeLabel || "",
        markDispatched: Boolean(modalRes.markDispatched),
        dispatchBatchName: modalRes.dispatchBatchName || ""
      };
    }

    if (window.__bookmarkDrive && window.__bookmarkDrive.share) {
      window.__bookmarkDrive.share("batch", shareOpts);
    } else {
      generateDirectHashShareLink(shareOpts);
    }
  }

  // 僅在分享上傳或壓縮成功後，才回寫派工批號（避免使用者取消 OAuth 或失敗時提前標記）
  window.__markBatchDispatchedByUids = function(uids, batchName = "") {
    if (!Array.isArray(uids) || !uids.length) return "";
    const uidSet = new Set(uids.map(String));
    const recs = (state.records || []).filter(r => uidSet.has(String(r.uid)));
    if (!recs.length) return "";
    return assignDispatchBatchToRecords(recs, batchName);
  };

  // Google Drive 上傳成功後調用此展示分享彈窗
  window.__showBatchShareModal = async function(targetUrl, count, fileName, shareTitle = "") {
    showToast("正在產生專屬短網址…");
    const shortUrl = await createShortUrl(targetUrl);
    const isShort = Boolean(shortUrl && shortUrl !== targetUrl);

    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(shortUrl);
        copied = true;
      }
    } catch (clipErr) {
      console.warn("自動寫入剪貼簿失敗：", clipErr);
    }

    showShareModal(shortUrl, targetUrl, count, copied, isShort, fileName, shareTitle);
  };

  // 離線/未登入時的備用純前端壓縮分享
  async function generateDirectHashShareLink(options = {}) {
    try {
      showToast("正在產生專屬短網址…");
      const resetInspected = options?.resetInspected !== false;
      const shareTitle = String(options?.shareTitle || "").trim();
      const targetRecords = (Array.isArray(options?.records) && options.records.length > 0)
        ? options.records
        : state.records;
      const compact = targetRecords.map(r => [
        r.seqNo,
        Number(Number(r.lat).toFixed(5)),
        Number(Number(r.lng).toFixed(5)),
        r.custNo || "",
        r.addr || "",
        r.pole || "",
        r.code || "",
        r.meterNo || "",
        r.inspectTerm || "",
        r.locType === "doorplate" ? 1 : 0,
        resetInspected ? 0 : (r.inspected ? 1 : 0),
        cleanExtraForShare(r.extra, r)
      ]);

      const pf = (options?.presetFilter && typeof options.presetFilter === "object" && options.presetFilter.filters)
        ? options.presetFilter
        : null;
      const payloadToCompress = pf
        ? { v: 2, r: compact, pf: { m: pf.mode === "highlight" ? "h" : "f", f: pf.filters } }
        : compact;
      const b64 = await compressShareData(payloadToCompress);
      const longUrl = `${location.origin}${location.pathname}#share=${b64}`;
      if (options?.markDispatched && Array.isArray(options?.recordUids) && options.recordUids.length && typeof window.__markBatchDispatchedByUids === "function") {
        window.__markBatchDispatchedByUids(options.recordUids, options.dispatchBatchName || "");
      }
      const shortUrl = await createShortUrl(longUrl);
      const isShort = Boolean(shortUrl && shortUrl !== longUrl);

      let copied = false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(shortUrl);
          copied = true;
        }
      } catch (clipErr) {}

      showShareModal(shortUrl, longUrl, targetRecords.length, copied, isShort, "", shareTitle);
    } catch (err) {
      console.error("產生分享連結失敗：", err);
      showToast("產生分享連結失敗：" + err.message, "error");
    }
  }

  function showShareModal(shortUrl, longUrl, count, autoCopied, isShort, fileName, shareTitle = "") {
    const displayUrl = shortUrl || longUrl;
    const isCloudShare = Boolean(longUrl.includes("#drive="));
    const titleBannerHtml = shareTitle
      ? `<div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:6px;padding:6px 10px;color:#0369a1;font-weight:700;margin-bottom:8px;">🏷️ 派工名稱：${escapeHtml(shareTitle)}</div>`
      : "";

    const content = `
      <div style="font-size:13px;line-height:1.5;color:#334155;">
        ${titleBannerHtml}
        <div style="margin-bottom:10px;">
          ${autoCopied 
            ? `<div style="background:#ecfdf5;border:1px solid #10b981;border-radius:6px;padding:6px 10px;color:#065f46;font-weight:700;display:flex;align-items:center;gap:6px;margin-bottom:8px;">
                 <span>✅</span><span>專屬短網址已自動複製到剪貼簿！可直接貼至 LINE 或 Teams。</span>
               </div>`
            : ''}
          已將 <strong>${count}</strong> 只電表打包發布為現場派工分享連結：
        </div>

        <div style="display:flex;gap:6px;align-items:center;margin-bottom:8px;">
          <input type="text" id="bmShareUrlInput" readonly value="${escapeHtml(displayUrl)}" 
            style="flex:1;padding:7px 10px;font-size:12px;border:1px solid #cbd5e1;border-radius:6px;background:#f8fafc;color:#0f172a;min-width:0;font-family:monospace;" 
            onclick="this.select();" />
          <button type="button" id="bmShareCopyBtn" 
            style="background:#0f766e;color:#fff;border:none;border-radius:6px;padding:7px 14px;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap;">
            複製短網址
          </button>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;font-size:11px;color:#64748b;">
          <span>${isShort ? '⚡ 已啟用防 LINE 斷字短網址 (推薦)' : '⚠️ 完整網址'}</span>
          <button type="button" id="bmToggleUrlModeBtn" style="background:none;border:none;color:#0f766e;cursor:pointer;font-size:11px;text-decoration:underline;">
            ${isShort ? '切換為完整備用網址' : '切換為短網址'}
          </button>
        </div>

        <div style="text-align:center;margin:10px 0;padding:10px;background:#f8fafc;border:1px dashed #cbd5e1;border-radius:8px;">
          <div style="font-size:11px;font-weight:700;color:#64748b;margin-bottom:6px;">📱 或現場直接掃描 QR Code 開啟：</div>
          <div id="bmShareQrContainer" style="display:inline-block;padding:6px;background:#fff;border-radius:6px;box-shadow:0 1px 3px rgba(0,0,0,0.1);min-height:140px;min-width:140px;"></div>
        </div>

        <div style="font-size:11px;color:#0f766e;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;padding:8px 10px;line-height:1.4;">
          🛡️ <strong>Google 雲端作廢控制與安全保證：</strong><br>
          ${isCloudShare ? `
            • 🗑️ <strong>隨時作廢</strong>：若欲收回此連結，請直接點擊下方「<strong>🗑️ 刪除雲端</strong>」，勾選此筆 <code>${escapeHtml(fileName || '[分享] 檔案')}</code> 刪除，對方短網址將<strong>立刻失效並自動清除本機暫存照片</strong>！<br>
          ` : ''}
          • 📸 <strong>派工實作與回傳</strong>：同仁可現場拍照並一鍵上傳「已拍成果 ZIP」至自己 Google 雲端回電腦列印；但<strong>嚴禁匯出 Excel、整批備份或再轉分享</strong>。<br>
          • 💬 <strong>極簡短網址防斷字</strong>：推薦直接傳送短網址至 LINE（提醒同仁改以 Safari / Chrome 開啟最佳）。
        </div>
      </div>
    `;

    if (window.GlobalModal && window.GlobalModal.show) {
      window.GlobalModal.show({
        title: "🔗 批次電表現場巡查分享 (雲端可作廢)",
        content,
        type: "alert",
        confirmText: "關閉",
        onConfirm: () => {}
      });

      setTimeout(() => {
        const copyBtn = document.getElementById("bmShareCopyBtn");
        const urlInput = document.getElementById("bmShareUrlInput");
        const toggleBtn = document.getElementById("bmToggleUrlModeBtn");
        let showingShort = isShort;

        if (copyBtn && urlInput) {
          copyBtn.onclick = async () => {
            try {
              urlInput.select();
              await navigator.clipboard.writeText(urlInput.value);
              copyBtn.textContent = "✓ 已複製！";
              copyBtn.style.background = "#10b981";
              setTimeout(() => {
                copyBtn.textContent = showingShort ? "複製短網址" : "複製連結";
                copyBtn.style.background = "#0f766e";
              }, 2000);
            } catch (e) {
              urlInput.select();
              document.execCommand("copy");
              copyBtn.textContent = "✓ 已複製！";
            }
          };
        }

        if (toggleBtn && urlInput && copyBtn) {
          toggleBtn.onclick = () => {
            showingShort = !showingShort;
            urlInput.value = showingShort ? shortUrl : longUrl;
            toggleBtn.textContent = showingShort ? "切換為完整備用網址" : "切換為短網址";
            copyBtn.textContent = showingShort ? "複製短網址" : "複製連結";
            urlInput.select();
          };
        }

        const qrContainer = document.getElementById("bmShareQrContainer");
        if (qrContainer) {
          ensureQRCode().then(() => {
            if (window.QRCode) {
              try {
                new window.QRCode(qrContainer, {
                  text: displayUrl,
                  width: 140,
                  height: 140,
                  correctLevel: window.QRCode.CorrectLevel.M
                });
              } catch (qrErr) {
                console.warn("QR Code 渲染跳過：", qrErr);
              }
            }
          });
        }
      }, 50);
    } else {
      window.prompt("已產生專屬短網址，請複製：", displayUrl);
    }
  }

  function applyReadOnlyShareUI(totalCount) {
    if (!state.isReadOnlyShare) return;

    // 1. 隱藏巡查排程列上的清除全部按鈕與嚴禁外洩的母檔匯出／備份按鈕
    document.getElementById("batchExportGrid")?.classList.add("is-share-mode");
    const clearAllSection = document.getElementById("batchClearAllSection");
    if (clearAllSection) clearAllSection.style.display = "none";
    if (controls.clearAllBtn) controls.clearAllBtn.style.display = "none";
    if (controls.exportBtn) controls.exportBtn.style.display = "none";
    const backupAccordion = document.getElementById("batchBackupAccordion");
    if (backupAccordion) backupAccordion.style.display = "none";
    const downloadJsonBtn = document.getElementById("batchDownloadJsonBtn");
    const shareBtn = document.getElementById("batchShareBtn");
    const driveUploadBtn = document.getElementById("batchDriveUploadBtn");
    const driveRestoreBtn = document.getElementById("batchDriveRestoreBtn");
    const driveDeleteBtn = document.getElementById("batchDriveDeleteBtn");
    const restoreJsonBtn = document.getElementById("batchRestoreJsonBtn");
    if (downloadJsonBtn) downloadJsonBtn.style.display = "none";
    if (shareBtn) shareBtn.style.display = "none";
    if (controls.mapSelectBtn) controls.mapSelectBtn.style.display = "none";
    if (driveUploadBtn) driveUploadBtn.style.display = "none";
    if (driveRestoreBtn) driveRestoreBtn.style.display = "none";
    if (driveDeleteBtn) driveDeleteBtn.style.display = "none";
    if (restoreJsonBtn) restoreJsonBtn.style.display = "none";

    // 2. 開放現場拍照、報告排版與「☁️ 上傳成果 ZIP 至 Google 雲端」（將安全退出按鈕收納進工具總抽屜底部防誤觸）
    if (controls.a4ReportBtn) controls.a4ReportBtn.style.display = "";
    if (controls.exportZipBtn) controls.exportZipBtn.style.display = "";
    if (controls.a4AutoRotateWrap) controls.a4AutoRotateWrap.style.display = "";
    if (controls.watermarkModeWrap) controls.watermarkModeWrap.style.display = "";
    if (controls.shareUploadResultBtn) controls.shareUploadResultBtn.style.display = "";
    if (controls.shareExitSection) controls.shareExitSection.style.display = "";

    const anchorNode = document.getElementById("batchPatrolBar") || document.querySelector(".v2-batch-trio-row");

    let inAppWarn = document.getElementById("batchInAppBrowserWarn");
    if (isInAppSocialBrowser()) {
      if (!inAppWarn) {
        inAppWarn = document.createElement("div");
        inAppWarn.id = "batchInAppBrowserWarn";
        inAppWarn.className = "batch-inapp-warn";
        inAppWarn.innerHTML = `
          <strong>⚠️ 目前位於 LINE／社群內建瀏覽器</strong><br>
          若直接在此拍照，照片可能無法跨分頁留存，且 Google 雲端登入會遭阻擋。<br>
          請點擊角落選單改用 <strong>Safari（iPhone）或 Chrome（Android）</strong>開啟此連結！
        `;
        if (anchorNode && anchorNode.parentNode) {
          anchorNode.parentNode.insertBefore(inAppWarn, anchorNode);
        } else if (controls.panel) {
          controls.panel.querySelector(".v2-cadastre-body")?.prepend(inAppWarn);
        }
      }
    } else if (inAppWarn) {
      inAppWarn.remove();
    }

    const titleText = state.shareTitle ? `📋 ${escapeHtml(state.shareTitle)}` : "📋 現場派工巡查模式";
    const metaParts = [`共 <strong id="batchShareBannerCount">${totalCount}</strong> 只電表`, "可拍照・出報告・上傳雲端"];
    if (state.shareCreatedAt) metaParts.push(`派工於 ${escapeHtml(state.shareCreatedAt)}`);
    let banner = document.getElementById("batchShareBanner");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "batchShareBanner";
      banner.style.cssText = "background:#ecfdf5;border:1px solid #10b981;border-radius:6px;padding:7px 10px;margin:2px 0 8px;font-size:12px;color:#065f46;";
      if (anchorNode && anchorNode.parentNode) {
        anchorNode.parentNode.insertBefore(banner, anchorNode);
      } else if (controls.panel) {
        controls.panel.querySelector(".v2-cadastre-body")?.prepend(banner);
      }
    }
    banner.innerHTML = `
      <div style="min-width:0;">
        <strong style="display:flex;align-items:center;gap:4px;font-size:13px;color:#065f46;">
          <span>${titleText}</span>
        </strong>
        <div style="font-size:11px;color:#047857;margin-top:2px;">
          ${metaParts.join(" · ")}
        </div>
      </div>
    `;
  }

  async function exitReadOnlyShareMode() {
    const shareHash = state.shareHash;
    const prefix = shareHash ? getShareUidPrefix(shareHash) : "";
    let sharePhotoCount = 0;
    if (prefix && window.BatchPhotoDB) {
      try {
        if (typeof window.BatchPhotoDB.countPhotosByPrefix === "function") {
          sharePhotoCount = await window.BatchPhotoDB.countPhotosByPrefix(prefix);
        } else {
          const allPhotos = await window.BatchPhotoDB.getAllPhotos();
          sharePhotoCount = (allPhotos || []).filter(p => window.BatchPhotoDB.resolveUid(p).startsWith(prefix)).length;
        }
      } catch (e) {
        console.warn("統計派工分享相片數失敗：", e);
      }
    }

    const doExit = async (clearSharePhotos, { hadPhotos = sharePhotoCount > 0 } = {}) => {
      if (clearSharePhotos && shareHash) {
        try {
          await purgeShareLocalData(shareHash);
          if (prefix && window.BatchPhotoDB?.countPhotosByPrefix) {
            let remaining = await window.BatchPhotoDB.countPhotosByPrefix(prefix);
            if (remaining > 0) {
              await purgeShareLocalData(shareHash);
              remaining = await window.BatchPhotoDB.countPhotosByPrefix(prefix);
            }
            if (remaining > 0) {
              showToast(`⚠️ 尚有 ${remaining} 張派工相片未能清除，請重新嘗試或重新整理後再清除！`, "error");
              return;
            }
          }
        } catch (err) {
          showToast("⚠️ 清除派工暫存相片失敗，為避免殘留請再試一次！", "error");
          return;
        }
      }

      stripShareParamsFromUrl();

      state.isReadOnlyShare = false;
      state.shareHash = "";
      state.shareTitle = "";
      state.shareCreatedAt = "";
      state.patrolStatusFilter = "all";
      state.photoStatusFilter = "all";
      state.activeFilters = {};
      state.filterDisplayMode = "hide";
      updatePatrolFilterUI();
      clearQuickSearchInput(false);

      document.getElementById("batchShareBanner")?.remove();
      document.getElementById("batchInAppBrowserWarn")?.remove();
      document.getElementById("batchExportGrid")?.classList.remove("is-share-mode");
      if (controls.shareUploadResultBtn) controls.shareUploadResultBtn.style.display = "none";
      if (controls.shareExitSection) controls.shareExitSection.style.display = "none";

      const clearAllSection = document.getElementById("batchClearAllSection");
      if (clearAllSection) clearAllSection.style.display = "";
      if (controls.clearAllBtn) controls.clearAllBtn.style.display = "";
      if (controls.exportBtn) controls.exportBtn.style.display = "";

      const backupAccordion = document.getElementById("batchBackupAccordion");
      if (backupAccordion) backupAccordion.style.display = "";

      const downloadJsonBtn = document.getElementById("batchDownloadJsonBtn");
      const shareBtn = document.getElementById("batchShareBtn");
      const driveUploadBtn = document.getElementById("batchDriveUploadBtn");
      const driveRestoreBtn = document.getElementById("batchDriveRestoreBtn");
      const driveDeleteBtn = document.getElementById("batchDriveDeleteBtn");
      const restoreJsonBtn = document.getElementById("batchRestoreJsonBtn");
      if (downloadJsonBtn) downloadJsonBtn.style.display = "";
      if (shareBtn) shareBtn.style.display = "";
      if (controls.mapSelectBtn) controls.mapSelectBtn.style.display = "";
      if (driveUploadBtn) driveUploadBtn.style.display = "";
      if (driveRestoreBtn) driveRestoreBtn.style.display = "";
      if (driveDeleteBtn) driveDeleteBtn.style.display = "";
      if (restoreJsonBtn) restoreJsonBtn.style.display = "";

      restoreLocalCachedBatch();
      updatePatrolToggleUI();
      if (typeof refreshAllBatchPhotoSlots === "function") {
        await refreshAllBatchPhotoSlots();
      }
      if (!clearSharePhotos) {
        showToast("已退出現場巡查模式，本批相片暫存仍為您保留（30 天內點原連結可續拍）！");
      } else if (hadPhotos) {
        showToast(`已清空本次 ${sharePhotoCount} 張派工相片並退出，恢復本機電表清單！`);
      } else {
        showToast("已退出派工巡查模式並恢復本機電表清單！");
      }
    };

    if (sharePhotoCount > 0 && window.GlobalModal && window.GlobalModal.show) {
      const choice = await new Promise((resolve) => {
        window.GlobalModal.show({
          title: "🚪 確認退出本次派工巡查？",
          content: `目前本任務尚有 <strong>${sharePhotoCount}</strong> 張現場照片暫存於此裝置：<br><br>
            • 若還沒上傳至 Google 雲端或印出報表，請選「<strong>保留相片退出（稍後續拍）</strong>」。<br>
            • 若已完成交件不再需要，請點下方「<strong>🗑️ 清空相片並退出</strong>」釋放空間。`,
          type: "confirm",
          confirmText: "保留相片退出",
          discardText: "🗑️ 清空相片並退出",
          cancelText: "取消",
          onConfirm: () => resolve("keep"),
          onDiscard: () => resolve("purge"),
          onCancel: () => resolve("cancel")
        });
      });
      if (choice === "purge") await doExit(true, { hadPhotos: true });
      else if (choice === "keep") await doExit(false, { hadPhotos: true });
    } else if (window.GlobalModal && window.GlobalModal.confirm) {
      window.GlobalModal.confirm("確定退出本次派工巡查？將關閉分享畫面並恢復您本機的電表清單。", () => doExit(true, { hadPhotos: false }));
    } else {
      if (window.confirm("確定退出本次派工巡查？將恢復您本機的電表清單。")) await doExit(true, { hadPhotos: false });
    }
  }

  async function checkAndLoadSharedBatch() {
    const hash = window.location.hash || "";
    const search = window.location.search || "";

    // 1. 優先檢查是否為 Google Drive 雲端分享 (#drive=FILE_ID)
    let driveFileId = "";
    const driveHashMatch = hash.match(/[#&]drive=([A-Za-z0-9_-]+)/);
    if (driveHashMatch && driveHashMatch[1]) {
      driveFileId = driveHashMatch[1];
    }
    if (!driveFileId) {
      const searchDriveMatch = search.match(/[?&]drive=([A-Za-z0-9_-]+)/);
      if (searchDriveMatch && searchDriveMatch[1]) {
        driveFileId = searchDriveMatch[1];
      }
    }

    if (driveFileId) {
      const targetShareHash = hashString(driveFileId);
      try {
        showToast("正在載入雲端派工分享資料…");
        const proxyUrl = getDriveShareProxyUrl(driveFileId);
        const res = await fetch(proxyUrl);

        if (res.status === 404) {
          if (window.__skipRevoked404PromptOnce) {
            window.__skipRevoked404PromptOnce = false;
            return false;
          }
          const sharePhotos = await getShareLocalPhotos(targetShareHash);
          if (!sharePhotos.length) {
            await purgeShareLocalData(targetShareHash);
            if (window.GlobalModal && window.GlobalModal.alert) {
              window.GlobalModal.alert("❌ <strong>此現場巡查分享已被發布者刪除作廢！</strong><br><br>發布同仁已從 Google 雲端刪除此批次分享檔，該網址已永久失效。");
            } else {
              alert("❌ 此現場巡查分享已被發布者刪除作廢！");
            }
            return false;
          }

          const reg = readShareRegistry();
          const rawSavedTitle = reg[targetShareHash]?.title || "";
          const savedTitleHint = rawSavedTitle ? `（${escapeHtml(rawSavedTitle)}）` : "";
          if (window.GlobalModal && window.GlobalModal.show) {
            const choice = await new Promise((resolve) => {
              window.GlobalModal.show({
                title: "⚠️ 此分享連結已遭發布者刪除作廢",
                content: `<div style="font-size:13px;line-height:1.6;color:#1e293b;">
                  發布同仁已從 Google 雲端刪除此派工分享檔${savedTitleHint}，<strong>未拍照的派工名單已無法開啟</strong>。<br><br>
                  <div style="background:#fffbeb;border:1px solid #f59e0b;border-radius:6px;padding:8px 10px;color:#92400e;">
                    📸 偵測到此裝置尚有您已拍攝的 <strong>${sharePhotos.length} 張現場照片</strong>！<br>
                    為避免心血遺失，可先上傳備份至您的<strong>個人 Google 雲端硬碟</strong>，上傳完成後系統將自動清除本機暫存相片。
                  </div>
                </div>`,
                type: "confirm",
                confirmText: "☁️ 先上傳至雲端並清除",
                discardText: "🗑️ 直接清除暫存相片",
                cancelText: "稍後處理",
                onConfirm: () => resolve("upload"),
                onDiscard: () => resolve("purge"),
                onCancel: () => resolve("later")
              });
            });
            if (choice === "upload") {
              await rescueUploadRevokedSharePhotos(targetShareHash, rawSavedTitle);
            } else if (choice === "purge") {
              const clearedCount = await purgeShareLocalData(targetShareHash);
              stripShareParamsFromUrl();
              showToast(`已清除本機 ${clearedCount} 張作廢分享暫存相片`);
            } else {
              showToast(`已暫時保留本機 ${sharePhotos.length} 張現場照片`, "dup");
            }
          } else {
            const wantPurge = window.confirm(`❌ 此現場巡查分享已被發布者刪除作廢！\n\n本機尚有 ${sharePhotos.length} 張已拍攝的現場照片。\n按「確定」立即清除本機暫存相片；按「取消」暫時保留照片。`);
            if (wantPurge) {
              await purgeShareLocalData(targetShareHash);
              stripShareParamsFromUrl();
            }
          }
          return false;
        }

        if (!res.ok) {
          showToast("載入雲端分享失敗，請確認網路連線", "error");
          return false;
        }

        const rawPayload = await res.json();
        const isV2Obj = Boolean(rawPayload && !Array.isArray(rawPayload) && typeof rawPayload === "object" && Array.isArray(rawPayload.records));
        const rawRecords = isV2Obj ? rawPayload.records : rawPayload;
        if (!Array.isArray(rawRecords) || !rawRecords.length) {
          showToast("雲端資料格式錯誤或為空", "error");
          return false;
        }

        exitBatchDispatchSelectMode({ clearSelection: true });
        state.isReadOnlyShare = true;
        state.shareHash = targetShareHash;
        state.shareTitle = isV2Obj ? String(rawPayload.shareTitle || "").trim() : "";
        state.shareCreatedAt = isV2Obj ? String(rawPayload.createdAt || "").trim() : "";
        state.patrolStatusFilter = "all";
        state.photoStatusFilter = "all";
        state.activeFilters = {};
        state.filterDisplayMode = "hide";
        updatePatrolFilterUI();
        clearQuickSearchInput(false);
        state.records = applyDeterministicShareUids(normalizeImportedRecords(rawRecords), state.shareHash);
        const loadedPresetFilter = isV2Obj ? (rawPayload.presetFilter || null) : null;
        const appliedPreset = applySharePresetFilter(loadedPresetFilter);

        const guestSet = loadGuestInspectedSeqSet(state.shareHash);
        if (guestSet) {
          state.records.forEach(r => {
            if (guestSet.has(r.seqNo)) r.inspected = true;
          });
        }
        const guestNfMap = loadGuestNotFoundMap(state.shareHash);
        if (guestNfMap) {
          state.records.forEach(r => {
            const k = String(r.seqNo);
            if (!r.inspected && Object.prototype.hasOwnProperty.call(guestNfMap, k)) {
              r.notFound = true;
              r.notFoundNote = String(guestNfMap[k] || "").trim().slice(0, 60);
            }
          });
        }
        touchShareRegistry(state.shareHash, state.shareTitle);

        hideBackgroundPoleLabels();
        renderBatchMarkers();
        renderBatchList();
        await refreshAllBatchPhotoSlots();
        updatePatrolToggleUI();
        updateSummaryBadges();
        updateFilterStatusUI();
        applyReadOnlyShareUI(state.records.length);

        const map = getMap();
        if (map && state.records.length > 0) {
          const bounds = getBatchRecordsBounds();
          if (bounds && bounds.isValid()) {
            map.fitBounds(bounds, { padding: [50, 50], maxZoom: 18, animate: false });
          }
        }

        switchTab("list");
        setPanelOpen(true);
        setTimeout(() => { switchTab("list"); setPanelOpen(true); }, 350);

        const labelPrefix = state.shareTitle ? `「${state.shareTitle}」` : "";
        if (appliedPreset) {
          const modeLabel = appliedPreset.mode === "highlight" ? "高亮篩選" : "預設篩選";
          showToast(`📋 已載入派工分享${labelPrefix}（共 ${state.records.length} 只 · 已套用${modeLabel}，符合 ${appliedPreset.matchedCount} 筆）`);
        } else {
          showToast(`📋 已載入派工分享${labelPrefix}（共 ${state.records.length} 只電表）`);
        }
        return true;
      } catch (err) {
        console.error("載入雲端分享失敗：", err);
        showToast("載入雲端分享失敗：" + err.message, "error");
        return false;
      }
    }

    // 2. 備用：檢查是否為純前端壓縮分享 (#share=COMPACT_BASE64)
    let raw = "";
    const hashMatch = hash.match(/[#&]share=([^&]+)/);
    if (hashMatch && hashMatch[1]) {
      raw = decodeURIComponent(hashMatch[1]);
    }
    if (!raw) {
      const searchMatch = search.match(/[?&]share=([^&]+)/);
      if (searchMatch && searchMatch[1]) {
        raw = decodeURIComponent(searchMatch[1]);
      }
    }

    if (!raw) return false;

    try {
      const decoded = await decompressShareData(raw);
      const isCompactV2Obj = Boolean(decoded && !Array.isArray(decoded) && typeof decoded === "object" && Array.isArray(decoded.r));
      const tuples = isCompactV2Obj ? decoded.r : decoded;
      if (!Array.isArray(tuples) || !tuples.length) return false;

      const records = tuples.map((t, idx) => tupleToRecord(t, idx));
      if (!records.length) return false;

      exitBatchDispatchSelectMode({ clearSelection: true });
      state.isReadOnlyShare = true;
      state.shareHash = hashString(raw);
      state.shareTitle = "";
      state.shareCreatedAt = "";
      state.patrolStatusFilter = "all";
      state.photoStatusFilter = "all";
      state.activeFilters = {};
      state.filterDisplayMode = "hide";
      updatePatrolFilterUI();
      clearQuickSearchInput(false);
      state.records = applyDeterministicShareUids(records, state.shareHash);
      const loadedPresetFilter = isCompactV2Obj ? (decoded.pf || null) : null;
      const appliedPreset = applySharePresetFilter(loadedPresetFilter);

      const guestSet = loadGuestInspectedSeqSet(state.shareHash);
      if (guestSet) {
        state.records.forEach(r => {
          if (guestSet.has(r.seqNo)) r.inspected = true;
        });
      }
      const guestNfMap = loadGuestNotFoundMap(state.shareHash);
      if (guestNfMap) {
        state.records.forEach(r => {
          const k = String(r.seqNo);
          if (!r.inspected && Object.prototype.hasOwnProperty.call(guestNfMap, k)) {
            r.notFound = true;
            r.notFoundNote = String(guestNfMap[k] || "").trim().slice(0, 60);
          }
        });
      }
      touchShareRegistry(state.shareHash, "");

      hideBackgroundPoleLabels();
      renderBatchMarkers();
      renderBatchList();
      await refreshAllBatchPhotoSlots();
      updatePatrolToggleUI();
      updateSummaryBadges();
      updateFilterStatusUI();
      applyReadOnlyShareUI(state.records.length);

      const map = getMap();
      if (map && state.records.length > 0) {
        const bounds = getBatchRecordsBounds();
        if (bounds && bounds.isValid()) {
          map.fitBounds(bounds, { padding: [50, 50], maxZoom: 18, animate: false });
        }
      }

      switchTab("list");
      setPanelOpen(true);
      setTimeout(() => { switchTab("list"); setPanelOpen(true); }, 350);

      if (appliedPreset) {
        const modeLabel = appliedPreset.mode === "highlight" ? "高亮篩選" : "預設篩選";
        showToast(`📋 已載入現場巡查分享（共 ${records.length} 只 · 已套用${modeLabel}，符合 ${appliedPreset.matchedCount} 筆）`);
      } else {
        showToast(`📋 已載入現場巡查分享（共 ${records.length} 只電表，唯讀保護）`);
      }
      return true;
    } catch (err) {
      console.error("解析分享資料失敗：", err);
      showToast("載入分享資料失敗，可能連結不完整或損毀", "error");
      return false;
    }
  }

  let _bootStarted = false;
  async function boot(attempt = 0) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => boot(0), { once: true });
      return;
    }
    const map = getMap();
    if (!map && attempt < 40) {
      setTimeout(() => boot(attempt + 1), 100);
      return;
    }
    if (_bootStarted) return;
    _bootStarted = true;

    initControls();
    bindEvents();
    if (map) {
      setupMapViewportEvents(map);
    }

    _sharedBatchReadyPromise = checkAndLoadSharedBatch();
    const loadedShare = await _sharedBatchReadyPromise;
    if (!loadedShare) {
      restoreLocalCachedBatch();
    }
    cleanupExpiredShareData(30, state.shareHash);
  }

  boot();
})();
