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

  const t0 = Date.now();
  let stage = "landing";
  try {
    // 1. Landing page取得工作階段 Cookie
    const landingRes = await fetch(LANDMAP_PAGE_URL, {
      headers: {
        "User-Agent": "Mozilla/5.0",
        "Accept": "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!landingRes.ok) {
      return sendResponse(502, { ok: false, stage, upstreamStatus: landingRes.status, error: "臺南圖台首頁無法連線" });
    }
    const cookie = extractCookies(landingRes);

    // 2. 取得短效 ArcGIS Token
    stage = "token";
    const tokenHeaders = {
      "User-Agent": "Mozilla/5.0",
      "Accept": "application/json, text/plain, */*",
      "Referer": LANDMAP_PAGE_URL,
    };
    if (cookie) tokenHeaders.Cookie = cookie;
    const tokenRes = await fetch(`${TOKEN_URL}?t=${Date.now()}`, {
      headers: tokenHeaders,
      signal: AbortSignal.timeout(8000),
    });
    if (!tokenRes.ok) {
      return sendResponse(502, { ok: false, stage, upstreamStatus: tokenRes.status, error: "臺南圖台 Token 端點無法連線" });
    }
    const tokenJson = await tokenRes.json();
    const token = String(tokenJson?.token || "").trim();
    if (token.length < 16) {
      return sendResponse(502, { ok: false, stage, upstreamStatus: tokenRes.status, error: "臺南圖台未提供可用 Token" });
    }

    // 3. 空間框選查詢（不傳 resultRecordCount，避免 MapServer 回 Pagination is not supported）
    stage = "query";
    const envelope = JSON.stringify({
      xmin,
      ymin,
      xmax,
      ymax,
      spatialReference: { wkid: 4326 },
    });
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
      token,
    });
    const queryRes = await fetch(`${PARCEL_QUERY_URL}?${params.toString()}`, {
      headers: {
        "User-Agent": "Mozilla/5.0",
        "Accept": "application/json",
        "Referer": LANDMAP_PAGE_URL,
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!queryRes.ok) {
      return sendResponse(502, { ok: false, stage, upstreamStatus: queryRes.status, error: "臺南地籍圖層 HTTP 失敗" });
    }
    const payload = await queryRes.json();
    if (payload?.error) {
      return sendResponse(502, {
        ok: false,
        stage,
        upstreamStatus: Number(payload.error.code || 0),
        error: String(payload.error.message || "MapServer 拒絕查詢"),
      });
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

    return sendResponse(200, {
      ok: true,
      count: features.length,
      elapsedMs: Date.now() - t0,
      exceededTransferLimit: Boolean(payload?.exceededTransferLimit),
      geojson: {
        type: "FeatureCollection",
        meta: { fieldAliases: FIELD_ALIASES },
        features,
      },
    });
  } catch (err) {
    return sendResponse(502, {
      ok: false,
      stage,
      elapsedMs: Date.now() - t0,
      error: String(err?.message || "連線逾時或失敗"),
    });
  }
}
