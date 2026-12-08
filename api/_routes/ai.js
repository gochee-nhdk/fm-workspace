const { z } = require('zod');
const { hashToken } = require('../_lib/crypto');
const { sendError, parseZodError, checkRateLimit, verifyAuth } = require('../_lib/http');
const { scrubString } = require('../_lib/logger');
const {
  SYSTEM_INSTRUCTION,
  buildWritingPrompt,
  OCR_REFINE_SYSTEM_INSTRUCTION,
  buildOcrRefinePrompt,
} = require('../_lib/writingPrompts');
const { getUserGeminiKeysList } = require('./settings');

const serverModelCache = new Map();
const workingModelCache = new Map();
const MAX_MODEL_CACHE_SIZE = 100;
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
const PER_ATTEMPT_TIMEOUT_MS = 12000;
const OVERALL_TIME_BUDGET_MS = 20000;
const MAX_AI_ATTEMPTS = 3;
const SAFE_MODEL_NAME_RE = /^[a-zA-Z0-9._-]{1,120}$/;

const FALLBACK_STABLE_FLASH_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
];

const EXCLUDED_GEMINI_MODEL_TOKENS = [
  'preview',
  'exp',
  'thinking',
  'pro',
  'tts',
  'image',
  'live',
  'embedding',
  'robotics',
  'computer-use',
];

const verifyKeySchema = z.object({
  apiKey: z.string().trim().max(500).optional(),
  provider: z.string().trim().max(50).optional(),
  model: z.string().trim().max(120).optional(),
});

const writingToolSchema = z.object({
  text: z.string().min(1, 'Nội dung văn bản không được để trống').max(100000),
  action: z.string().trim().max(80).optional(),
  apiKeys: z.array(z.string().max(500)).max(20).optional(),
  apiKey: z.string().max(500).optional(),
});

const refineOcrLinesSchema = z.object({
  lines: z
    .array(z.string().max(2000))
    .min(1, 'Danh sách dòng OCR không được để trống')
    .max(200, 'Tối đa 200 dòng mỗi lần hiệu đính'),
  apiKeys: z.array(z.string().max(500)).max(20).optional(),
  apiKey: z.string().max(500).optional(),
});

const extractImageTextSchema = z.object({
  imageDataUrl: z.string().min(20, 'Dữ liệu ảnh không hợp lệ').max(6 * 1024 * 1024),
  apiKeys: z.array(z.string().max(500)).max(20).optional(),
  apiKey: z.string().max(500).optional(),
});

const chatSchema = z.object({
  message: z.string().min(1, 'Tin nhắn không được để trống').max(50000),
  conversationId: z.string().max(120).optional(),
  apiKeys: z.array(z.string().max(500)).max(20).optional(),
  apiKey: z.string().max(500).optional(),
});

function setBoundedCache(map, key, value) {
  if (map.size >= MAX_MODEL_CACHE_SIZE && !map.has(key)) {
    const oldestKey = map.keys().next().value;
    if (oldestKey) map.delete(oldestKey);
  }
  map.set(key, value);
}

function getCachedWorkingModel(apiKey) {
  const cacheKey = hashToken(apiKey.trim());
  const entry = workingModelCache.get(cacheKey);
  if (entry && Date.now() - entry.timestamp < MODEL_CACHE_TTL_MS && isStableFlashGeminiModel(entry.model)) {
    return entry.model;
  }
  return null;
}

function setCachedWorkingModel(apiKey, model) {
  if (!apiKey || !isStableFlashGeminiModel(model)) return;
  const cacheKey = hashToken(apiKey.trim());
  setBoundedCache(workingModelCache, cacheKey, { model, timestamp: Date.now() });
}

function isStableFlashGeminiModel(name) {
  if (!name || typeof name !== 'string') return false;
  const clean = name.trim();
  if (!SAFE_MODEL_NAME_RE.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (!lower.startsWith('gemini-')) return false;
  if (!lower.includes('flash')) return false;
  for (const token of EXCLUDED_GEMINI_MODEL_TOKENS) {
    if (lower.includes(token)) return false;
  }
  return true;
}

function sortGeminiModelsNewestFirst(models) {
  const stable = Array.from(new Set((models || []).filter(isStableFlashGeminiModel)));
  return stable.sort((a, b) => {
    const parseVer = (name) => {
      const match = (name || '').match(/gemini-(\d+(?:\.\d+)?)/i);
      return match ? parseFloat(match[1]) : 0;
    };
    const vA = parseVer(a);
    const vB = parseVer(b);
    if (vB !== vA) return vB - vA;

    const aIsLite = (a || '').toLowerCase().includes('lite') ? 1 : 0;
    const bIsLite = (b || '').toLowerCase().includes('lite') ? 1 : 0;
    if (aIsLite !== bIsLite) return aIsLite - bIsLite;

    // Prefer canonical alias (e.g. gemini-2.5-flash) over dated/numbered revision (e.g. gemini-2.5-flash-001)
    const aIsCanonical = /^gemini-\d+(?:\.\d+)?-flash(?:-lite)?$/i.test(a) ? 0 : 1;
    const bIsCanonical = /^gemini-\d+(?:\.\d+)?-flash(?:-lite)?$/i.test(b) ? 0 : 1;
    if (aIsCanonical !== bIsCanonical) return aIsCanonical - bIsCanonical;

    return (a || '').localeCompare(b || '');
  });
}

function buildGeminiGenerationConfig(model, options = {}) {
  const { temperature = 0.2, maxOutputTokens = 2048, responseMimeType } = options;
  const is25 = /^gemini-2\.5/i.test(model || '');
  return {
    temperature,
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(responseMimeType ? { responseMimeType } : {}),
    ...(is25 ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
  };
}

function extractGeminiText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => p && !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();
}

function isVertexExpressKey(apiKey) {
  return typeof apiKey === 'string' && apiKey.trim().startsWith('AQ.');
}

function buildGeminiGenerateRequest(apiKey, model, useVertexExpress) {
  const cleanKey = apiKey.trim();
  const encodedModel = encodeURIComponent(model);
  if (useVertexExpress) {
    return {
      url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodedModel}:generateContent?key=${encodeURIComponent(cleanKey)}`,
      headers: {
        'Content-Type': 'application/json',
      },
      endpointType: 'vertex_express',
    };
  }
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}:generateContent`,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': cleanKey,
    },
    endpointType: 'google_ai_studio',
  };
}

function parseRetryAfterSeconds(fetchRes, errMsg) {
  const headerVal = fetchRes?.headers?.get?.('retry-after');
  if (headerVal) {
    const asNum = Number(headerVal);
    if (Number.isFinite(asNum) && asNum > 0) {
      return Math.min(3600, Math.max(5, Math.ceil(asNum)));
    }
    const asDate = Date.parse(headerVal);
    if (Number.isFinite(asDate)) {
      const delta = Math.ceil((asDate - Date.now()) / 1000);
      if (delta > 0) return Math.min(3600, Math.max(5, delta));
    }
  }
  const msg = String(errMsg || '');
  const secMatch = msg.match(/retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*s/i);
  if (secMatch) {
    const parsed = Math.ceil(Number(secMatch[1]));
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(3600, Math.max(5, parsed));
    }
  }
  return 60;
}

function classifyAiError(status, message, err) {
  const msg = String(message || err?.message || '');
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || /timeout|timed out|aborted/i.test(msg)) {
    return 'TIMEOUT';
  }
  if (status === 429 || /429|quota|rate.?limit|resource_exhausted|too many requests|exhausted/i.test(msg)) {
    return 'QUOTA';
  }
  if (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|key not valid|PERMISSION_DENIED|invalid.?api.?key|unauthorized|authentication|invalid_api_key|api key expired|billing/i.test(msg)
  ) {
    return 'INVALID_KEY';
  }
  return 'UPSTREAM_ERROR';
}

function classifyKeyHealthFailure(httpStatus, rawMsg, err, providerLabel = 'API') {
  const errorCode = classifyAiError(httpStatus, rawMsg, err);
  const cleanRaw = String(rawMsg || err?.message || '').trim();
  if (errorCode === 'QUOTA') {
    return {
      status: 'quota_exceeded',
      httpStatus: httpStatus || 429,
      errorCode,
      message: cleanRaw
        ? `Hết hạn mức ${providerLabel} (HTTP ${httpStatus || 429}): ${cleanRaw}`
        : `Hết hạn mức ${providerLabel} (HTTP 429) — Hệ thống sẽ tự động chuyển khóa dự phòng.`,
    };
  }
  if (errorCode === 'INVALID_KEY') {
    const isPermissionOrBilling = httpStatus === 403 || /PERMISSION_DENIED|billing|not enabled/i.test(cleanRaw);
    return {
      status: 'invalid',
      httpStatus: httpStatus || 401,
      errorCode,
      message: isPermissionOrBilling
        ? `Khóa ${providerLabel} bị từ chối quyền hoặc chưa bật thanh toán (HTTP ${httpStatus || 403})${cleanRaw ? `: ${cleanRaw}` : ''}`
        : `Khóa ${providerLabel} không hợp lệ hoặc đã bị thu hồi (HTTP ${httpStatus || 401})${cleanRaw ? `: ${cleanRaw}` : ''}`,
    };
  }
  if (errorCode === 'TIMEOUT') {
    return {
      status: 'error',
      httpStatus: httpStatus || 504,
      errorCode,
      message: `Hết thời gian chờ kết nối tới máy chủ ${providerLabel} (Timeout).`,
    };
  }
  return {
    status: 'error',
    httpStatus: httpStatus || 0,
    errorCode,
    message: cleanRaw
      ? `Lỗi kết nối ${providerLabel}${httpStatus ? ` (HTTP ${httpStatus})` : ''}: ${cleanRaw}`
      : `Không thể kết nối tới máy chủ ${providerLabel}.`,
  };
}

function sendAiFailure(res, errorCode, message, extra = {}) {
  const statusMap = {
    NO_KEY: 400,
    INVALID_KEY: 401,
    QUOTA: 429,
    TIMEOUT: 504,
  };
  const status = statusMap[errorCode] || 500;
  return res.status(status).json({
    success: false,
    error: 'AIProcessingError',
    errorCode: errorCode || 'UPSTREAM_ERROR',
    ...(errorCode === 'NO_KEY' ? { needsApiKey: true } : {}),
    message: message || 'Lỗi xử lý AI',
    ...extra,
  });
}

async function discoverBestGeminiModels(apiKey) {
  if (!apiKey || apiKey.includes('••••')) {
    return [...FALLBACK_STABLE_FLASH_MODELS];
  }
  const cleanKey = apiKey.trim();
  const cacheKey = hashToken(cleanKey);
  const workingModel = getCachedWorkingModel(cleanKey);

  // Vertex AI Express keys (AQ.*) use standard stable Flash model names directly
  if (isVertexExpressKey(cleanKey)) {
    return workingModel
      ? [workingModel, ...FALLBACK_STABLE_FLASH_MODELS.filter((m) => m !== workingModel)]
      : [...FALLBACK_STABLE_FLASH_MODELS];
  }

  const cached = serverModelCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < MODEL_CACHE_TTL_MS && cached.models.length > 0) {
    return workingModel
      ? [workingModel, ...cached.models.filter((m) => m !== workingModel)]
      : cached.models;
  }

  const foundModels = new Set();
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
      },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const data = await res.json();
      const models = (data.models || [])
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => (m.name || '').replace(/^models\//, ''))
        .filter(isStableFlashGeminiModel);
      for (const m of models) foundModels.add(m);
    }
  } catch (_) {}

  const finalModels =
    foundModels.size > 0
      ? sortGeminiModelsNewestFirst(Array.from(foundModels))
      : [...FALLBACK_STABLE_FLASH_MODELS];

  setBoundedCache(serverModelCache, cacheKey, { models: finalModels, timestamp: Date.now() });
  return workingModel
    ? [workingModel, ...finalModels.filter((m) => m !== workingModel)]
    : finalModels;
}

function parseRefinedOcrJson(rawText, expectedLength) {
  if (!rawText || typeof rawText !== 'string') return null;
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```') && cleaned.endsWith('```')) {
    cleaned = cleaned.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
  }
  try {
    const parsed = JSON.parse(cleaned);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.lines) ? parsed.lines : null;
    if (!arr || arr.length !== expectedLength) return null;
    if (!arr.every((item) => typeof item === 'string')) return null;
    return arr;
  } catch (_) {
    return null;
  }
}

async function resolveCandidateKeys(req, res, { apiKeys, apiKey }, auth) {
  let storedUserKeys = [];
  const isAuthenticated = Boolean(auth?.valid && auth?.user?.id);
  if (isAuthenticated) {
    try {
      storedUserKeys = await getUserGeminiKeysList(auth.user.id);
    } catch (_) {}
  }

  const userProvided = [
    ...(Array.isArray(apiKeys) ? apiKeys : []),
    apiKey,
    ...storedUserKeys,
  ]
    .filter((k) => typeof k === 'string' && k.trim().length > 0)
    .map((k) => k.trim())
    .filter((k) => !k.includes('••••'));

  if (userProvided.length > 0) {
    return Array.from(new Set(userProvided));
  }

  // Fallback to shared server GEMINI_API_KEY only for authenticated users within daily quota
  if (isAuthenticated && process.env.GEMINI_API_KEY?.trim()) {
    if (auth.user.role !== 'admin') {
      const withinQuota = await checkRateLimit(req, res, 'ai:server_quota', {
        max: 50,
        windowMs: 24 * 60 * 60 * 1000,
        keySuffix: auth.user.id,
      });
      if (!withinQuota) return null; // Response already sent (429)
    }
    return [process.env.GEMINI_API_KEY.trim()];
  }

  return [];
}

async function handleAiRoute(req, res, pathname) {
  const auth = await verifyAuth(req);
  if (!auth.valid) {
    return sendError(res, 401, 'Unauthorized', auth.error || 'Yêu cầu đăng nhập để sử dụng AI Proxy.');
  }

  if (!(await checkRateLimit(req, res, 'ai:proxy', { max: 40, windowMs: 5 * 60 * 1000, keySuffix: auth.user.id }))) {
    return;
  }

  // POST /ai/verify-key — Always verifies via REAL inference (generateContent / chat completion)
  if (pathname === '/ai/verify-key' && req.method === 'POST') {
    const verifyDeadline = Date.now() + 18000;
    const parsed = verifyKeySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    let key = parsed.data.apiKey;
    if (!key && auth.user.role === 'admin') {
      key = process.env.GEMINI_API_KEY;
    }
    if (!key || typeof key !== 'string' || !key.trim()) {
      return sendError(res, 400, 'ValidationError', 'Vui lòng cung cấp API key để kiểm tra');
    }

    const cleanKey = key.trim();
    const checkedAt = new Date().toISOString();
    const cleanProvider = (parsed.data.provider || '').toLowerCase().trim();
    const model =
      parsed.data.model && SAFE_MODEL_NAME_RE.test(parsed.data.model)
        ? parsed.data.model
        : undefined;

    // Anthropic Claude (check sk-ant- before generic sk-)
    if (cleanProvider === 'claude' || cleanProvider === 'anthropic' || (!cleanProvider && cleanKey.startsWith('sk-ant-'))) {
      const claudeModel = model || 'claude-3-5-haiku-20241022';
      try {
        const fetchRes = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': cleanKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: claudeModel,
            max_tokens: 5,
            messages: [{ role: 'user', content: '1' }],
          }),
          signal: AbortSignal.timeout(10000),
        });

        if (fetchRes.ok) {
          return res.status(200).json({
            success: true,
            status: 'active',
            httpStatus: fetchRes.status,
            provider: 'claude',
            model: claudeModel,
            checkedAt,
            message: `Hoạt động thực tế với Anthropic Claude (${claudeModel}).`,
          });
        }
        const errJson = await fetchRes.json().catch(() => ({}));
        const rawMsg = errJson.error?.message || `HTTP ${fetchRes.status}`;
        const classified = classifyKeyHealthFailure(fetchRes.status, rawMsg, null, 'Anthropic Claude');
        return res.status(200).json({
          success: false,
          status: classified.status,
          httpStatus: classified.httpStatus,
          ...(classified.status === 'quota_exceeded'
            ? { retryAfterSeconds: parseRetryAfterSeconds(fetchRes, rawMsg) }
            : {}),
          provider: 'claude',
          model: claudeModel,
          checkedAt,
          message: classified.message,
        });
      } catch (err) {
        const classified = classifyKeyHealthFailure(0, err?.message, err, 'Anthropic Claude');
        return res.status(200).json({
          success: false,
          status: classified.status,
          httpStatus: classified.httpStatus,
          provider: 'claude',
          model: claudeModel,
          checkedAt,
          message: classified.message,
        });
      }
    }

    // OpenAI (check sk-proj- before generic sk-)
    if (cleanProvider === 'openai' || (!cleanProvider && cleanKey.startsWith('sk-proj-'))) {
      const oaiModel = model || 'gpt-4o-mini';
      try {
        const fetchRes = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cleanKey}`,
          },
          body: JSON.stringify({
            model: oaiModel,
            messages: [{ role: 'user', content: '1' }],
            max_tokens: 5,
          }),
          signal: AbortSignal.timeout(10000),
        });

        if (fetchRes.ok) {
          return res.status(200).json({
            success: true,
            status: 'active',
            httpStatus: fetchRes.status,
            provider: 'openai',
            model: oaiModel,
            checkedAt,
            message: `Hoạt động thực tế với OpenAI (${oaiModel}).`,
          });
        }
        const errJson = await fetchRes.json().catch(() => ({}));
        const rawMsg = errJson.error?.message || `HTTP ${fetchRes.status}`;
        const classified = classifyKeyHealthFailure(fetchRes.status, rawMsg, null, 'OpenAI');
        return res.status(200).json({
          success: false,
          status: classified.status,
          httpStatus: classified.httpStatus,
          ...(classified.status === 'quota_exceeded'
            ? { retryAfterSeconds: parseRetryAfterSeconds(fetchRes, rawMsg) }
            : {}),
          provider: 'openai',
          model: oaiModel,
          checkedAt,
          message: classified.message,
        });
      } catch (err) {
        const classified = classifyKeyHealthFailure(0, err?.message, err, 'OpenAI');
        return res.status(200).json({
          success: false,
          status: classified.status,
          httpStatus: classified.httpStatus,
          provider: 'openai',
          model: oaiModel,
          checkedAt,
          message: classified.message,
        });
      }
    }

    // DeepSeek
    if (
      cleanProvider === 'deepseek' ||
      (!cleanProvider && (cleanKey.startsWith('sk-') || /^[a-f0-9]{32}$/i.test(cleanKey)))
    ) {
      const dsModel = model || 'deepseek-chat';
      try {
        const fetchRes = await fetch('https://api.deepseek.com/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cleanKey}`,
          },
          body: JSON.stringify({
            model: dsModel,
            messages: [{ role: 'user', content: '1' }],
            max_tokens: 5,
          }),
          signal: AbortSignal.timeout(10000),
        });

        if (fetchRes.ok) {
          return res.status(200).json({
            success: true,
            status: 'active',
            httpStatus: fetchRes.status,
            provider: 'deepseek',
            model: dsModel,
            checkedAt,
            message: `Hoạt động thực tế với DeepSeek (${dsModel}).`,
          });
        }
        const errJson = await fetchRes.json().catch(() => ({}));
        const rawMsg = errJson.error?.message || `HTTP ${fetchRes.status}`;
        const classified = classifyKeyHealthFailure(fetchRes.status, rawMsg, null, 'DeepSeek');
        return res.status(200).json({
          success: false,
          status: classified.status,
          httpStatus: classified.httpStatus,
          ...(classified.status === 'quota_exceeded'
            ? { retryAfterSeconds: parseRetryAfterSeconds(fetchRes, rawMsg) }
            : {}),
          provider: 'deepseek',
          model: dsModel,
          checkedAt,
          message: classified.message,
        });
      } catch (err) {
        const classified = classifyKeyHealthFailure(0, err?.message, err, 'DeepSeek');
        return res.status(200).json({
          success: false,
          status: classified.status,
          httpStatus: classified.httpStatus,
          provider: 'deepseek',
          model: dsModel,
          checkedAt,
          message: classified.message,
        });
      }
    }

    // Google Gemini / Vertex AI Express (AQ.*) — ALWAYS verifies with actual generateContent
    const vertexKey = isVertexExpressKey(cleanKey);
    const providerLabel = vertexKey ? 'Vertex AI Express' : 'Google Gemini';
    let candidateModels = model && isStableFlashGeminiModel(model)
      ? [model, ...FALLBACK_STABLE_FLASH_MODELS.filter((m) => m !== model)]
      : [...FALLBACK_STABLE_FLASH_MODELS];

    // Optionally discover models for standard AI Studio keys to order newest stable Flash first
    // NOTE: Never return active from ListModels alone — it does NOT verify generateContent quota!
    if (!vertexKey && !model) {
      try {
        const discovered = await discoverBestGeminiModels(cleanKey);
        if (discovered.length > 0) {
          candidateModels = discovered.slice(0, 3);
        }
      } catch (_) {}
    }

    const endpointModes = vertexKey ? [true, false] : [false];
    let lastFailure = null;
    let sawQuota = null;

    for (const useVertex of endpointModes) {
      if (Date.now() >= verifyDeadline) break;
      const modelsToTest = useVertex ? candidateModels.slice(0, 2) : candidateModels.slice(0, 2);
      for (const testModel of modelsToTest) {
        const remainingMs = verifyDeadline - Date.now();
        if (remainingMs < 1500) break;
        try {
          const reqInfo = buildGeminiGenerateRequest(cleanKey, testModel, useVertex);
          const fetchRes = await fetch(reqInfo.url, {
            method: 'POST',
            headers: reqInfo.headers,
            body: JSON.stringify({
              contents: [{ parts: [{ text: '1' }] }],
              generationConfig: buildGeminiGenerationConfig(testModel, {
                temperature: 0,
                maxOutputTokens: 4,
              }),
            }),
            signal: AbortSignal.timeout(Math.min(8000, remainingMs)),
          });

          if (fetchRes.ok) {
            const data = await fetchRes.json().catch(() => null);
            const hasCandidates = Array.isArray(data?.candidates) && data.candidates.length > 0;
            if (!hasCandidates && data?.error) {
              const rawMsg = data.error.message || 'Phản hồi không hợp lệ từ Gemini';
              lastFailure = {
                ...classifyKeyHealthFailure(fetchRes.status, rawMsg, null, providerLabel),
                model: testModel,
                endpointType: reqInfo.endpointType,
              };
              continue;
            }
            setCachedWorkingModel(cleanKey, testModel);
            return res.status(200).json({
              success: true,
              status: 'active',
              httpStatus: fetchRes.status,
              provider: 'gemini',
              endpointType: reqInfo.endpointType,
              model: testModel,
              checkedAt,
              message: `Hoạt động thực tế (${testModel}${useVertex ? ' • Vertex Express' : ''}).`,
            });
          }

          const errJson = await fetchRes.json().catch(() => ({}));
          const rawMsg = errJson.error?.message || `HTTP ${fetchRes.status}`;
          const classified = classifyKeyHealthFailure(fetchRes.status, rawMsg, null, providerLabel);
          const failureRecord = {
            ...classified,
            ...(classified.status === 'quota_exceeded'
              ? { retryAfterSeconds: parseRetryAfterSeconds(fetchRes, rawMsg) }
              : {}),
            model: testModel,
            endpointType: reqInfo.endpointType,
          };

          if (classified.status === 'quota_exceeded') {
            sawQuota = failureRecord;
            lastFailure = failureRecord;
            // Try next fallback model in case only one model hit quota
            continue;
          }

          lastFailure = failureRecord;
          if (classified.status === 'invalid') {
            // Stop testing more models on this endpoint; if AQ. key, will try fallback endpoint next
            break;
          }
        } catch (err) {
          lastFailure = {
            ...classifyKeyHealthFailure(0, scrubString(err?.message || ''), err, providerLabel),
            model: testModel,
            endpointType: useVertex ? 'vertex_express' : 'google_ai_studio',
          };
        }
      }
      // If we hit quota on Vertex Express, no need to test AI Studio endpoint
      if (sawQuota) break;
    }

    const finalFailure = sawQuota || lastFailure || {
      status: 'error',
      httpStatus: 0,
      message: `Không thể xác thực khóa ${providerLabel}.`,
    };

    return res.status(200).json({
      success: false,
      status: finalFailure.status,
      httpStatus: finalFailure.httpStatus,
      ...(finalFailure.retryAfterSeconds ? { retryAfterSeconds: finalFailure.retryAfterSeconds } : {}),
      provider: 'gemini',
      ...(finalFailure.endpointType ? { endpointType: finalFailure.endpointType } : {}),
      ...(finalFailure.model ? { model: finalFailure.model } : {}),
      checkedAt,
      message: finalFailure.message,
    });
  }

  // POST /ai/extract-image-text
  if (pathname === '/ai/extract-image-text' && req.method === 'POST') {
    const parsed = extractImageTextSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { imageDataUrl, apiKeys, apiKey } = parsed.data;
    const uniqueKeys = await resolveCandidateKeys(req, res, { apiKeys, apiKey }, auth);
    if (uniqueKeys === null) return;
    const geminiKeys = uniqueKeys.filter((k) => !k.startsWith('sk-'));
    if (geminiKeys.length === 0) {
      return sendAiFailure(
        res,
        'NO_KEY',
        'Chưa cấu hình Gemini API Key. Vui lòng cài đặt khóa API trong Cài đặt → API Key.'
      );
    }

    const dataUrlMatch = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
    if (!dataUrlMatch) {
      return sendError(res, 400, 'ValidationError', 'Định dạng ảnh không được hỗ trợ.');
    }
    const mimeType = dataUrlMatch[1];
    const base64Data = dataUrlMatch[2];

    const ocrPrompt =
      'Bạn là chuyên gia OCR văn bản chuyên nghiệp. Hãy trích xuất TOÀN BỘ nội dung chữ/văn bản xuất hiện trong hình ảnh một cách đầy đủ và chính xác 100%:\n- Nhận diện chính xác từng từ tiếng Việt có dấu, số hiệu, mã chứng từ (PO, SKU), ngày tháng, giờ giấc, tên riêng, email, số điện thoại.\n- Giữ nguyên trật tự trên-dưới, cấu trúc từng dòng, đoạn văn và các danh sách có đánh số.\n- Không tự ý tóm tắt, không sửa từ, không bỏ qua các dòng chữ nhỏ, chữ ký hay ghi chú ở cuối.\n- Nếu trong ảnh hoàn toàn không có bất kỳ ký tự chữ hay số nào, hãy trả về chính xác: [KHÔNG CÓ VĂN BẢN]\n- Chỉ trả về duy nhất nội dung văn bản thuần túy được trích xuất, tuyệt đối không thêm lời mở đầu hay giải thích.';

    const deadline = Date.now() + OVERALL_TIME_BUDGET_MS;
    let attempts = 0;
    let lastErr = null;
    let lastErrorCode = 'UPSTREAM_ERROR';
    const keyAttemptsMap = new Map();

    for (let kIdx = 0; kIdx < geminiKeys.length && attempts < MAX_AI_ATTEMPTS; kIdx++) {
      const k = geminiKeys[kIdx];
      const useVertex = isVertexExpressKey(k);
      const models = await discoverBestGeminiModels(k);
      for (const model of models) {
        if (attempts >= MAX_AI_ATTEMPTS) break;
        const remaining = deadline - Date.now();
        if (remaining <= 500) {
          lastErrorCode = 'TIMEOUT';
          lastErr = 'Quá thời gian chờ xử lý OCR';
          break;
        }
        attempts++;
        try {
          const reqInfo = buildGeminiGenerateRequest(k, model, useVertex);
          const fetchRes = await fetch(reqInfo.url, {
            method: 'POST',
            headers: reqInfo.headers,
            body: JSON.stringify({
              contents: [
                {
                  parts: [{ text: ocrPrompt }, { inlineData: { mimeType, data: base64Data } }],
                },
              ],
              generationConfig: buildGeminiGenerationConfig(model, {
                temperature: 0.1,
                maxOutputTokens: 4096,
              }),
            }),
            signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining)),
          });

          if (!fetchRes.ok) {
            const err = await fetchRes.json().catch(() => ({}));
            const msg = err.error?.message || `HTTP ${fetchRes.status}`;
            lastErr = msg;
            const classified = classifyKeyHealthFailure(fetchRes.status, msg, null, useVertex ? 'Vertex AI Express' : 'Google Gemini');
            lastErrorCode = classified.errorCode;
            keyAttemptsMap.set(kIdx, {
              keyIndex: kIdx,
              status: classified.status,
              httpStatus: classified.httpStatus,
              model,
              endpointType: reqInfo.endpointType,
              message: classified.message,
              ...(classified.status === 'quota_exceeded'
                ? { retryAfterSeconds: parseRetryAfterSeconds(fetchRes, msg) }
                : {}),
            });
            if (lastErrorCode === 'INVALID_KEY') break;
            continue;
          }

          const data = await fetchRes.json();
          const extracted = extractGeminiText(data);
          setCachedWorkingModel(k, model);
          keyAttemptsMap.set(kIdx, {
            keyIndex: kIdx,
            status: 'active',
            httpStatus: fetchRes.status,
            model,
            endpointType: reqInfo.endpointType,
            message: `Hoạt động thực tế (${model}${useVertex ? ' • Vertex Express' : ''}).`,
          });
          return res.status(200).json({
            success: true,
            text: extracted === '[KHÔNG CÓ VĂN BẢN]' ? '' : extracted,
            noText: !extracted || extracted === '[KHÔNG CÓ VĂN BẢN]',
            model,
            usedKeyIndex: kIdx,
            fallbackKeyUsed: kIdx > 0,
            keyAttempts: Array.from(keyAttemptsMap.values()),
          });
        } catch (err) {
          lastErr = err.message;
          const classified = classifyKeyHealthFailure(0, err.message, err, useVertex ? 'Vertex AI Express' : 'Google Gemini');
          lastErrorCode = classified.errorCode;
          keyAttemptsMap.set(kIdx, {
            keyIndex: kIdx,
            status: classified.status,
            httpStatus: classified.httpStatus,
            model,
            endpointType: useVertex ? 'vertex_express' : 'google_ai_studio',
            message: classified.message,
          });
        }
      }
      if (Date.now() >= deadline) break;
    }

    return sendAiFailure(
      res,
      lastErrorCode,
      `Không thể trích xuất nội dung: ${lastErr || 'Lỗi xử lý hình ảnh'}`,
      { keyAttempts: Array.from(keyAttemptsMap.values()) }
    );
  }

  // POST /ai/refine-ocr-lines
  if (pathname === '/ai/refine-ocr-lines' && req.method === 'POST') {
    const parsed = refineOcrLinesSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { lines, apiKeys, apiKey } = parsed.data;
    const uniqueKeys = await resolveCandidateKeys(req, res, { apiKeys, apiKey }, auth);
    if (uniqueKeys === null) return;
    const geminiKeys = uniqueKeys.filter((k) => !k.startsWith('sk-'));
    if (geminiKeys.length === 0) {
      return sendAiFailure(
        res,
        'NO_KEY',
        'Chưa cấu hình Gemini API Key để hiệu đính OCR.'
      );
    }

    const prompt = buildOcrRefinePrompt(lines);
    const deadline = Date.now() + OVERALL_TIME_BUDGET_MS;
    let attempts = 0;
    let lastErr = null;
    let lastErrorCode = 'UPSTREAM_ERROR';
    const keyAttemptsMap = new Map();

    for (let kIdx = 0; kIdx < geminiKeys.length && attempts < MAX_AI_ATTEMPTS; kIdx++) {
      const k = geminiKeys[kIdx];
      const useVertex = isVertexExpressKey(k);
      const models = await discoverBestGeminiModels(k);
      for (const model of models) {
        if (attempts >= MAX_AI_ATTEMPTS) break;
        const remaining = deadline - Date.now();
        if (remaining <= 500) {
          lastErrorCode = 'TIMEOUT';
          lastErr = 'Quá thời gian chờ hiệu đính OCR';
          break;
        }
        attempts++;
        try {
          const reqInfo = buildGeminiGenerateRequest(k, model, useVertex);
          const fetchRes = await fetch(reqInfo.url, {
            method: 'POST',
            headers: reqInfo.headers,
            body: JSON.stringify({
              systemInstruction: {
                parts: [{ text: OCR_REFINE_SYSTEM_INSTRUCTION }],
              },
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: buildGeminiGenerationConfig(model, {
                temperature: 0.1,
                maxOutputTokens: 4096,
                responseMimeType: 'application/json',
              }),
            }),
            signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining)),
          });

          if (!fetchRes.ok) {
            const err = await fetchRes.json().catch(() => ({}));
            const msg = err.error?.message || `HTTP ${fetchRes.status}`;
            lastErr = msg;
            const classified = classifyKeyHealthFailure(fetchRes.status, msg, null, useVertex ? 'Vertex AI Express' : 'Google Gemini');
            lastErrorCode = classified.errorCode;
            keyAttemptsMap.set(kIdx, {
              keyIndex: kIdx,
              status: classified.status,
              httpStatus: classified.httpStatus,
              model,
              endpointType: reqInfo.endpointType,
              message: classified.message,
              ...(classified.status === 'quota_exceeded'
                ? { retryAfterSeconds: parseRetryAfterSeconds(fetchRes, msg) }
                : {}),
            });
            if (lastErrorCode === 'INVALID_KEY') break;
            continue;
          }

          const data = await fetchRes.json();
          const rawText = extractGeminiText(data);
          const refinedLines = parseRefinedOcrJson(rawText, lines.length);
          if (!refinedLines) {
            lastErr = 'Số lượng dòng OCR sau hiệu đính không khớp với đầu vào';
            lastErrorCode = 'LENGTH_MISMATCH';
            continue;
          }

          setCachedWorkingModel(k, model);
          keyAttemptsMap.set(kIdx, {
            keyIndex: kIdx,
            status: 'active',
            httpStatus: fetchRes.status,
            model,
            endpointType: reqInfo.endpointType,
            message: `Hoạt động thực tế (${model}${useVertex ? ' • Vertex Express' : ''}).`,
          });
          return res.status(200).json({
            success: true,
            lines: refinedLines,
            model,
            usedKeyIndex: kIdx,
            fallbackKeyUsed: kIdx > 0,
            keyAttempts: Array.from(keyAttemptsMap.values()),
          });
        } catch (err) {
          lastErr = err.message;
          const classified = classifyKeyHealthFailure(0, err.message, err, useVertex ? 'Vertex AI Express' : 'Google Gemini');
          lastErrorCode = classified.errorCode;
          keyAttemptsMap.set(kIdx, {
            keyIndex: kIdx,
            status: classified.status,
            httpStatus: classified.httpStatus,
            model,
            endpointType: useVertex ? 'vertex_express' : 'google_ai_studio',
            message: classified.message,
          });
        }
      }
      if (Date.now() >= deadline) break;
    }

    return sendAiFailure(
      res,
      lastErrorCode,
      lastErr || 'Không thể hiệu đính các dòng OCR',
      { keyAttempts: Array.from(keyAttemptsMap.values()) }
    );
  }

  // POST /ai/writing-tool
  if (pathname === '/ai/writing-tool' && req.method === 'POST') {
    const parsed = writingToolSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { text, action = 'proofread', apiKeys, apiKey } = parsed.data;
    const uniqueKeys = await resolveCandidateKeys(req, res, { apiKeys, apiKey }, auth);
    if (uniqueKeys === null) return;
    if (uniqueKeys.length === 0) {
      return sendAiFailure(
        res,
        'NO_KEY',
        'Chưa cấu hình API Key. Vui lòng cài đặt khóa API.'
      );
    }

    const prompt = buildWritingPrompt(action, text);
    const deadline = Date.now() + OVERALL_TIME_BUDGET_MS;
    let attempts = 0;
    let lastErr = null;
    let lastErrorCode = 'UPSTREAM_ERROR';
    const keyAttemptsMap = new Map();

    for (let kIdx = 0; kIdx < uniqueKeys.length && attempts < MAX_AI_ATTEMPTS; kIdx++) {
      const k = uniqueKeys[kIdx];
      const remaining = deadline - Date.now();
      if (remaining <= 500) {
        lastErrorCode = 'TIMEOUT';
        lastErr = 'Quá thời gian chờ xử lý văn bản';
        break;
      }

      if (k.startsWith('sk-ant-')) {
        attempts++;
        try {
          const claudeModel = 'claude-3-5-haiku-20241022';
          const claudeRes = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': k,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({
              model: claudeModel,
              max_tokens: 2048,
              temperature: 0.2,
              system: SYSTEM_INSTRUCTION,
              messages: [{ role: 'user', content: prompt }],
            }),
            signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining)),
          });
          if (claudeRes.ok) {
            const data = await claudeRes.json();
            const result = data.content
              ?.filter((b) => b && b.type === 'text' && typeof b.text === 'string')
              .map((b) => b.text)
              .join('\n')
              .trim();
            if (result) {
              keyAttemptsMap.set(kIdx, {
                keyIndex: kIdx,
                status: 'active',
                httpStatus: claudeRes.status,
                model: claudeModel,
                message: `Hoạt động thực tế với Anthropic Claude (${claudeModel}).`,
              });
              return res.status(200).json({
                success: true,
                result,
                model: claudeModel,
                usedKeyIndex: kIdx,
                fallbackKeyUsed: kIdx > 0,
                keyAttempts: Array.from(keyAttemptsMap.values()),
              });
            }
          } else {
            const errJson = await claudeRes.json().catch(() => ({}));
            const msg = errJson.error?.message || `HTTP ${claudeRes.status}`;
            lastErr = msg;
            const classified = classifyKeyHealthFailure(claudeRes.status, msg, null, 'Anthropic Claude');
            lastErrorCode = classified.errorCode;
            keyAttemptsMap.set(kIdx, {
              keyIndex: kIdx,
              status: classified.status,
              httpStatus: classified.httpStatus,
              model: claudeModel,
              message: classified.message,
              ...(classified.status === 'quota_exceeded'
                ? { retryAfterSeconds: parseRetryAfterSeconds(claudeRes, msg) }
                : {}),
            });
          }
        } catch (err) {
          lastErr = err.message;
          const classified = classifyKeyHealthFailure(0, err.message, err, 'Anthropic Claude');
          lastErrorCode = classified.errorCode;
          keyAttemptsMap.set(kIdx, {
            keyIndex: kIdx,
            status: classified.status,
            httpStatus: classified.httpStatus,
            message: classified.message,
          });
        }
        continue;
      }

      if (k.startsWith('sk-proj-')) {
        attempts++;
        try {
          const oaiRes = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${k}`,
            },
            body: JSON.stringify({
              model: 'gpt-4o-mini',
              messages: [
                { role: 'system', content: SYSTEM_INSTRUCTION },
                { role: 'user', content: prompt },
              ],
              temperature: 0.2,
              max_tokens: 2048,
            }),
            signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining)),
          });
          if (oaiRes.ok) {
            const data = await oaiRes.json();
            const result = data.choices?.[0]?.message?.content?.trim();
            if (result) {
              keyAttemptsMap.set(kIdx, {
                keyIndex: kIdx,
                status: 'active',
                httpStatus: oaiRes.status,
                model: 'gpt-4o-mini',
                message: 'Hoạt động thực tế với OpenAI (gpt-4o-mini).',
              });
              return res.status(200).json({
                success: true,
                result,
                model: 'gpt-4o-mini',
                usedKeyIndex: kIdx,
                fallbackKeyUsed: kIdx > 0,
                keyAttempts: Array.from(keyAttemptsMap.values()),
              });
            }
          } else {
            const errJson = await oaiRes.json().catch(() => ({}));
            const msg = errJson.error?.message || `HTTP ${oaiRes.status}`;
            lastErr = msg;
            const classified = classifyKeyHealthFailure(oaiRes.status, msg, null, 'OpenAI');
            lastErrorCode = classified.errorCode;
            keyAttemptsMap.set(kIdx, {
              keyIndex: kIdx,
              status: classified.status,
              httpStatus: classified.httpStatus,
              model: 'gpt-4o-mini',
              message: classified.message,
              ...(classified.status === 'quota_exceeded'
                ? { retryAfterSeconds: parseRetryAfterSeconds(oaiRes, msg) }
                : {}),
            });
          }
        } catch (err) {
          lastErr = err.message;
          const classified = classifyKeyHealthFailure(0, err.message, err, 'OpenAI');
          lastErrorCode = classified.errorCode;
          keyAttemptsMap.set(kIdx, {
            keyIndex: kIdx,
            status: classified.status,
            httpStatus: classified.httpStatus,
            message: classified.message,
          });
        }
        continue;
      }

      if (k.startsWith('sk-')) {
        attempts++;
        try {
          const dsRes = await fetch('https://api.deepseek.com/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${k}`,
            },
            body: JSON.stringify({
              model: 'deepseek-chat',
              messages: [
                { role: 'system', content: SYSTEM_INSTRUCTION },
                { role: 'user', content: prompt },
              ],
              temperature: 0.2,
              max_tokens: 2048,
            }),
            signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining)),
          });
          if (dsRes.ok) {
            const data = await dsRes.json();
            const result = data.choices?.[0]?.message?.content?.trim();
            if (result) {
              keyAttemptsMap.set(kIdx, {
                keyIndex: kIdx,
                status: 'active',
                httpStatus: dsRes.status,
                model: 'deepseek-chat',
                message: 'Hoạt động thực tế với DeepSeek (deepseek-chat).',
              });
              return res.status(200).json({
                success: true,
                result,
                model: 'deepseek-chat',
                usedKeyIndex: kIdx,
                fallbackKeyUsed: kIdx > 0,
                keyAttempts: Array.from(keyAttemptsMap.values()),
              });
            }
          } else {
            const errJson = await dsRes.json().catch(() => ({}));
            const msg = errJson.error?.message || `HTTP ${dsRes.status}`;
            lastErr = msg;
            const classified = classifyKeyHealthFailure(dsRes.status, msg, null, 'DeepSeek');
            lastErrorCode = classified.errorCode;
            keyAttemptsMap.set(kIdx, {
              keyIndex: kIdx,
              status: classified.status,
              httpStatus: classified.httpStatus,
              model: 'deepseek-chat',
              message: classified.message,
              ...(classified.status === 'quota_exceeded'
                ? { retryAfterSeconds: parseRetryAfterSeconds(dsRes, msg) }
                : {}),
            });
          }
        } catch (err) {
          lastErr = err.message;
          const classified = classifyKeyHealthFailure(0, err.message, err, 'DeepSeek');
          lastErrorCode = classified.errorCode;
          keyAttemptsMap.set(kIdx, {
            keyIndex: kIdx,
            status: classified.status,
            httpStatus: classified.httpStatus,
            message: classified.message,
          });
        }
        continue;
      }

      const useVertex = isVertexExpressKey(k);
      const gModels = await discoverBestGeminiModels(k);
      for (const gm of gModels) {
        if (attempts >= MAX_AI_ATTEMPTS) break;
        const attemptRemaining = deadline - Date.now();
        if (attemptRemaining <= 500) {
          lastErrorCode = 'TIMEOUT';
          lastErr = 'Quá thời gian chờ xử lý văn bản';
          break;
        }
        attempts++;
        try {
          const reqInfo = buildGeminiGenerateRequest(k, gm, useVertex);
          const gRes = await fetch(reqInfo.url, {
            method: 'POST',
            headers: reqInfo.headers,
            body: JSON.stringify({
              systemInstruction: {
                parts: [{ text: SYSTEM_INSTRUCTION }],
              },
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: buildGeminiGenerationConfig(gm, {
                temperature: 0.2,
                maxOutputTokens: 2048,
              }),
            }),
            signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, attemptRemaining)),
          });
          if (gRes.ok) {
            const data = await gRes.json();
            const result = extractGeminiText(data);
            if (result) {
              setCachedWorkingModel(k, gm);
              keyAttemptsMap.set(kIdx, {
                keyIndex: kIdx,
                status: 'active',
                httpStatus: gRes.status,
                model: gm,
                endpointType: reqInfo.endpointType,
                message: `Hoạt động thực tế (${gm}${useVertex ? ' • Vertex Express' : ''}).`,
              });
              return res.status(200).json({
                success: true,
                result,
                model: gm,
                usedKeyIndex: kIdx,
                fallbackKeyUsed: kIdx > 0,
                keyAttempts: Array.from(keyAttemptsMap.values()),
              });
            }
            lastErr = 'Không nhận được nội dung từ Gemini';
            lastErrorCode = 'UPSTREAM_ERROR';
          } else {
            const errJson = await gRes.json().catch(() => ({}));
            const msg = errJson.error?.message || `HTTP ${gRes.status}`;
            lastErr = msg;
            const classified = classifyKeyHealthFailure(gRes.status, msg, null, useVertex ? 'Vertex AI Express' : 'Google Gemini');
            lastErrorCode = classified.errorCode;
            keyAttemptsMap.set(kIdx, {
              keyIndex: kIdx,
              status: classified.status,
              httpStatus: classified.httpStatus,
              model: gm,
              endpointType: reqInfo.endpointType,
              message: classified.message,
              ...(classified.status === 'quota_exceeded'
                ? { retryAfterSeconds: parseRetryAfterSeconds(gRes, msg) }
                : {}),
            });
            if (lastErrorCode === 'INVALID_KEY') break;
          }
        } catch (err) {
          lastErr = err.message;
          const classified = classifyKeyHealthFailure(0, err.message, err, useVertex ? 'Vertex AI Express' : 'Google Gemini');
          lastErrorCode = classified.errorCode;
          keyAttemptsMap.set(kIdx, {
            keyIndex: kIdx,
            status: classified.status,
            httpStatus: classified.httpStatus,
            model: gm,
            endpointType: useVertex ? 'vertex_express' : 'google_ai_studio',
            message: classified.message,
          });
        }
      }
      if (Date.now() >= deadline) break;
    }

    return sendAiFailure(res, lastErrorCode, lastErr || 'Lỗi xử lý văn bản', {
      keyAttempts: Array.from(keyAttemptsMap.values()),
    });
  }

  // POST /ai/chat
  if (pathname === '/ai/chat' && req.method === 'POST') {
    const parsed = chatSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { message, conversationId, apiKeys, apiKey } = parsed.data;
    const uniqueKeys = await resolveCandidateKeys(req, res, { apiKeys, apiKey }, auth);
    if (uniqueKeys === null) return;
    const geminiKeys = uniqueKeys.filter(
      (k) => k.startsWith('AIzaSy') || k.startsWith('AQ.') || (!k.startsWith('sk-') && k.length >= 20)
    );

    if (geminiKeys.length === 0) {
      return res.status(200).json({
        success: true,
        response:
          '⚠️ **Chưa cấu hình Gemini API Key**\n\nĐể kích hoạt Trợ lý AI Copilot phân tích dữ liệu tự động, vui lòng vào mục **Cài đặt hệ thống** (/settings) và nhập Gemini API Key của bạn.',
      });
    }

    const deadline = Date.now() + OVERALL_TIME_BUDGET_MS;
    let attempts = 0;
    let lastErr = null;
    let lastErrorCode = 'UPSTREAM_ERROR';

    for (let kIdx = 0; kIdx < geminiKeys.length && attempts < MAX_AI_ATTEMPTS; kIdx++) {
      const validKey = geminiKeys[kIdx];
      const useVertex = isVertexExpressKey(validKey);
      const chatModels = await discoverBestGeminiModels(validKey);
      for (const chatModel of chatModels) {
        if (attempts >= MAX_AI_ATTEMPTS) break;
        const remaining = deadline - Date.now();
        if (remaining <= 500) {
          lastErrorCode = 'TIMEOUT';
          lastErr = 'Quá thời gian chờ phản hồi từ AI Copilot';
          break;
        }
        attempts++;
        try {
          const reqInfo = buildGeminiGenerateRequest(validKey, chatModel, useVertex);
          const chatRes = await fetch(reqInfo.url, {
            method: 'POST',
            headers: reqInfo.headers,
            body: JSON.stringify({
              contents: [{ parts: [{ text: message }] }],
              systemInstruction: {
                parts: [
                  {
                    text: 'Bạn là Trợ lý AI Cấp cao chuyên trách Thu mua & Merchandising cho Farmers Market (Việt Nam). Hãy trả lời súc tích, chuyên nghiệp bằng tiếng Việt.',
                  },
                ],
              },
              generationConfig: buildGeminiGenerationConfig(chatModel, {
                temperature: 0.3,
                maxOutputTokens: 2048,
              }),
            }),
            signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining)),
          });
          if (chatRes.ok) {
            const chatData = await chatRes.json();
            const replyText = extractGeminiText(chatData) || 'Không có phản hồi.';
            setCachedWorkingModel(validKey, chatModel);
            return res.status(200).json({
              success: true,
              response: replyText,
              model: chatModel,
              conversationId: conversationId || `conv_${Date.now()}`,
            });
          } else {
            const errJson = await chatRes.json().catch(() => ({}));
            const msg = errJson.error?.message || `HTTP ${chatRes.status}`;
            lastErr = msg;
            lastErrorCode = classifyAiError(chatRes.status, msg);
            if (lastErrorCode === 'INVALID_KEY') break;
          }
        } catch (err) {
          lastErr = err.message;
          lastErrorCode = classifyAiError(0, err.message, err);
        }
      }
      if (Date.now() >= deadline) break;
    }

    return sendAiFailure(
      res,
      lastErrorCode,
      lastErr || 'Không thể kết nối đến Gemini AI với các mô hình hiện có.'
    );
  }

  return sendError(res, 404, 'NotFound', `Endpoint ${pathname} không tồn tại`);
}

module.exports = {
  handleAiRoute,
  isStableFlashGeminiModel,
  sortGeminiModelsNewestFirst,
  extractGeminiText,
  buildGeminiGenerationConfig,
};
