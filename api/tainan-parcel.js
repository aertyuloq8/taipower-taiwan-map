/**
 * 臺南市地政 ArcGIS 單筆地籍查詢 API（Vercel 端點，取代 GAS 中繼以降低延遲）
 *
 * 在單次 Vercel Serverless 請求內取得 session cookie、短效 Token 並查詢
 * TN_Measure/MapServer/17/query（支援重測 RVANO／合併 RUADI 對照），
 * 轉為標準 GeoJSON 回傳。絕不回傳任何上游 Token，並設 8.5 秒總期限以利快速備援。
 */

const LANDMAP_PAGE_URL = "https://landmap.tainan.gov.tw/gis/";
const TOKEN_URL = "https://landmap.tainan.gov.tw/gis/assist/ARGISHandler.ashx";
const PARCEL_QUERY_URL = "https://ldmap.tainan.gov.tw/arcgis/rest/services/MapData/TN_Measure/MapServer/17/query";
const RESURVEY_MAP_URL = "https://landmap.tainan.gov.tw/landwa/api/RVANO";
const MERGE_MAP_URL = "https://landmap.tainan.gov.tw/landwa/api/RUADI";
const RESURVEY_TOKEN_URL = "https://landmap.tainan.gov.tw/landwa/api/Token";

const SESSION_TTL_MS = 180_000;
const RESURVEY_TOKEN_TTL_MS = 300_000;
const PARCEL_CACHE_TTL_MS = 180_000;
const PARCEL_CACHE_MAX = 200;
const OVERALL_DEADLINE_MS = 8_500;
const MAX_ATTEMPTS = 2;

const TAINAN_TOWNS = new Set([
  "北區", "安平區", "中西區", "安南區", "東區", "南區", "新營區", "鹽水區", "柳營區", "白河區",
  "後壁區", "東山區", "麻豆區", "下營區", "六甲區", "官田區", "大內區", "佳里區", "西港區", "七股區",
  "將軍區", "北門區", "學甲區", "新化區", "善化區", "新市區", "安定區", "山上區", "左鎮區", "仁德區",
  "歸仁區", "關廟區", "龍崎區", "玉井區", "楠西區", "南化區", "永康區",
]);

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

let cachedSession = null; // { token, cookie, expiresAt }
let cachedResurveyToken = null; // { token, expiresAt }
const parcelCache = new Map(); // key -> { value, expiresAt }

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function friendlyUpstreamError(err) {
  const msg = String(err?.message || "");
  if (err?.name === "TimeoutError" || err?.name === "AbortError" || /timeout|aborted/i.test(msg)) {
    return "臺南地政圖台連線逾時（目前可能正在維護中）。";
  }
  if (err?.name === "TypeError" || /fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET|ETIMEDOUT|socket/i.test(msg)) {
    return "臺南地政圖台暫時無法連線（目前可能正在維護中）。";
  }
  if (/[\u4e00-\u9fff]/.test(msg)) return msg;
  return "臺南地政圖台暫時無法回應，請稍後再試。";
}

function readParcelCache(key) {
  const hit = parcelCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    parcelCache.delete(key);
    return null;
  }
  return hit.value;
}

function writeParcelCache(key, value) {
  if (parcelCache.size >= PARCEL_CACHE_MAX) {
    const oldestKey = parcelCache.keys().next().value;
    if (oldestKey !== undefined) parcelCache.delete(oldestKey);
  }
  parcelCache.set(key, { value, expiresAt: Date.now() + PARCEL_CACHE_TTL_MS });
}

function normalizeText(value) {
  return String(value || "").normalize("NFKC").replace(/\s+/g, "").trim();
}

function normalizeSectionCode(value) {
  const code = normalizeText(value).toUpperCase();
  return /^[A-Z0-9_-]{1,32}$/.test(code) ? code : "";
}

function normalizeSectionName(value) {
  const name = normalizeText(value);
  return /^[\u4e00-\u9fffA-Za-z0-9()（）一二三四五六七八九十百零〇甲乙丙丁戊己庚辛壬癸_-]{1,50}$/.test(name) ? name : "";
}

function normalizeParcelNumber(value) {
  const raw = normalizeText(value).replace(/[－—–]/g, "-");
  if (/^\d{8}$/.test(raw)) return raw;
  const match = raw.match(/^(\d{1,4})(?:-(\d{1,4}))?$/);
  if (!match) return "";
  return match[1].padStart(4, "0") + (match[2] || "0").padStart(4, "0");
}

function formatParcelNumber(parcelNo8) {
  const value = String(parcelNo8 || "");
  if (!/^\d{8}$/.test(value)) return value;
  const parent = String(Number(value.slice(0, 4)));
  const child = Number(value.slice(4));
  return child ? `${parent}-${child}` : parent;
}

function escapeSqlString(value) {
  return String(value).replace(/'/g, "''");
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

function remainingMs(deadline) {
  return deadline - Date.now();
}

function boundedTimeout(maxMs, deadline) {
  return Math.max(500, Math.min(maxMs, remainingMs(deadline)));
}

async function fetchFreshSession(deadline) {
  const landingRes = await fetch(LANDMAP_PAGE_URL, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      "Accept": "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(boundedTimeout(5_000, deadline)),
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
    signal: AbortSignal.timeout(boundedTimeout(5_000, deadline)),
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

async function getSession(forceFresh, deadline) {
  if (!forceFresh && cachedSession && Date.now() < cachedSession.expiresAt) {
    return cachedSession;
  }
  return fetchFreshSession(deadline);
}

function taiwanDateCompact() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value || "";
  const m = parts.find((p) => p.type === "month")?.value || "";
  const d = parts.find((p) => p.type === "day")?.value || "";
  return `${y}${m}${d}`;
}

async function getResurveyBearer(deadline) {
  if (cachedResurveyToken && Date.now() < cachedResurveyToken.expiresAt) {
    return cachedResurveyToken.token;
  }
  const configured = String(process.env.CADASTRE_RESURVEY_BEARER || "")
    .trim()
    .replace(/^Bearer\s+/i, "");

  if (remainingMs(deadline) > 1_200) {
    try {
      const resp = await fetch(RESURVEY_TOKEN_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "Accept": "application/json, text/plain, */*",
          "Referer": LANDMAP_PAGE_URL,
          "User-Agent": "Mozilla/5.0",
        },
        body: new URLSearchParams({ TD: taiwanDateCompact() }).toString(),
        signal: AbortSignal.timeout(boundedTimeout(4_000, deadline)),
      });
      if (resp.ok) {
        const payload = await resp.json();
        const token = String(payload?.token || "").trim();
        if (token.length >= 16 && (payload?.Result === true || payload?.result === true || payload?.Result === "true")) {
          cachedResurveyToken = { token, expiresAt: Date.now() + RESURVEY_TOKEN_TTL_MS };
          return token;
        }
      }
    } catch {
      // Fall through to env fallback
    }
  }
  return configured || "";
}

async function findEvolutionMapping(endpoint, town, sectionCode, parcelNo8, sectionField, parcelField, deadline) {
  if (remainingMs(deadline) < 1_500) return null;
  const bearer = await getResurveyBearer(deadline);
  if (!bearer || remainingMs(deadline) < 1_000) return null;
  try {
    const params = new URLSearchParams({ TName: town, AA48: sectionCode, AA49: parcelNo8 });
    const resp = await fetch(`${endpoint}?${params.toString()}`, {
      headers: {
        "Accept": "application/json",
        "Authorization": `Bearer ${bearer}`,
        "User-Agent": "Mozilla/5.0",
      },
      signal: AbortSignal.timeout(boundedTimeout(4_000, deadline)),
    });
    if (!resp.ok) return null;
    const parsed = await resp.json();
    const rows = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.data) ? parsed.data : []);
    const first = rows[0] || null;
    const resolvedSection = normalizeSectionCode(first?.[sectionField]);
    const resolvedParcel = normalizeParcelNumber(first?.[parcelField]);
    return resolvedSection && resolvedParcel ? { sectionCode: resolvedSection, parcelNo8: resolvedParcel } : null;
  } catch {
    return null;
  }
}

async function queryParcelFeatures(session, where, deadline) {
  const params = new URLSearchParams({
    f: "json",
    where,
    outFields: "*",
    returnGeometry: "true",
    outSR: "4326",
    token: session.token,
  });
  const headers = {
    "User-Agent": "Mozilla/5.0",
    "Accept": "application/json",
    "Referer": LANDMAP_PAGE_URL,
  };
  if (session.cookie) headers.Cookie = session.cookie;

  const queryRes = await fetch(`${PARCEL_QUERY_URL}?${params.toString()}`, {
    headers,
    signal: AbortSignal.timeout(boundedTimeout(6_000, deadline)),
  });
  if (!queryRes.ok) {
    const err = new Error("臺南地籍圖層 HTTP 失敗");
    err.stage = "query";
    err.upstreamStatus = queryRes.status;
    throw err;
  }
  const payload = await queryRes.json();
  if (payload?.error) {
    const err = new Error(String(payload.error.message || "MapServer 拒絕查詢"));
    err.stage = "query";
    err.upstreamStatus = Number(payload.error.code || 0);
    throw err;
  }
  return payload;
}

function hasParcelFeatures(payload) {
  return Array.isArray(payload?.features) && payload.features.length > 0;
}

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

function firstValue(source, keys) {
  for (const key of keys) {
    const val = source?.[key];
    if (val !== undefined && val !== null && val !== "") return String(val);
  }
  return "";
}

function publicProperties(attributes = {}) {
  const props = {};
  for (const key of Object.keys(FIELD_ALIASES)) {
    props[key] = firstValue(attributes, [key]);
  }
  const parcelNo8 = props.LANDNO8 || firstValue(attributes, ["AA49", "parcelNo8"]);
  props.LANDNO8 = parcelNo8;
  props.TNAME = props.TNAME || firstValue(attributes, ["town"]);
  props.SECT = props.SECT || firstValue(attributes, ["AA48", "section"]);
  props.SECNAME = props.SECNAME || firstValue(attributes, ["KCNT", "sectionName"]);
  props.LAND_NO = props.LAND_NO || firstValue(attributes, ["parcelNumber"]) || formatParcelNumber(parcelNo8);
  props.AA06 = props.AA06 || firstValue(attributes, ["LUSE", "landUse"]);

  props.town = props.TNAME;
  props.section = props.SECT;
  props.sectionName = props.SECNAME;
  props.parcelNo8 = props.LANDNO8;
  props.parcelNumber = props.LAND_NO;
  props.area = props.AREA;
  props.landUse = props.AA06;
  return props;
}

function esriResultToGeoJson(payload) {
  const features = Array.isArray(payload?.features) ? payload.features : [];
  return {
    type: "FeatureCollection",
    meta: { fieldAliases: FIELD_ALIASES },
    features: features
      .map((f) => {
        const geometry = esriGeometryToGeoJson(f?.geometry);
        if (!geometry) return null;
        return {
          type: "Feature",
          geometry,
          properties: publicProperties(f?.attributes || f?.properties || {}),
        };
      })
      .filter(Boolean),
  };
}

function buildWhereClause(query) {
  const town = escapeSqlString(query.town);
  const sectionCode = escapeSqlString(query.sectionCode);
  const sectionName = escapeSqlString(query.sectionName);
  const parcelNo8 = escapeSqlString(query.parcelNo8);
  return `(TNAME = '${town}' AND (SECT = '${sectionCode}' OR SECNAME = '${sectionName}') AND LANDNO8 = '${parcelNo8}')`;
}

function buildResolvedWhereClause(townName, sectionCode, parcelNo8) {
  const town = escapeSqlString(townName);
  const section = escapeSqlString(sectionCode);
  const parcel = escapeSqlString(parcelNo8);
  return `(TNAME = '${town}' AND SECT = '${section}' AND LANDNO8 = '${parcel}')`;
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

  if (parsedUrl.searchParams.get("health") === "1") {
    return sendResponse(200, { ok: true, service: "tainan-parcel", version: "1.0" });
  }

  const city = normalizeText(parsedUrl.searchParams.get("city"));
  const cityName = normalizeText(parsedUrl.searchParams.get("cityName"));
  const town = normalizeText(parsedUrl.searchParams.get("town"));
  const sectionCode = normalizeSectionCode(parsedUrl.searchParams.get("sectionCode") || parsedUrl.searchParams.get("section"));
  const sectionName = normalizeSectionName(parsedUrl.searchParams.get("sectionName"));
  const parcelNo8 = normalizeParcelNumber(parsedUrl.searchParams.get("number"));

  if (city !== "D" || (cityName && cityName !== "臺南市" && cityName !== "台南市")) {
    return sendResponse(400, { ok: false, stage: "validate", error: "目前臺南地籍 API 僅支援臺南市。" });
  }
  if (!TAINAN_TOWNS.has(town)) {
    return sendResponse(400, { ok: false, stage: "validate", error: "請選擇有效的臺南市行政區。" });
  }
  if (!sectionCode || !sectionName) {
    return sendResponse(400, { ok: false, stage: "validate", error: "請選擇有效的地段。" });
  }
  if (!parcelNo8) {
    return sendResponse(400, { ok: false, stage: "validate", error: "請輸入有效地號，例如 10、10-1 或 00000010。" });
  }

  const cacheKey = `${town}|${sectionCode}|${sectionName}|${parcelNo8}`;
  const cached = readParcelCache(cacheKey);
  if (cached) {
    return sendResponse(200, { ...cached, cached: true, attempts: 0, elapsedMs: 0 });
  }

  const t0 = Date.now();
  const deadline = t0 + OVERALL_DEADLINE_MS;
  const query = { city, cityName: cityName || "臺南市", town, sectionCode, sectionName, parcelNo8 };

  let lastErr = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (attempt > 1 && remainingMs(deadline) < 2_500) break;
    attempts = attempt;
    let stage = "session";
    try {
      const session = await getSession(attempt > 1, deadline);
      stage = "query";
      let payload = await queryParcelFeatures(session, buildWhereClause(query), deadline);
      let currentSection = query.sectionCode;
      let currentParcel = query.parcelNo8;
      let resolution = null;

      if (!hasParcelFeatures(payload) && remainingMs(deadline) > 1_800) {
        const resurvey = await findEvolutionMapping(RESURVEY_MAP_URL, query.town, currentSection, currentParcel, "VN48", "VN49", deadline);
        if (resurvey && remainingMs(deadline) > 1_000) {
          currentSection = resurvey.sectionCode;
          currentParcel = resurvey.parcelNo8;
          payload = await queryParcelFeatures(session, buildResolvedWhereClause(query.town, currentSection, currentParcel), deadline);
          if (hasParcelFeatures(payload)) {
            resolution = {
              type: "resurvey",
              sourceSection: query.sectionCode,
              sourceParcelNo8: query.parcelNo8,
              resolvedSection: currentSection,
              resolvedParcelNo8: currentParcel,
            };
          }
        }
      }

      if (!hasParcelFeatures(payload) && remainingMs(deadline) > 1_800) {
        const merge = await findEvolutionMapping(MERGE_MAP_URL, query.town, currentSection, currentParcel, "UI48_S", "UI49_S", deadline);
        if (merge && remainingMs(deadline) > 1_000) {
          payload = await queryParcelFeatures(session, buildResolvedWhereClause(query.town, merge.sectionCode, merge.parcelNo8), deadline);
          if (hasParcelFeatures(payload)) {
            resolution = {
              type: "merge",
              sourceSection: query.sectionCode,
              sourceParcelNo8: query.parcelNo8,
              resolvedSection: merge.sectionCode,
              resolvedParcelNo8: merge.parcelNo8,
            };
          }
        }
      }

      const geojson = esriResultToGeoJson(payload);
      if (resolution) {
        geojson.meta = geojson.meta || {};
        geojson.meta.resolution = resolution;
      }

      const responseBody = { ok: true, geojson };
      if (geojson.features.length > 0) {
        writeParcelCache(cacheKey, responseBody);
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
      if (attempt < MAX_ATTEMPTS && remainingMs(deadline) >= 2_800) {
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
    error: lastErr?.error || "臺南地政圖台連線逾時或維護中",
  });
}
