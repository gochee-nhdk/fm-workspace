import crypto from 'node:crypto';
import { z } from 'zod';
import { sendError, parseZodError, checkRateLimit, sanitizeHeaderValue, prepareVercelRequest, isHostedEnvironment, DEFAULT_MAX_BODY_BYTES, IMAGE_OCR_MAX_BODY_BYTES } from '../_lib/http.js';
import {
  SYSTEM_INSTRUCTION,
  buildWritingPrompt,
  OCR_REFINE_SYSTEM_INSTRUCTION,
  buildOcrRefinePrompt,
} from '../_lib/writingPrompts.js';

function hashToken(value) {
  return crypto.createHash('sha256').update(String(value || '').trim()).digest('hex');
}

function isSafeApiKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && !trimmed.includes('••••') && !/[\s\x00-\x1f\x7f]/.test(trimmed);
}

function redactSecrets(text) {
  return String(text || '')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/sk-[a-zA-Z0-9_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/AQ\.[a-zA-Z0-9_-]{10,}/g, '[REDACTED_KEY]');
}

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/heic',
  'image/heif',
]);

function parseSafeImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const marker = ';base64,';
  const markerIdx = dataUrl.indexOf(marker);
  if (markerIdx === -1 || markerIdx > 64) return null;
  const mimeType = dataUrl.slice(5, markerIdx).toLowerCase().trim();
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) return null;
  const base64Data = dataUrl.slice(markerIdx + marker.length).trim();
  if (!base64Data || !/^[A-Za-z0-9+/=\s]+$/.test(base64Data.slice(0, 256))) return null;
  return { mimeType, base64Data };
}

function getGeminiGenerateContentEndpoints(apiKey) {
  if (isVertexExpressKey(apiKey)) {
    return [
      (m) => `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`,
      (m) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
    ];
  }
  return [
    (m) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
  ];
}

function isVertexExpressKey(apiKey) {
  return typeof apiKey === 'string' && apiKey.trim().startsWith('AQ.');
}

const serverModelCache = new Map();
const workingModelCache = new Map();
const MAX_MODEL_CACHE_SIZE = 100;
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
const PER_ATTEMPT_TIMEOUT_MS = 12000;
const OVERALL_TIME_BUDGET_MS = 20000;
const MAX_AI_ATTEMPTS = 3;
const SAFE_MODEL_NAME_RE = /^[a-zA-Z0-9._-]{1,120}$/;

const conversationInteractionsCache = new Map();
const MAX_INTERACTIONS_CACHE_SIZE = 200;
const INTERACTIONS_TTL_MS = 6 * 60 * 60 * 1000;

const FALLBACK_STABLE_FLASH_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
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
  imageDataUrl: z.string().min(20, 'Dữ liệu ảnh không hợp lệ').max(4 * 1024 * 1024),
  apiKeys: z.array(z.string().max(500)).max(20).optional(),
  apiKey: z.string().max(500).optional(),
});

const chatSchema = z.object({
  message: z.string().min(1, 'Tin nhắn không được để trống').max(50000),
  conversationId: z.string().max(120).optional(),
  previousInteractionId: z.string().max(200).optional(),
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
  const isGen4Fast = /^gemini-4(?:\.\d+)?-(?:hydrogen|neon|carbon)(?:-|$)/.test(lower);
  if (!isGen4Fast && !lower.includes('flash')) return false;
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

    const getGen4Rank = (name) => {
      const l = (name || '').toLowerCase();
      if (l.includes('hydrogen')) return 0;
      if (l.includes('neon')) return 1;
      if (l.includes('carbon')) return 2;
      return 3;
    };
    if (vA >= 4 && vB >= 4) {
      const rA = getGen4Rank(a);
      const rB = getGen4Rank(b);
      if (rA !== rB) return rA - rB;
    }

    const aIsLite = (a || '').toLowerCase().includes('lite') ? 1 : 0;
    const bIsLite = (b || '').toLowerCase().includes('lite') ? 1 : 0;
    if (aIsLite !== bIsLite) return aIsLite - bIsLite;

    const aIsCanonical = /^gemini-\d+(?:\.\d+)?-(?:hydrogen|neon|carbon|flash(?:-lite)?)$/i.test(a) ? 0 : 1;
    const bIsCanonical = /^gemini-\d+(?:\.\d+)?-(?:hydrogen|neon|carbon|flash(?:-lite)?)$/i.test(b) ? 0 : 1;
    if (aIsCanonical !== bIsCanonical) return aIsCanonical - bIsCanonical;

    return (a || '').localeCompare(b || '');
  });
}

function buildGeminiGenerationConfig(model, options = {}) {
  const { temperature = 0.2, maxOutputTokens = 2048, responseMimeType, thinkingLevel = 'low' } = options;
  const isGen4Or35 = /^gemini-(?:4|3\.5)/i.test(model || '');
  const is25 = /^gemini-2\.5/i.test(model || '');
  if (isGen4Or35) {
    const effectiveTokens =
      maxOutputTokens && maxOutputTokens <= 16
        ? maxOutputTokens
        : Math.max(maxOutputTokens || 2048, 4096);
    return {
      maxOutputTokens: effectiveTokens,
      ...(responseMimeType ? { responseMimeType } : {}),
      thinkingConfig: { thinkingLevel },
    };
  }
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

function classifyAiError(status, message, err) {
  const msg = String(message || err?.message || '');
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || /timeout|timed out|aborted/i.test(msg)) {
    return 'TIMEOUT';
  }
  if (status === 429 || /429|quota|rate.?limit|resource_exhausted|exhausted/i.test(msg)) {
    return 'QUOTA';
  }
  if (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|key not valid|PERMISSION_DENIED|invalid.?api.?key|unauthorized/i.test(msg)
  ) {
    return 'INVALID_KEY';
  }
  return 'UPSTREAM_ERROR';
}

function sendAiFailure(res, errorCode, message) {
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
    message: redactSecrets(message || 'Lỗi xử lý AI'),
  });
}

async function discoverBestGeminiModels(apiKey) {
  if (!apiKey || apiKey.includes('••••')) {
    return [...FALLBACK_STABLE_FLASH_MODELS];
  }
  const cleanKey = apiKey.trim();
  const workingModel = getCachedWorkingModel(cleanKey);
  if (isVertexExpressKey(cleanKey)) {
    const fallback = [...FALLBACK_STABLE_FLASH_MODELS];
    return workingModel
      ? [workingModel, ...fallback.filter((m) => m !== workingModel)]
      : fallback;
  }
  const cacheKey = hashToken(cleanKey);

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
      signal: AbortSignal.timeout(6000),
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

async function resolveCandidateKeys(_req, { apiKeys, apiKey }) {
  const raw = [
    ...(Array.isArray(apiKeys) ? apiKeys : []),
    apiKey,
  ];
  return Array.from(
    new Set(
      raw
        .filter(isSafeApiKey)
        .map((k) => k.trim())
    )
  );
}

async function handleAiRoute(req, res, pathname) {
  if (!checkRateLimit(req, res, 'ai:proxy', { max: 60, windowMs: 5 * 60 * 1000 })) {
    return;
  }

  // POST /ai/verify-key
  if (pathname === '/ai/verify-key' && req.method === 'POST') {
    const parsed = verifyKeySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const key = parsed.data.apiKey;
    if (!isSafeApiKey(key)) {
      return sendError(res, 400, 'ValidationError', 'API key không hợp lệ hoặc chứa ký tự không được phép');
    }

    const cleanKey = key.trim();
    const cleanProvider = (parsed.data.provider || '').toLowerCase().trim();
    const model =
      parsed.data.model && SAFE_MODEL_NAME_RE.test(parsed.data.model)
        ? parsed.data.model
        : undefined;

    // Anthropic Claude (check sk-ant- before generic sk-)
    if (cleanProvider === 'claude' || cleanProvider === 'anthropic' || (!cleanProvider && cleanKey.startsWith('sk-ant-'))) {
      try {
        const claudeModel = model || 'claude-3-5-haiku-20241022';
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
            messages: [{ role: 'user', content: 'Ping' }],
          }),
          signal: AbortSignal.timeout(10000),
        });

        if (fetchRes.ok) {
          return res.status(200).json({
            success: true,
            provider: 'claude',
            model: claudeModel,
            message: `Khóa API Anthropic Claude hoạt động chính xác! (Model: ${claudeModel})`,
          });
        }
        if (fetchRes.status === 429) {
          return res.status(200).json({
            success: false,
            status: 'quota_exceeded',
            provider: 'claude',
            model: claudeModel,
            message: 'Hết hạn mức Anthropic Claude (429) — Sẵn sàng chuyển dự phòng.',
          });
        }
        const errJson = await fetchRes.json().catch(() => ({}));
        return res.status(400).json({
          success: false,
          provider: 'claude',
          message: redactSecrets(errJson.error?.message || `Xác thực Claude thất bại (Mã lỗi ${fetchRes.status})`),
        });
      } catch (_) {
        return res.status(400).json({
          success: false,
          provider: 'claude',
          message: 'Không thể kết nối tới máy chủ Anthropic.',
        });
      }
    }

    // OpenAI (check sk-proj-, sk-svcacct-, sk-admin- before generic sk-)
    const isOpenAiKeyPrefix =
      cleanKey.startsWith('sk-proj-') ||
      cleanKey.startsWith('sk-svcacct-') ||
      cleanKey.startsWith('sk-admin-') ||
      /^sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}$/.test(cleanKey);
    if (cleanProvider === 'openai' || (!cleanProvider && isOpenAiKeyPrefix)) {
      try {
        const oaiModel = model || 'gpt-4o-mini';
        const fetchRes = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cleanKey}`,
          },
          body: JSON.stringify({
            model: oaiModel,
            messages: [{ role: 'user', content: 'Ping' }],
            max_tokens: 5,
          }),
          signal: AbortSignal.timeout(10000),
        });

        if (fetchRes.ok) {
          return res.status(200).json({
            success: true,
            provider: 'openai',
            model: oaiModel,
            message: `Khóa API OpenAI hoạt động chính xác! (Model: ${oaiModel})`,
          });
        }
        if (fetchRes.status === 429) {
          return res.status(200).json({
            success: false,
            status: 'quota_exceeded',
            provider: 'openai',
            model: oaiModel,
            message: 'Hết hạn mức OpenAI (429) — Sẵn sàng chuyển dự phòng.',
          });
        }
        const errJson = await fetchRes.json().catch(() => ({}));
        return res.status(400).json({
          success: false,
          provider: 'openai',
          message: redactSecrets(errJson.error?.message || `Xác thực OpenAI thất bại (Mã lỗi ${fetchRes.status})`),
        });
      } catch (_) {
        return res.status(400).json({
          success: false,
          provider: 'openai',
          message: 'Không thể kết nối tới máy chủ OpenAI.',
        });
      }
    }

    // DeepSeek
    if (
      cleanProvider === 'deepseek' ||
      (!cleanProvider && (cleanKey.startsWith('sk-') || /^[a-f0-9]{32}$/i.test(cleanKey)))
    ) {
      try {
        const dsModel = model || 'deepseek-chat';
        const fetchRes = await fetch('https://api.deepseek.com/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cleanKey}`,
          },
          body: JSON.stringify({
            model: dsModel,
            messages: [{ role: 'user', content: 'Ping' }],
            max_tokens: 5,
          }),
          signal: AbortSignal.timeout(10000),
        });

        if (fetchRes.ok) {
          return res.status(200).json({
            success: true,
            provider: 'deepseek',
            model: dsModel,
            message: `Khóa API DeepSeek hoạt động chính xác! (Model: ${dsModel})`,
          });
        }
        if (fetchRes.status === 429) {
          return res.status(200).json({
            success: false,
            status: 'quota_exceeded',
            provider: 'deepseek',
            model: dsModel,
            message: 'Hết hạn mức DeepSeek (429) — Sẵn sàng chuyển dự phòng.',
          });
        }
        const errJson = await fetchRes.json().catch(() => ({}));
        return res.status(400).json({
          success: false,
          provider: 'deepseek',
          message: redactSecrets(errJson.error?.message || `Xác thực DeepSeek thất bại (Mã lỗi ${fetchRes.status})`),
        });
      } catch (_) {
        return res.status(400).json({
          success: false,
          provider: 'deepseek',
          message: 'Không thể kết nối tới máy chủ DeepSeek.',
        });
      }
    }

    // Google Gemini / Vertex AI Express (AQ.*) — ALWAYS verifies real quota with 1-token generateContent
    const startedAt = Date.now();
    try {
      let candidateModels = [...FALLBACK_STABLE_FLASH_MODELS];

      // Step 1: Discover models (skip ListModels for AQ. Vertex Express keys)
      if (!isVertexExpressKey(cleanKey)) {
        try {
          const listRes = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
            headers: { 'x-goog-api-key': cleanKey },
            signal: AbortSignal.timeout(8000),
          });
          if (listRes.ok) {
            const data = await listRes.json();
            const models = (data.models || [])
              .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
              .map((m) => (m.name || '').replace(/^models\//, ''))
              .filter(isStableFlashGeminiModel);
            if (models.length > 0) {
              candidateModels = sortGeminiModelsNewestFirst(models).slice(0, 3);
            }
          } else if (listRes.status === 429) {
            return res.status(200).json({
              success: false,
              status: 'quota_exceeded',
              provider: 'gemini',
              latencyMs: Date.now() - startedAt,
              message: 'Hết hạn mức yêu cầu (Quota 429) — Hệ thống sẽ tự động chuyển khóa dự phòng.',
            });
          } else {
            const errJson = await listRes.json().catch(() => ({}));
            const errMsg = errJson.error?.message || `Mã lỗi ${listRes.status}`;
            if (listRes.status === 401 || listRes.status === 403 || /API_KEY_INVALID|key not valid|PERMISSION_DENIED/i.test(errMsg)) {
              return res.status(400).json({
                success: false,
                status: 'invalid',
                provider: 'gemini',
                latencyMs: Date.now() - startedAt,
                message: 'Khóa API không hợp lệ hoặc đã bị vô hiệu hóa trên Google AI Studio.',
              });
            }
          }
        } catch (_) {
          // Proceed to direct inference probe
        }
      }

      // Step 2: Real 1-token inference probe to verify live quota (catches 429 even when ListModels returns 200)
      const endpointsToTry = isVertexExpressKey(cleanKey)
        ? [
            (m) => ({
              url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`,
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
            }),
            (m) => ({
              url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
            }),
          ]
        : [
            (m) => ({
              url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
            }),
          ];

      let sawQuota = false;
      let sawInvalid = false;
      let sawNetworkError = false;
      let lastErrMsg = '';

      for (const buildTarget of endpointsToTry) {
        for (const pingModel of candidateModels.slice(0, 2)) {
          try {
            const target = buildTarget(pingModel);
            const fetchRes = await fetch(target.url, {
              method: 'POST',
              headers: target.headers,
              body: JSON.stringify({
                contents: [{ parts: [{ text: 'OK' }] }],
                generationConfig: buildGeminiGenerationConfig(pingModel, { maxOutputTokens: 1 }),
              }),
              signal: AbortSignal.timeout(9000),
            });

            if (fetchRes.ok) {
              setCachedWorkingModel(cleanKey, pingModel);
              const latencyMs = Date.now() - startedAt;
              return res.status(200).json({
                success: true,
                status: 'active',
                provider: 'gemini',
                model: pingModel,
                latencyMs,
                message: `Khóa hoạt động thực tế (${pingModel} • ${latencyMs}ms)`,
              });
            }

            if (fetchRes.status === 429) {
              sawQuota = true;
              lastErrMsg = 'Hết hạn mức yêu cầu (Quota 429) — Hệ thống sẽ tự động dùng khóa dự phòng.';
              continue;
            }

            const errJson = await fetchRes.json().catch(() => ({}));
            const errMsg = errJson.error?.message || `Mã lỗi ${fetchRes.status}`;
            lastErrMsg = errMsg;

            if (
              fetchRes.status === 401 ||
              fetchRes.status === 403 ||
              /API_KEY_INVALID|key not valid|PERMISSION_DENIED/i.test(errMsg)
            ) {
              sawInvalid = true;
              break; // Try next endpoint if AQ. key
            }
          } catch (probeErr) {
            sawNetworkError = true;
            lastErrMsg = probeErr?.message || 'Timeout kết nối tới Google Gemini';
          }
        }
      }

      const latencyMs = Date.now() - startedAt;
      if (sawQuota) {
        return res.status(200).json({
          success: false,
          status: 'quota_exceeded',
          provider: 'gemini',
          latencyMs,
          message: redactSecrets(lastErrMsg),
        });
      }
      if (sawInvalid) {
        return res.status(400).json({
          success: false,
          status: 'invalid',
          provider: 'gemini',
          latencyMs,
          message: 'Khóa API không hợp lệ hoặc đã bị vô hiệu hóa trên Google AI Studio.',
        });
      }
      if (sawNetworkError) {
        return res.status(503).json({
          success: false,
          status: 'network_error',
          provider: 'gemini',
          latencyMs,
          message: 'Không thể kết nối tới máy chủ Google Gemini (lỗi mạng hoặc quá thời gian).',
        });
      }
      return res.status(400).json({
        success: false,
        status: 'invalid',
        provider: 'gemini',
        latencyMs,
        message: redactSecrets(`Xác thực API Key Gemini thất bại: ${lastErrMsg || 'Lỗi không xác định'}`),
      });
    } catch (_) {
      return res.status(503).json({
        success: false,
        status: 'network_error',
        provider: 'gemini',
        latencyMs: Date.now() - startedAt,
        message: 'Không thể kết nối tới máy chủ Google Gemini.',
      });
    }
  }

  // POST /ai/extract-image-text
  if (pathname === '/ai/extract-image-text' && req.method === 'POST') {
    const parsed = extractImageTextSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { imageDataUrl, apiKeys, apiKey } = parsed.data;
    const uniqueKeys = await resolveCandidateKeys(req, { apiKeys, apiKey });
    const geminiKeys = uniqueKeys.filter((k) => !k.startsWith('sk-'));
    if (geminiKeys.length === 0) {
      return sendAiFailure(
        res,
        'NO_KEY',
        'Chưa cấu hình Gemini API Key. Vui lòng cài đặt khóa API trong Cài đặt → API Key.'
      );
    }

    const parsedImage = parseSafeImageDataUrl(imageDataUrl);
    if (!parsedImage) {
      return sendError(res, 400, 'ValidationError', 'Định dạng ảnh không được hỗ trợ.');
    }
    const { mimeType, base64Data } = parsedImage;

    const ocrPrompt =
      'Bạn là chuyên gia OCR văn bản chuyên nghiệp. Hãy trích xuất TOÀN BỘ nội dung chữ/văn bản xuất hiện trong hình ảnh một cách đầy đủ và chính xác 100%:\n- Nhận diện chính xác từng từ tiếng Việt có dấu, số hiệu, mã chứng từ (PO, SKU), ngày tháng, giờ giấc, tên riêng, email, số điện thoại.\n- Giữ nguyên trật tự trên-dưới, cấu trúc từng dòng, đoạn văn và các danh sách có đánh số.\n- Không tự ý tóm tắt, không sửa từ, không bỏ qua các dòng chữ nhỏ, chữ ký hay ghi chú ở cuối.\n- Nếu trong ảnh hoàn toàn không có bất kỳ ký tự chữ hay số nào, hãy trả về chính xác: [KHÔNG CÓ VĂN BẢN]\n- Chỉ trả về duy nhất nội dung văn bản thuần túy được trích xuất, tuyệt đối không thêm lời mở đầu hay giải thích.';

    const deadline = Date.now() + OVERALL_TIME_BUDGET_MS;
    let attempts = 0;
    let lastErr = null;
    let lastErrorCode = 'UPSTREAM_ERROR';

    for (let kIdx = 0; kIdx < geminiKeys.length && attempts < MAX_AI_ATTEMPTS; kIdx++) {
      const k = geminiKeys[kIdx];
      const models = await discoverBestGeminiModels(k);
      const endpointsToTry = getGeminiGenerateContentEndpoints(k);
      for (const buildUrl of endpointsToTry) {
        if (attempts >= MAX_AI_ATTEMPTS || Date.now() >= deadline) break;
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
            const url = buildUrl(model);
            const fetchRes = await fetch(url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': k,
              },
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
              lastErrorCode = classifyAiError(fetchRes.status, msg);
              if (lastErrorCode === 'INVALID_KEY') break; // Try next endpoint (for AQ. fallback) or next key
              continue;
            }

            const data = await fetchRes.json();
            const extracted = extractGeminiText(data);
            setCachedWorkingModel(k, model);
            return res.status(200).json({
              success: true,
              text: extracted === '[KHÔNG CÓ VĂN BẢN]' ? '' : extracted,
              noText: !extracted || extracted === '[KHÔNG CÓ VĂN BẢN]',
              model,
              usedKeyIndex: kIdx,
              fallbackKeyUsed: kIdx > 0,
            });
          } catch (err) {
            lastErr = err.message;
            lastErrorCode = classifyAiError(0, err.message, err);
          }
        }
      }
      if (Date.now() >= deadline) break;
    }

    return sendAiFailure(
      res,
      lastErrorCode,
      `Không thể trích xuất nội dung: ${lastErr || 'Lỗi xử lý hình ảnh'}`
    );
  }

  // POST /ai/refine-ocr-lines
  if (pathname === '/ai/refine-ocr-lines' && req.method === 'POST') {
    const parsed = refineOcrLinesSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { lines, apiKeys, apiKey } = parsed.data;
    const uniqueKeys = await resolveCandidateKeys(req, { apiKeys, apiKey });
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

    for (let kIdx = 0; kIdx < geminiKeys.length && attempts < MAX_AI_ATTEMPTS; kIdx++) {
      const k = geminiKeys[kIdx];
      const models = await discoverBestGeminiModels(k);
      const endpointsToTry = getGeminiGenerateContentEndpoints(k);
      for (const buildUrl of endpointsToTry) {
        if (attempts >= MAX_AI_ATTEMPTS || Date.now() >= deadline) break;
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
            const url = buildUrl(model);
            const fetchRes = await fetch(url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': k,
              },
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
              lastErrorCode = classifyAiError(fetchRes.status, msg);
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
            return res.status(200).json({
              success: true,
              lines: refinedLines,
              model,
              usedKeyIndex: kIdx,
              fallbackKeyUsed: kIdx > 0,
            });
          } catch (err) {
            lastErr = err.message;
            lastErrorCode = classifyAiError(0, err.message, err);
          }
        }
      }
      if (Date.now() >= deadline) break;
    }

    return sendAiFailure(
      res,
      lastErrorCode,
      lastErr || 'Không thể hiệu đính các dòng OCR'
    );
  }

  // POST /ai/writing-tool
  if (pathname === '/ai/writing-tool' && req.method === 'POST') {
    const parsed = writingToolSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { text, action = 'proofread', apiKeys, apiKey } = parsed.data;
    const uniqueKeys = await resolveCandidateKeys(req, { apiKeys, apiKey });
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
              return res.status(200).json({
                success: true,
                result,
                model: claudeModel,
                usedKeyIndex: kIdx,
                fallbackKeyUsed: kIdx > 0,
              });
            }
          } else {
            const errJson = await claudeRes.json().catch(() => ({}));
            const msg = errJson.error?.message || `HTTP ${claudeRes.status}`;
            lastErr = msg;
            lastErrorCode = classifyAiError(claudeRes.status, msg);
          }
        } catch (err) {
          lastErr = err.message;
          lastErrorCode = classifyAiError(0, err.message, err);
        }
        continue;
      }

      if (
        k.startsWith('sk-proj-') ||
        k.startsWith('sk-svcacct-') ||
        k.startsWith('sk-admin-') ||
        /^sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}$/.test(k)
      ) {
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
              return res.status(200).json({
                success: true,
                result,
                model: 'gpt-4o-mini',
                usedKeyIndex: kIdx,
                fallbackKeyUsed: kIdx > 0,
              });
            }
          } else {
            const errJson = await oaiRes.json().catch(() => ({}));
            const msg = errJson.error?.message || `HTTP ${oaiRes.status}`;
            lastErr = msg;
            lastErrorCode = classifyAiError(oaiRes.status, msg);
          }
        } catch (err) {
          lastErr = err.message;
          lastErrorCode = classifyAiError(0, err.message, err);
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
              return res.status(200).json({
                success: true,
                result,
                model: 'deepseek-chat',
                usedKeyIndex: kIdx,
                fallbackKeyUsed: kIdx > 0,
              });
            }
          } else {
            const errJson = await dsRes.json().catch(() => ({}));
            const msg = errJson.error?.message || `HTTP ${dsRes.status}`;
            lastErr = msg;
            lastErrorCode = classifyAiError(dsRes.status, msg);
          }
        } catch (err) {
          lastErr = err.message;
          lastErrorCode = classifyAiError(0, err.message, err);
        }
        continue;
      }

      const gModels = await discoverBestGeminiModels(k);
      const endpointsToTry = getGeminiGenerateContentEndpoints(k);
      for (const buildUrl of endpointsToTry) {
        if (attempts >= MAX_AI_ATTEMPTS || Date.now() >= deadline) break;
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
            const gRes = await fetch(buildUrl(gm), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': k,
              },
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
                return res.status(200).json({
                  success: true,
                  result,
                  model: gm,
                  usedKeyIndex: kIdx,
                  fallbackKeyUsed: kIdx > 0,
                });
              }
              lastErr = 'Không nhận được nội dung từ Gemini';
              lastErrorCode = 'UPSTREAM_ERROR';
            } else {
              const errJson = await gRes.json().catch(() => ({}));
              const msg = errJson.error?.message || `HTTP ${gRes.status}`;
              lastErr = msg;
              lastErrorCode = classifyAiError(gRes.status, msg);
              if (lastErrorCode === 'INVALID_KEY') break;
            }
          } catch (err) {
            lastErr = err.message;
            lastErrorCode = classifyAiError(0, err.message, err);
          }
        }
      }
      if (Date.now() >= deadline) break;
    }

    return sendAiFailure(res, lastErrorCode, lastErr || 'Lỗi xử lý văn bản');
  }

  // POST /ai/chat
  if (pathname === '/ai/chat' && req.method === 'POST') {
    const parsed = chatSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { message, conversationId, previousInteractionId, apiKeys, apiKey } = parsed.data;
    const convId = conversationId || `conv_${crypto.randomUUID()}`;
    const uniqueKeys = await resolveCandidateKeys(req, { apiKeys, apiKey });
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
      const convCacheKey = `${hashToken(validKey)}:${convId}`;
      const cachedConv = conversationInteractionsCache.get(convCacheKey);
      const activePrevInteractionId =
        previousInteractionId ||
        (cachedConv && Date.now() - cachedConv.timestamp < INTERACTIONS_TTL_MS ? cachedConv.interactionId : undefined);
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
          const systemPrompt =
            'Bạn là Trợ lý AI Cấp cao chuyên trách Thu mua & Merchandising cho Farmers Market (Việt Nam). Hãy trả lời súc tích, chuyên nghiệp bằng tiếng Việt.';

          if (!isVertexExpressKey(validKey) && /^gemini-(?:4|3\.5|2\.5)/i.test(chatModel)) {
            try {
              const interRes = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-goog-api-key': validKey,
                },
                body: JSON.stringify({
                  model: chatModel,
                  input: message,
                  system_instruction: systemPrompt,
                  ...(activePrevInteractionId ? { previous_interaction_id: activePrevInteractionId } : {}),
                  generation_config: {
                    thinking_level: 'low',
                    max_output_tokens: 4096,
                  },
                }),
                signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining)),
              });
              if (interRes.ok) {
                const interData = await interRes.json();
                const outputs = Array.isArray(interData?.outputs) ? interData.outputs : [];
                let replyText = outputs
                  .filter((o) => o && (o.type === 'text' || typeof o.text === 'string'))
                  .map((o) => o.text || '')
                  .join('')
                  .trim();
                if (!replyText && Array.isArray(interData?.steps)) {
                  const stepParts = [];
                  for (const step of interData.steps) {
                    const stepOutputs = Array.isArray(step?.outputs) ? step.outputs : [];
                    for (const o of stepOutputs) {
                      if (o && typeof o.text === 'string') stepParts.push(o.text);
                    }
                  }
                  replyText = stepParts.join('').trim();
                }
                if (replyText) {
                  if (interData.id) {
                    if (conversationInteractionsCache.size >= MAX_INTERACTIONS_CACHE_SIZE && !conversationInteractionsCache.has(convCacheKey)) {
                      const oldest = conversationInteractionsCache.keys().next().value;
                      if (oldest) conversationInteractionsCache.delete(oldest);
                    }
                    conversationInteractionsCache.set(convCacheKey, {
                      interactionId: interData.id,
                      timestamp: Date.now(),
                    });
                  }
                  setCachedWorkingModel(validKey, chatModel);
                  return res.status(200).json({
                    success: true,
                    response: replyText,
                    model: chatModel,
                    conversationId: convId,
                    interactionId: interData.id || null,
                    apiMode: 'interactions',
                  });
                }
              } else if (interRes.status === 401 || interRes.status === 403 || interRes.status === 429) {
                const errPayload = await interRes.json().catch(() => ({}));
                lastErr = errPayload?.error?.message || `HTTP ${interRes.status}`;
                if (interRes.status === 401 || interRes.status === 403) {
                  return res.status(interRes.status).json({
                    success: false,
                    message: 'API Key Gemini không hợp lệ hoặc không có quyền truy cập.',
                  });
                }
                continue;
              }
            } catch (_) {}
          }

          const chatEndpoints = getGeminiGenerateContentEndpoints(validKey);
          for (const buildChatUrl of chatEndpoints) {
            const chatRes = await fetch(buildChatUrl(chatModel), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': validKey,
              },
              body: JSON.stringify({
                contents: [{ parts: [{ text: message }] }],
                systemInstruction: {
                  parts: [{ text: systemPrompt }],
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
                conversationId: convId,
              });
            } else {
              const errJson = await chatRes.json().catch(() => ({}));
              const msg = errJson.error?.message || `HTTP ${chatRes.status}`;
              lastErr = msg;
              lastErrorCode = classifyAiError(chatRes.status, msg);
              if (lastErrorCode !== 'INVALID_KEY') break;
            }
          }
          if (lastErrorCode === 'INVALID_KEY') break;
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

  const safePath = sanitizeHeaderValue(pathname).slice(0, 120);
  return sendError(res, 404, 'NotFound', `Endpoint ${safePath} không tồn tại`);
}

function getConversationCacheKey(apiKey, conversationId) {
  return `${hashToken(apiKey)}:${String(conversationId || '')}`;
}

export default async function handler(req, res) {
  try {
    const rawAction = Array.isArray(req.query?.action) ? req.query.action[0] : req.query?.action;
    const action = String(rawAction || '').replace(/[^a-z0-9-]/gi, '').toLowerCase();
    const pathname = action ? `/ai/${action}` : '/ai';
    const maxBytes = pathname === '/ai/extract-image-text' ? IMAGE_OCR_MAX_BODY_BYTES : DEFAULT_MAX_BODY_BYTES;
    const prep = prepareVercelRequest(req, res, maxBytes);
    if (prep.handled) return;
    return await handleAiRoute(req, res, pathname);
  } catch (error) {
    console.error('[api/ai] Unhandled error:', redactSecrets(error?.message || error));
    const hideDetails = isHostedEnvironment();
    return sendError(
      res,
      500,
      hideDetails ? 'ServerError' : error?.name || 'ServerError',
      hideDetails ? 'Lỗi xử lý yêu cầu AI phía máy chủ' : redactSecrets(error?.message || 'Lỗi xử lý yêu cầu AI phía máy chủ')
    );
  }
}
