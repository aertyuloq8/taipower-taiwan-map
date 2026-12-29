/**
 * 臺南市地政 ArcGIS 空間框選（BBox）查詢 API（方案 A 驗證／正式端點）
 *
 * 在單次 Vercel Serverless 請求內依序取得 session cookie、短效 Token 並查詢
 * TN_Measure/MapServer/17/query（確保同一出口 IP），轉為標準 GeoJSON 回傳。
 * 絕不將任何上游 Token 回傳給瀏覽器；嚴格限制查詢範圍在臺南市且單次跨距 <= 0.012 度。
 */

const LANDMAP_PAGE_URL = "https://landmap.tainan.gov.tw/gis/";
const TOKEN_URL = "https://landmap.tainan.gov.tw/gis/assist/ARGISHandler.ashx";
const PARCEL_QUERY_URL = "https://ldmap.tainan.gov.tw/arcgis/rest/services/MapData/TN_Measure/MapServer/17/query";

const TAINAN_BOUNDS = { minLng: 119.95, maxLng: 120.75, minLat: 22.8, maxLat: 23.5 };
const MAX_SPAN_DEG = 0.012;
const SESSION_TTL_MS = 180_000;
const BBOX_CACHE_TTL_MS = 180_000;
const BBOX_CACHE_MAX = 40;
const MAX_ATTEMPTS = 3;

let cachedSession = null; // { token, cookie, expiresAt }
const bboxCache = new Map(); // key -> { value, expiresAt }

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function friendlyUpstreamError(err) {
  const msg = String(err?.message || "");
  if (err?.name === "TimeoutError" || err?.name === "AbortError" || /timeout|aborted/i.test(msg)) {
    return "臺南地政圖台連線逾時（目前可能正在維護中），單筆查詢將自動備援改用全臺地籍。";
  }
  if (err?.name === "TypeError" || /fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET|ETIMEDOUT|socket/i.test(msg)) {
    return "臺南地政圖台暫時無法連線（目前可能正在維護中）。";
  }
  if (/[\u4e00-\u9fff]/.test(msg)) return msg;
  return "臺南地政圖台暫時無法回應，請稍後再試。";
}

function getBboxCacheKey(xmin, ymin, xmax, ymax) {
  return [xmin, ymin, xmax, ymax].map((n) => n.toFixed(4)).join(",");
}

function readBboxCache(key) {
  const hit = bboxCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    bboxCache.delete(key);
    return null;
  }
  return hit.value;
}

function writeBboxCache(key, value) {
  if (bboxCache.size >= BBOX_CACHE_MAX) {
    const oldestKey = bboxCache.keys().next().value;
    if (oldestKey !== undefined) bboxCache.delete(oldestKey);
  }
  bboxCache.set(key, { value, expiresAt: Date.now() + BBOX_CACHE_TTL_MS });
}

async function fetchFreshSession() {
  const landingRes = await fetch(LANDMAP_PAGE_URL, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      "Accept": "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(5000),
  });
  if (!landingRes.ok) {
    const err = new Error("臺南圖台首頁無法連線");
    err.stage = "landing";
    err.upstreamStatus = landingRes.status;
    throw err;
  }
  const cookie = extractCookies(landingRes);

  const tokenHeaders = {
    "User-Agent": "Mozilla/5.0",
    "Accept": "application/json, text/plain, */*",
    "Referer": LANDMAP_PAGE_URL,
  };
  if (cookie) tokenHeaders.Cookie = cookie;
  const tokenRes = await fetch(`${TOKEN_URL}?t=${Date.now()}`, {
    headers: tokenHeaders,
    signal: AbortSignal.timeout(5000),
  });
  if (!tokenRes.ok) {
    const err = new Error("臺南圖台 Token 端點無法連線");
    err.stage = "token";
    err.upstreamStatus = tokenRes.status;
    throw err;
  }
  const tokenJson = await tokenRes.json();
  const token = String(tokenJson?.token || "").trim();
  if (token.length < 16) {
    const err = new Error("臺南圖台未提供可用 Token");
    err.stage = "token";
    err.upstreamStatus = tokenRes.status;
    throw err;
  }
  const session = { token, cookie, expiresAt: Date.now() + SESSION_TTL_MS };
  cachedSession = session;
  return session;
}

async function getSession(forceFresh = false) {
  if (!forceFresh && cachedSession && Date.now() < cachedSession.expiresAt) {
    return cachedSession;
  }
  return fetchFreshSession();
}

const FIELD_ALIASES = {
  OBJECTID: "地籍編號",
  LANDCODE: "地所代碼",
  TNAME: "鄉鎮名",
  SECT: "地段號",
  SECNAME: "地段名",
  LANDNO8: "地號",
  LAND_NO: "地號(母子號)",
  AREA: "面積",
  AA05: "登記日期",
  AA06: "登記原因",
  AA08: "地目",
  AA11: "使用分區",
  AA12: "使用地類別",
  AA16: "公告現值",
  AA17: "公告地價",
  BB09: "所有權人",
  Mng: "管理者",
  BBType: "所有權類別",
  TEMP_: "分段分幅名",
};

function normalizeRing(ring) {
  if (!Array.isArray(ring)) return [];
  const pts = ring
    .map((p) => {
      const lng = Number(p?.[0]);
      const lat = Number(p?.[1]);
      return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
    })
    .filter(Boolean);
  if (pts.length < 3) return [];
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) pts.push([first[0], first[1]]);
  return pts;
}

function ringSignedArea(ring) {
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    total += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return total / 2;
}

function pointInRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersects = ((yi > point[1]) !== (yj > point[1])) &&
      (point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

function esriGeometryToGeoJson(geometry) {
  const rings = Array.isArray(geometry?.rings)
    ? geometry.rings.map(normalizeRing).filter((r) => r.length >= 4)
    : [];
  if (!rings.length) return null;

  const outerRings = rings.filter((r) => ringSignedArea(r) < 0);
  const holeRings = rings.filter((r) => ringSignedArea(r) >= 0);
  if (!outerRings.length) return { type: "Polygon", coordinates: rings };

  const polygons = outerRings.map((r) => [r]);
  holeRings.forEach((hole) => {
    let owner = -1;
    for (let i = 0; i < outerRings.length; i++) {
      if (pointInRing(hole[0], outerRings[i])) {
        owner = i;
        break;
      }
    }
    if (owner >= 0) polygons[owner].push(hole);
    else polygons.push([hole]);
  });

  return polygons.length === 1
    ? { type: "Polygon", coordinates: polygons[0] }
    : { type: "MultiPolygon", coordinates: polygons };
}

function formatParcelNumber(parcelNo8) {
  const value = String(parcelNo8 || "");
  if (!/^\d{8}$/.test(value)) return value;
  const parent = String(Number(value.slice(0, 4)));
  const child = Number(value.slice(4));
  return child ? `${parent}-${child}` : parent;
}

function publicProperties(attributes = {}) {
  const props = {};
  for (const key of Object.keys(FIELD_ALIASES)) {
    const val = attributes[key];
    props[key] = val !== undefined && val !== null && val !== "" ? String(val) : "";
  }
  if (!props.LAND_NO && props.LANDNO8) props.LAND_NO = formatParcelNumber(props.LANDNO8);
  props.town = props.TNAME;
  props.section = props.SECT;
  props.sectionName = props.SECNAME;
  props.parcelNo8 = props.LANDNO8;
  props.parcelNumber = props.LAND_NO;
  props.area = props.AREA;
  props.landUse = props.AA06;
  return props;
}

function extractCookies(response) {
  try {
    const list = typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : (response.headers.get("set-cookie") ? [response.headers.get("set-cookie")] : []);
    return list.map((c) => String(c).split(";")[0]).filter(Boolean).join("; ");
  } catch {
    return "";
  }
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Origin, Accept");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url, "http://localhost");
  const rawCallback = (parsedUrl.searchParams.get("callback") || "").trim();
  const callback = /^[A-Za-z_$][A-Za-z0-9_$]{0,80}$/.test(rawCallback) ? rawCallback : "";

  const sendResponse = (statusCode, data) => {
    res.statusCode = statusCode;
    res.setHeader("Cache-Control", "no-store");
    if (callback) {
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
      res.end(`${callback}(${JSON.stringify(data)});`);
    } else {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(data));
    }
  };

  const bboxRaw = (parsedUrl.searchParams.get("bbox") || "").trim();
  const parts = bboxRaw.split(",").map(Number);
  if (parts.length !== 4 || !parts.every(Number.isFinite)) {
    return sendResponse(400, { ok: false, stage: "validate", error: "缺少或無效的 bbox 參數（格式：xmin,ymin,xmax,ymax）" });
  }
  const [xmin, ymin, xmax, ymax] = parts;
  if (xmax <= xmin || ymax <= ymin) {
    return sendResponse(400, { ok: false, stage: "validate", error: "bbox 範圍無效（需 xmax > xmin 且 ymax > ymin）" });
  }
  if (
    xmin < TAINAN_BOUNDS.minLng || xmax > TAINAN_BOUNDS.maxLng ||
    ymin < TAINAN_BOUNDS.minLat || ymax > TAINAN_BOUNDS.maxLat
  ) {
    return sendResponse(400, { ok: false, stage: "validate", error: "bbox 超出臺南市支援範圍" });
  }
  if ((xmax - xmin) > MAX_SPAN_DEG || (ymax - ymin) > MAX_SPAN_DEG) {
    return sendResponse(400, { ok: false, stage: "validate", error: `單次框選範圍過大（經緯跨距上限 ${MAX_SPAN_DEG}°）` });
  }

  const cacheKey = getBboxCacheKey(xmin, ymin, xmax, ymax);
  const cachedResult = readBboxCache(cacheKey);
  if (cachedResult) {
    return sendResponse(200, {
      ...cachedResult,
      cached: true,
      attempts: 0,
      elapsedMs: 0,
    });
  }

  const t0 = Date.now();
  const envelope = JSON.stringify({
    xmin,
    ymin,
    xmax,
    ymax,
    spatialReference: { wkid: 4326 },
  });

  let lastErr = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (attempt > 1 && (Date.now() - t0) > 9000) break;
    attempts = attempt;
    let stage = "session";
    try {
      const session = await getSession(attempt > 1);
      stage = "query";
      const params = new URLSearchParams({
        f: "json",
        where: "1=1",
        geometry: envelope,
        geometryType: "esriGeometryEnvelope",
        inSR: "4326",
        spatialRel: "esriSpatialRelIntersects",
        outFields: "*",
        returnGeometry: "true",
        outSR: "4326",
        token: session.token,
      });
      const queryHeaders = {
        "User-Agent": "Mozilla/5.0",
        "Accept": "application/json",
        "Referer": LANDMAP_PAGE_URL,
      };
      if (session.cookie) queryHeaders.Cookie = session.cookie;

      const queryRes = await fetch(`${PARCEL_QUERY_URL}?${params.toString()}`, {
        headers: queryHeaders,
        signal: AbortSignal.timeout(8000),
      });
      if (!queryRes.ok) {
        const err = new Error("臺南地籍圖層 HTTP 失敗");
        err.stage = stage;
        err.upstreamStatus = queryRes.status;
        throw err;
      }
      const payload = await queryRes.json();
      if (payload?.error) {
        const err = new Error(String(payload.error.message || "MapServer 拒絕查詢"));
        err.stage = stage;
        err.upstreamStatus = Number(payload.error.code || 0);
        throw err;
      }

      const rawFeatures = Array.isArray(payload?.features) ? payload.features : [];
      const features = rawFeatures
        .map((f) => {
          const geometry = esriGeometryToGeoJson(f?.geometry);
          if (!geometry) return null;
          return {
            type: "Feature",
            geometry,
            properties: publicProperties(f?.attributes || {}),
          };
        })
        .filter(Boolean);

      const responseBody = {
        ok: true,
        count: features.length,
        exceededTransferLimit: Boolean(payload?.exceededTransferLimit),
        geojson: {
          type: "FeatureCollection",
          meta: { fieldAliases: FIELD_ALIASES },
          features,
        },
      };
      // 僅快取合理大小結果，避免 warm instance 記憶體過高
      if (features.length > 0 && features.length <= 1200) {
        writeBboxCache(cacheKey, responseBody);
      }

      return sendResponse(200, {
        ...responseBody,
        cached: false,
        attempts,
        elapsedMs: Date.now() - t0,
      });
    } catch (err) {
      cachedSession = null;
      lastErr = {
        stage: err?.stage || stage,
        upstreamStatus: err?.upstreamStatus || 0,
        error: friendlyUpstreamError(err),
      };
      if (attempt < MAX_ATTEMPTS && (Date.now() - t0) <= 9000) {
        await sleep(250 * attempt);
      } else {
        break;
      }
    }
  }

  return sendResponse(502, {
    ok: false,
    stage: lastErr?.stage || "query",
    upstreamStatus: lastErr?.upstreamStatus || 0,
    attempts,
    elapsedMs: Date.now() - t0,
    error: lastErr?.error || "連線逾時或失敗",
  });
}
