/**
 * 地籍圖圖片 AI 辨識 API（方案 B：全體同仁免填 Key、由後端 Vercel 共用 1 組免費 GEMINI_API_KEY）
 *
 * GET  -> 健康檢查（僅回報是否已設定 GEMINI_API_KEY，絕不回傳金鑰）
 * POST -> { imageBase64, mimeType } -> 呼叫 Gemini Vision 辨識縣市、行政區、地段、地號清單
 */

const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BASE64_LEN = Math.ceil((4 * 1024 * 1024 * 4) / 3); // ~4MB raw image
const MAX_PARCELS = 120;
const RATE_LIMIT_PER_MIN = 15;
const FALLBACK_MODELS = [
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-flash-latest",
];
const DISCOVERY_TTL_MS = 30 * 60 * 1000;
const EXCLUDE_MODEL_RE = /(embedding|imagen|veo|tts|audio|live|aqa|robotics|computer-use|deep-research|nano|image-generation|image-preview|-image\b|customtools|learnlm|transcribe|omni)/i;
const STANDARD_MODEL_RE = /^gemini-(?:\d+(?:\.\d+)?-)?(?:flash|pro)/i;

let discoveredCache = { models: null, expiresAt: 0 };
let lastGoodModel = "";
const modelCooldownUntil = new Map(); // model -> { until, status }

const PROMPT_VERSION = "v3";
const COOLDOWN_404_MS = 30 * 60 * 1000;
const COOLDOWN_TRANSIENT_MS = 60 * 1000;
const MAX_ATTEMPT_CANDIDATES = 10;

const ipHits = new Map(); // ip -> number[]

function getActiveCooldown(model, now = Date.now()) {
  const entry = modelCooldownUntil.get(model);
  if (!entry) return null;
  if (entry.until <= now) {
    modelCooldownUntil.delete(model);
    return null;
  }
  return entry;
}

function setModelCooldown(model, status, durationMs) {
  modelCooldownUntil.set(model, { until: Date.now() + durationMs, status });
}

function scoreModelId(id) {
  const lower = id.toLowerCase();
  const verMatch = lower.match(/^gemini-(\d+)(?:\.(\d+))?-/);
  const major = verMatch ? Number(verMatch[1]) : 0;
  const minor = verMatch && verMatch[2] ? Number(verMatch[2]) : 0;
  let score = 0;

  if (lower === "gemini-flash-latest") {
    score = 9600;
  } else if (lower === "gemini-flash-lite-latest") {
    score = 8600;
  } else if (lower.includes("-flash-lite")) {
    score = 9000 + major * 100 + minor * 10;
  } else if (lower.includes("-flash")) {
    score = 10000 + major * 100 + minor * 10;
  } else if (lower.includes("-pro") || lower === "gemini-pro-latest") {
    score = 5000 + major * 100 + minor * 10;
  }

  if (lower.includes("-preview") || lower.includes("-exp")) {
    score -= 8;
  }
  if (/-\d{2}-\d{4}$|-\d{3}$/.test(lower)) {
    score -= 4;
  }
  return score;
}

function orderByGenerationBuckets(pool) {
  const out = [];
  const add = (id) => {
    if (id && pool.includes(id) && !out.includes(id)) out.push(id);
  };
  const isLite = (id) => id.toLowerCase().includes("flash-lite");
  const isFlash = (id) => id.toLowerCase().includes("flash") && !isLite(id);
  const isPro = (id) => id.toLowerCase().includes("pro");

  // 1. 最高分 gemini-3.x-flash（非 lite）
  add(pool.find((id) => /^gemini-3(?:\.\d+)?-flash$/i.test(id)));
  // 2. gemini-3.5-flash（若非 #1）
  add("gemini-3.5-flash");
  // 3. 最高分 gemini-3.x-flash-lite
  add(pool.find((id) => /^gemini-3(?:\.\d+)?-flash-lite$/i.test(id)));
  // 4. gemini-3.1-flash-lite / preview
  add("gemini-3.1-flash-lite");
  add("gemini-3.1-flash-lite-preview");
  // 5. gemini-3-flash-preview
  add("gemini-3-flash-preview");
  // 6. 2.5 世代（獨立配額與負載池）
  add("gemini-2.5-flash");
  add("gemini-2.5-flash-lite");
  // 7. latest 別名
  add("gemini-flash-latest");
  add("gemini-flash-lite-latest");
  // 8. 其餘 flash 模型
  for (const id of pool) {
    if (isFlash(id) || isLite(id)) add(id);
  }
  // 9. pro 備援
  add("gemini-3.1-pro-preview");
  add("gemini-2.5-pro");
  add("gemini-pro-latest");
  for (const id of pool) {
    if (isPro(id)) add(id);
  }
  // 10. 其他未分類模型
  for (const id of pool) add(id);
  return out;
}

function selectAttemptCandidates(rankedModels) {
  const list = dedupeModels(rankedModels);
  const now = Date.now();
  const preferred = String(process.env.GEMINI_MODEL || "").replace(/^models\//, "").trim();

  const healthy = [];
  const cooledNon404 = [];
  for (const id of list) {
    const cd = getActiveCooldown(id, now);
    if (!cd) healthy.push(id);
    else if (cd.status !== 404) cooledNon404.push(id);
  }

  const picked = [];
  const add = (id) => {
    if (id && !picked.includes(id) && picked.length < MAX_ATTEMPT_CANDIDATES) picked.push(id);
  };

  if (preferred) {
    const prefCd = getActiveCooldown(preferred, now);
    if (!prefCd || prefCd.status !== 404) add(preferred);
  }
  if (lastGoodModel && healthy.includes(lastGoodModel)) {
    add(lastGoodModel);
  }

  for (const id of orderByGenerationBuckets(healthy)) {
    if (picked.length >= MAX_ATTEMPT_CANDIDATES) break;
    add(id);
  }
  for (const id of orderByGenerationBuckets(cooledNon404)) {
    if (picked.length >= MAX_ATTEMPT_CANDIDATES) break;
    add(id);
  }
  return picked;
}

function buildGenerationConfig(model, useThinkingConfig = true) {
  const cfg = {
    temperature: 0.1,
    responseMimeType: "application/json",
  };
  if (useThinkingConfig) {
    if (/^gemini-3/i.test(model)) {
      cfg.thinkingConfig = { thinkingLevel: "low" };
    } else if (/^gemini-2\.5/i.test(model)) {
      cfg.thinkingConfig = { thinkingBudget: 0 };
    }
  }
  return cfg;
}

function dedupeModels(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const id = String(raw || "").replace(/^models\//, "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

async function discoverModels(apiKey, forceRefresh = false) {
  const preferred = String(process.env.GEMINI_MODEL || "").trim();
  const now = Date.now();
  if (!forceRefresh && discoveredCache.models && discoveredCache.expiresAt > now) {
    return dedupeModels([preferred, ...discoveredCache.models]);
  }

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(endpoint, {
      method: "GET",
      signal: AbortSignal.timeout(8_000),
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const json = await resp.json();
    const rawModels = Array.isArray(json?.models) ? json.models : [];
    const candidates = rawModels
      .filter((m) => {
        const methods = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        if (!methods.includes("generateContent")) return false;
        const id = String(m?.name || "").replace(/^models\//, "").trim();
        if (!STANDARD_MODEL_RE.test(id)) return false;
        if (EXCLUDE_MODEL_RE.test(id)) return false;
        return true;
      })
      .map((m) => String(m.name || "").replace(/^models\//, "").trim());

    const ranked = dedupeModels(candidates).sort((a, b) => scoreModelId(b) - scoreModelId(a));
    if (ranked.length > 0) {
      discoveredCache = { models: ranked, expiresAt: now + DISCOVERY_TTL_MS };
      return dedupeModels([preferred, ...ranked]);
    }
  } catch {
    // 失敗時回退至內建清單
  }

  return dedupeModels([preferred, ...(discoveredCache.models || FALLBACK_MODELS)]);
}

function extractResponseText(json) {
  const parts = json?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  const nonThought = parts
    .filter((p) => !p?.thought && typeof p?.text === "string" && p.text.trim())
    .map((p) => p.text);
  if (nonThought.length > 0) return nonThought.join("\n").trim();
  return parts
    .filter((p) => typeof p?.text === "string" && p.text.trim())
    .map((p) => p.text)
    .join("\n")
    .trim();
}

function parseJsonObject(rawOutput) {
  const cleaned = String(rawOutput || "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("AI 回傳格式無法解析為 JSON");
  }
}

function checkRateLimit(ip) {
  const now = Date.now();
  const windowStart = now - 60_000;
  const list = (ipHits.get(ip) || []).filter((t) => t > windowStart);
  if (list.length >= RATE_LIMIT_PER_MIN) {
    ipHits.set(ip, list);
    return false;
  }
  list.push(now);
  ipHits.set(ip, list);
  if (ipHits.size > 500) {
    for (const [k, v] of ipHits.entries()) {
      if (!v.some((t) => t > windowStart)) ipHits.delete(k);
    }
  }
  return true;
}

function normalizeSectionCode(raw) {
  const s = String(raw ?? "").normalize("NFKC").trim();
  if (!s) return "";
  const officeMatch = s.match(/[A-Z]{2}(\d{4})(?:-\d+)?/i);
  if (officeMatch) return officeMatch[1];
  const digits = s.replace(/-\d+\s*$/, "").replace(/\D/g, "");
  if (digits.length >= 1 && digits.length <= 4) {
    return digits.padStart(4, "0");
  }
  return "";
}

function normalizeParcelList(rawParcels) {
  if (!Array.isArray(rawParcels)) return [];
  const seen = new Set();
  const valid = [];
  for (const item of rawParcels) {
    const rawStr = String(item ?? "").normalize("NFKC").trim();
    if (!rawStr) continue;
    // 攔截帶「號」卻未含「地號」的建物門牌（例如黑字門牌）
    if (/號/.test(rawStr) && !/地號/.test(rawStr)) continue;
    let s = rawStr
      .replace(/[－—–之]/g, "-")
      .replace(/地號/g, "")
      .replace(/\s+/g, "")
      .trim();
    if (/^\d{8}$/.test(s)) {
      const p = String(Number(s.slice(0, 4)));
      const c = Number(s.slice(4));
      s = c ? `${p}-${c}` : p;
    }
    if (!/^\d{1,4}(?:-\d{1,4})?$/.test(s)) continue;
    const parts = s.split("-");
    const norm = parts.length === 2 && Number(parts[1]) > 0
      ? `${Number(parts[0])}-${Number(parts[1])}`
      : String(Number(parts[0]));
    if (Number(parts[0]) <= 0 || seen.has(norm)) continue;
    seen.add(norm);
    valid.push(norm);
    if (valid.length >= MAX_PARCELS) break;
  }
  valid.sort((a, b) => {
    const [ap, ac = 0] = a.split("-").map(Number);
    const [bp, bc = 0] = b.split("-").map(Number);
    return ap !== bp ? ap - bp : ac - bc;
  });
  return valid;
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body);
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BASE64_LEN + 65536) {
      throw new Error("圖片檔案過大（上限 4 MB）");
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

const OCR_PROMPT = `你是台灣地籍圖專業辨識助手。請只根據「這張圖片裡肉眼明確看得到的文字與數字」萃取資訊，絕不可猜測、推論或編造圖中未出現的內容。

請嚴格遵守以下規則：
1. 行政區與地段欄位（city / town / sectionName / sectionCode）：
   - 只有當圖中文字明確出現時才能填入（例如：右側「定位查詢」面板、「查詢結果」彈窗內的「行政區:...」與「(XX0000-0)...段 ...地號」、圖面上的「XX區XX里」標示、或紙本地籍圖標題）。
   - **若圖中沒有明確印出該欄位文字，必須回傳空字串 ""，嚴禁自行猜測、沿用常識或填寫不存在的縣市／區名／地段／代碼！**
   - town：只保留鄉鎮市區名稱（以「區／鎮／鄉／市」結尾），絕對不要包含村名或里名。
   - sectionName：完整地段名稱（若圖中無明確地段文字則必須為 ""）。
   - sectionCode：若圖中出現括號內的事務所與地段代碼（例如「(XX0000-0)」），請只取中間的 4 碼純數字（例如「0000」）；若無明確代碼則必須為 ""。

2. parcels（地籍地號陣列）：
   - **✅ 必收 — 洋紅色／桃紅色／紫紅色數字 100% 是地籍地號（絕不是門牌！）**：
     * 在國土測繪電子地圖上，所有用**洋紅色／桃紅色／紫紅色框線**圍出區塊、框內以**洋紅色／桃紅色／紫紅色**印出的**純數字**或**連字號母子號**（不含「號」字，格式為純數字或「數字-數字」），**全部都是真正要擷取的地籍地號**。
     * 即使畫面上同時重疊或鄰近許多黑色門牌文字，**洋紅／桃紅／紫色的純數字依然是地號，絕對不可把它誤判成門牌而過濾掉！請盡量完整列出畫面中所有清晰可讀的洋紅色地號（不要只列 1 筆或回傳空陣列）。**
   - **✅ 必收 — 文字標示地號**：
     * 「查詢結果」彈窗、右側面板或紙本圖中明確寫有「NNN地號」（含「地號」二字）的號碼也一併收入。
   - **❌ 必排 — 黑色門牌與非地號雜訊**：
     * **只有黑色字體且結尾帶有「號」或「號之X」的文字才是建物門牌**，請排除這些黑字門牌。
     * 同時排除路名、段、巷、弄編號與縣道／省道編號。
     * 同時排除圖面年份浮水印（如 "NLSC" 後方的年月數字）、比例尺、等高線高程、經緯度／TWD97 坐標、電桿編號與瀏覽器 UI 上的無關數字。
   - 將全形數字／符號或地號中的「之」統一轉為半形 "-"。
   - **嚴禁憑空推算未出現的連號**，只列出圖中實際清楚看到的號碼。

3. notes：
   - 若圖中沒有明確印出行政區或地段文字，或右側結果同時出現多個地段，請簡短說明；若無特別事項則留空字串 ""。

4. 僅回傳 JSON，格式固定如下，不要加任何額外文字：
{
  "city": "",
  "town": "",
  "sectionName": "",
  "sectionCode": "",
  "parcels": [],
  "notes": ""
}`;

async function callGemini(apiKey, mimeType, cleanBase64) {
  const ranked = await discoverModels(apiKey);
  const candidates = selectAttemptCandidates(ranked);
  const deadline = Date.now() + 48_000;
  const attemptsLog = [];
  let lastError = null;
  let triedModels = 0;
  let rateLimitedModels = 0;
  let overloadedModels = 0;

  for (const model of candidates) {
    if (deadline - Date.now() < 4_000) break;
    triedModels += 1;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const hasThinkingOpt = /^gemini-(?:3|2\.5)/i.test(model);
    const modes = hasThinkingOpt ? [true, false] : [false];

    for (let mi = 0; mi < modes.length; mi += 1) {
      const useThinkingConfig = modes[mi];
      const remaining = deadline - Date.now();
      if (remaining < 4_000) break;
      const attemptTimeout = Math.min(16_000, Math.max(5_000, remaining));
      const a0 = Date.now();

      const body = {
        contents: [
          {
            parts: [
              { text: OCR_PROMPT },
              { inline_data: { mime_type: mimeType, data: cleanBase64 } },
            ],
          },
        ],
        generationConfig: buildGenerationConfig(model, useThinkingConfig),
      };

      try {
        const resp = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(attemptTimeout),
        });
        const text = await resp.text();
        let json = null;
        try { json = JSON.parse(text); } catch {}
        const ms = Date.now() - a0;

        if (resp.status === 401 || resp.status === 403) {
          const reason = "GEMINI_API_KEY 無效或無權限，請確認 Vercel 環境變數設定";
          attemptsLog.push({ model, status: resp.status, ms, reason });
          const err = new Error(reason);
          err.status = resp.status;
          err.attempts = attemptsLog;
          throw err;
        }

        if (resp.status === 400 && useThinkingConfig && mi === 0) {
          const reason = String(json?.error?.message || "HTTP 400 (retry without thinkingConfig)").slice(0, 160);
          attemptsLog.push({ model, status: 400, ms, reason: `no-thinking retry: ${reason}` });
          continue;
        }

        if (resp.status === 429) {
          rateLimitedModels += 1;
          setModelCooldown(model, 429, COOLDOWN_TRANSIENT_MS);
          const reason = String(json?.error?.message || `模型 ${model} 額度已滿（HTTP 429）`).slice(0, 160);
          attemptsLog.push({ model, status: 429, ms, reason });
          lastError = new Error(reason);
          lastError.status = 429;
          break;
        }

        if (resp.status === 503) {
          overloadedModels += 1;
          setModelCooldown(model, 503, COOLDOWN_TRANSIENT_MS);
          const reason = String(json?.error?.message || `模型 ${model} 暫時尖峰擁塞（HTTP 503）`).slice(0, 160);
          attemptsLog.push({ model, status: 503, ms, reason });
          lastError = new Error(reason);
          lastError.status = 503;
          break;
        }

        if ([400, 404, 500, 502, 504].includes(resp.status)) {
          if (resp.status === 404) {
            setModelCooldown(model, 404, COOLDOWN_404_MS);
          }
          const reason = String(json?.error?.message || `模型 ${model} 不可用（HTTP ${resp.status}）`).slice(0, 160);
          attemptsLog.push({ model, status: resp.status, ms, reason });
          lastError = new Error(reason);
          lastError.status = resp.status;
          break;
        }

        if (!resp.ok) {
          const reason = String(json?.error?.message || `Gemini API 錯誤（HTTP ${resp.status}）`).slice(0, 160);
          attemptsLog.push({ model, status: resp.status, ms, reason });
          const err = new Error(reason);
          err.status = resp.status;
          err.attempts = attemptsLog;
          throw err;
        }

        const rawOutput = extractResponseText(json);
        if (!rawOutput) {
          const reason = `模型 ${model} 未回傳可解析的辨識結果`;
          attemptsLog.push({ model, status: resp.status, ms, reason });
          lastError = new Error(reason);
          break;
        }
        const parsed = parseJsonObject(rawOutput);
        lastGoodModel = model;
        modelCooldownUntil.delete(model);
        attemptsLog.push({ model, status: resp.status, ms, reason: "ok" });
        return { model, parsed };
      } catch (err) {
        if (err?.status === 401 || err?.status === 403) throw err;
        const ms = Date.now() - a0;
        if (err?.name === "TimeoutError" || err?.name === "AbortError" || err?.name === "TypeError") {
          const reason = `連線逾時或失敗（${err?.name || "error"}）`;
          attemptsLog.push({ model, status: "timeout", ms, reason });
          lastError = new Error(`模型 ${model} ${reason}`);
          break;
        }
        const reason = String(err?.message || "未知錯誤").slice(0, 160);
        attemptsLog.push({ model, status: err?.status || "error", ms, reason });
        lastError = err;
        break;
      }
    }
  }

  if (triedModels > 0 && rateLimitedModels === triedModels) {
    const err = new Error("免費 AI 辨識額度暫時已滿，請稍候再試");
    err.status = 429;
    err.attempts = attemptsLog;
    throw err;
  }
  if (triedModels > 0 && (overloadedModels + rateLimitedModels) === triedModels && overloadedModels > 0) {
    const err = new Error("目前 Google AI 辨識服務尖峰擁塞，請稍候幾秒再重試");
    err.status = 503;
    err.attempts = attemptsLog;
    throw err;
  }
  const finalErr = lastError || new Error("目前無可用的 Gemini 辨識模型");
  finalErr.attempts = attemptsLog;
  throw finalErr;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Origin, Accept");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const apiKey = String(process.env.GEMINI_API_KEY || "").trim();

  const sendJson = (status, data) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(data));
  };

  if (req.method === "GET") {
    let probe = false;
    try {
      probe = new URL(req.url || "/", "http://localhost").searchParams.get("probe") === "1";
    } catch {}
    if (probe && apiKey) {
      const models = await discoverModels(apiKey, true);
      const discovered = Boolean(discoveredCache.models && discoveredCache.models.length > 0);
      return sendJson(200, {
        ok: true,
        configured: true,
        promptVersion: PROMPT_VERSION,
        models,
        candidates: selectAttemptCandidates(models),
        lastGoodModel,
        discovered,
      });
    }
    return sendJson(200, {
      ok: true,
      configured: Boolean(apiKey),
      promptVersion: PROMPT_VERSION,
      models: discoveredCache.models || FALLBACK_MODELS,
    });
  }

  if (req.method !== "POST") {
    return sendJson(405, { ok: false, error: "僅支援 GET / POST" });
  }

  if (!apiKey) {
    return sendJson(503, {
      ok: false,
      code: "API_KEY_NOT_CONFIGURED",
      error: "尚未在 Vercel 設定 GEMINI_API_KEY 環境變數，請管理員先完成設定。",
    });
  }

  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
  if (!checkRateLimit(ip)) {
    return sendJson(429, {
      ok: false,
      code: "RATE_LIMITED",
      error: "圖片辨識請求較頻繁，請稍候 1 分鐘再試。",
    });
  }

  const t0 = Date.now();
  try {
    const body = await readJsonBody(req);
    let imageBase64 = String(body?.imageBase64 || "").trim();
    let mimeType = String(body?.mimeType || "image/jpeg").trim().toLowerCase();

    const dataUrlMatch = imageBase64.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s);
    if (dataUrlMatch) {
      mimeType = dataUrlMatch[1].toLowerCase();
      imageBase64 = dataUrlMatch[2];
    }
    imageBase64 = imageBase64.replace(/\s+/g, "");

    if (!imageBase64) {
      return sendJson(400, { ok: false, error: "缺少圖片資料（imageBase64）" });
    }
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      return sendJson(400, { ok: false, error: "不支援的圖片格式（僅支援 JPG、PNG、WebP）" });
    }
    if (imageBase64.length > MAX_BASE64_LEN) {
      return sendJson(413, { ok: false, error: "圖片檔案過大（上限 4 MB）" });
    }

    const { model, parsed } = await callGemini(apiKey, mimeType, imageBase64);
    const parcels = normalizeParcelList(parsed?.parcels);

    return sendJson(200, {
      ok: true,
      model,
      city: String(parsed?.city || "").trim(),
      town: String(parsed?.town || "").trim(),
      sectionName: String(parsed?.sectionName || "").trim(),
      sectionCode: normalizeSectionCode(parsed?.sectionCode),
      parcels,
      count: parcels.length,
      notes: String(parsed?.notes || "").trim(),
      elapsedMs: Date.now() - t0,
    });
  } catch (err) {
    const status = err?.status === 429 ? 429 : err?.status === 503 ? 503 : 502;
    const payload = {
      ok: false,
      error: String(err?.message || "AI 辨識服務暫時無法使用"),
      elapsedMs: Date.now() - t0,
    };
    if (Array.isArray(err?.attempts) && err.attempts.length > 0) {
      payload.attempts = err.attempts;
    }
    return sendJson(status, payload);
  }
}
