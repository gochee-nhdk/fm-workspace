import { api } from '@/lib/api';

export type WritingToolAction =
  | 'summarize'
  | 'keypoints'
  | 'professional'
  | 'concise'
  | 'proofread'
  | 'expand'
  | 'action_items'
  | 'translate_en'
  | 'translate_vi';

export type GeminiKeyStatus = 'active' | 'quota_exceeded' | 'invalid' | 'error' | 'unchecked';
export type AIProvider = 'gemini' | 'deepseek' | 'openai' | 'claude' | 'custom';
export type ApiKeyEndpointType = 'google_ai_studio' | 'vertex_express';

export const API_KEY_STATUS_UPDATED_EVENT = 'fm:api-key-status-updated';

export interface GeminiKeyItem {
  id: string;
  name: string;
  key: string;
  provider?: AIProvider;
  endpointType?: ApiKeyEndpointType;
  isActive: boolean;
  status: GeminiKeyStatus;
  statusMessage?: string;
  httpStatus?: number;
  lastCheckedAt?: string;
  lastUsedAt?: string;
  cooldownUntil?: string;
  model?: string;
}

export interface ApiKeyVerificationResult {
  success: boolean;
  status: GeminiKeyStatus;
  message: string;
  model?: string;
  provider?: AIProvider;
  endpointType?: ApiKeyEndpointType;
  httpStatus?: number;
  retryAfterSeconds?: number;
  checkedAt?: string;
}

export interface ApiKeyAttemptTelemetry {
  keyIndex: number;
  status: GeminiKeyStatus;
  httpStatus?: number;
  model?: string;
  endpointType?: ApiKeyEndpointType;
  message?: string;
  retryAfterSeconds?: number;
}

export interface ApiKeyPoolSummary {
  total: number;
  active: number;
  quotaExceeded: number;
  invalid: number;
  error: number;
  unchecked: number;
  disabled: number;
}

const GEMINI_KEY_STORAGE = 'fm_gemini_api_key';
const GEMINI_KEYS_POOL_STORAGE = 'fm_gemini_api_keys_pool';

/**
 * Sanitizer for AI Writing Tool outputs:
 * Strips raw prompt reflection, meta-analysis preambles (* Input:, * Goal:, * Constraint:, Analysis:),
 * conversational intros, and reconstructs finished document text if the AI mistakenly outputs diff/arrow lists.
 * Ensures a ready-to-use, complete text is returned to the user.
 */
export const sanitizeAiWritingOutput = (rawText: string): string => {
  if (!rawText || typeof rawText !== 'string') return '';
  let text = rawText.trim();

  // 0. Strip <think>...</think> reasoning blocks (closed or truncated)
  text = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();

  // 1. Remove outer markdown code fence if wrapped
  if (text.startsWith('```') && text.endsWith('```')) {
    text = text.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
  }

  // 2. Check for meta analysis blocks containing Input text / Input / Task / Goal / Constraint / Analysis / Output / Result
  const metaHeaderPattern =
    '(?:Input(?:\\s+text)?|Task|Goal|Constraints?|Constraint\\s*\\d+|Analysis|Reasoning|Target|Context|Instruction|Yêu cầu|Mục tiêu|Ràng buộc|Phân tích)';
  const metaRegex = new RegExp(
    `(?:^|\\n)(?:[*•-]\\s*)?(?:\\*{1,2})?${metaHeaderPattern}(?:\\*{1,2})?\\s*:`,
    'i'
  );

  if (metaRegex.test(text)) {
    // Check if there is an explicit "Output:", "Result:", "Kết quả:" label after the meta section
    const outputMatch = text.match(
      /(?:^|\n)(?:[*•-]\s*)?(?:\*{1,2})?(?:Output|Result|Final\s+(?:Text|Output|Result)|Processed\s+Text|Văn bản sau khi xử lý|Kết quả)(?:\*{1,2})?\s*:\s*([\s\S]+)$/i
    );
    if (outputMatch && outputMatch[1]?.trim()) {
      text = outputMatch[1].trim();
    } else {
      // Split by lines and filter out any lines that are part of the meta analysis preamble
      const metaLineRe = new RegExp(
        `^(?:[*•-]\\s*)?(?:\\*{1,2})?${metaHeaderPattern}(?:\\*{1,2})?\\s*:`,
        'i'
      );
      const outputLineRe =
        /^(?:[*•-]\s*)?(?:\*{1,2})?(?:Output|Result|Final\s+(?:Text|Output|Result)|Processed\s+Text|Kết quả)(?:\*{1,2})?\s*:\s*/i;
      const lines = text.split('\n');
      const filteredLines: string[] = [];
      let skippingMetaBlock = true;

      for (const line of lines) {
        const trimmedLine = line.trim();
        if (metaLineRe.test(trimmedLine)) {
          skippingMetaBlock = true;
          continue;
        }
        // If line is another meta-list sub-item or constraint continuation
        if (
          skippingMetaBlock &&
          /^(?:[*•-]\s*)?(?:\*{1,2})?(?:Ensure|Maintain|Do not|Keep|Only|No\s+|Must\s+|Language:|Tone:|Format:|Giữ|Không|Chỉ)(?:\*{1,2})?/i.test(
            trimmedLine
          )
        ) {
          continue;
        }
        // If line starts with "Output:" or "Result:"
        if (outputLineRe.test(trimmedLine)) {
          skippingMetaBlock = false;
          const cleanedLine = trimmedLine.replace(outputLineRe, '');
          if (cleanedLine) filteredLines.push(cleanedLine);
          continue;
        }

        // Blank line or normal text
        if (trimmedLine.length > 0) {
          skippingMetaBlock = false;
          filteredLines.push(line);
        } else if (!skippingMetaBlock && filteredLines.length > 0) {
          filteredLines.push('');
        }
      }
      if (filteredLines.length > 0) {
        text = filteredLines.join('\n').trim();
      }
    }
  }

  // 3. Remove conversational preambles
  text = text
    .replace(/^(?:Dưới đây là (?:kết quả|văn bản|nội dung|câu|đoạn văn|bản dịch)(?: sau khi [^:\n]+)?|Here is the (?:revised|translated|processed|summarized)?\s*(?:text|result|version)[^:\n]*|Kết quả sau khi [^:\n]+|Bản dịch tiếng [^:\n]+)\s*:\s*\n?/i, '')
    .trim();

  // 4. Remove enclosing quotation marks if model enclosed entire response in quotes
  if ((text.startsWith('"') && text.endsWith('"') && text.length >= 2) ||
      (text.startsWith('“') && text.endsWith('”') && text.length >= 2) ||
      (text.startsWith("'") && text.endsWith("'") && text.length >= 2)) {
    const inner = text.slice(1, -1).trim();
    if (inner && !inner.includes('\n\n')) text = inner;
  }

  // 5. Defense-in-depth: Reconstruct coherent text if AI returned a diff/mapping list (e.g., * "old" -> new or * old -> new)
  // Example error:
  // * "Dear NCC" -> Kính gửi Quý Nhà cung cấp,
  // * "Em gửi anh/chị..." -> Chúng tôi xin gửi...
  const lines = text.split('\n');
  const diffArrowRegex = /^(?:[*•-]\s+)?(?:"[^"]+"|'[^']+'|[^->\n]+?)\s*(?:->|→|=>)\s*(.+)$/;
  const diffMatches = lines.filter((l) => diffArrowRegex.test(l.trim()));

  if (diffMatches.length > 0 && diffMatches.length >= lines.filter((l) => l.trim().length > 0).length * 0.5) {
    const reconstructedLines: string[] = [];
    for (const line of lines) {
      const trimmedLine = line.trim();
      const match = trimmedLine.match(diffArrowRegex);
      if (match && match[1]) {
        let replacement = match[1].trim();
        // Remove surrounding quotes if any
        replacement = replacement.replace(/^["'“](.*)["'”]$/, '$1').trim();
        if (replacement) {
          reconstructedLines.push(replacement);
        }
      } else if (trimmedLine) {
        // If it's another non-diff line, keep it unless it looks like a header like "Thay đổi:" or "Đối chiếu:"
        if (!/^(?:Thay đổi|Chi tiết thay đổi|Đối chiếu|Bảng đối chiếu|Chỉnh sửa)(?:\s*:)?$/i.test(trimmedLine)) {
          reconstructedLines.push(line);
        }
      }
    }
    if (reconstructedLines.length > 0) {
      text = reconstructedLines.join('\n').trim();
    }
  }

  // 6. Normalize trailing spaces and excessive blank lines
  text = text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
};

export const detectProvider = (key: string): AIProvider => {
  const clean = (key || '').trim();
  if (clean.startsWith('sk-ant-')) return 'claude';
  if (clean.startsWith('sk-proj-')) return 'openai';
  if (clean.startsWith('sk-')) return 'deepseek';
  return 'gemini';
};

export const isVertexExpressKey = (key: string): boolean => {
  return (key || '').trim().startsWith('AQ.');
};

export const getCooldownRemainingSeconds = (
  item: Pick<GeminiKeyItem, 'cooldownUntil'>,
  nowMs: number = Date.now()
): number => {
  if (!item.cooldownUntil) return 0;
  const untilMs = Date.parse(item.cooldownUntil);
  if (!Number.isFinite(untilMs) || untilMs <= nowMs) return 0;
  return Math.ceil((untilMs - nowMs) / 1000);
};

export const isKeyInCooldown = (
  item: Pick<GeminiKeyItem, 'status' | 'cooldownUntil'>,
  nowMs: number = Date.now()
): boolean => {
  return item.status === 'quota_exceeded' && getCooldownRemainingSeconds(item, nowMs) > 0;
};

export const summarizeApiKeyPool = (pool: GeminiKeyItem[]): ApiKeyPoolSummary => {
  const summary: ApiKeyPoolSummary = {
    total: pool.length,
    active: 0,
    quotaExceeded: 0,
    invalid: 0,
    error: 0,
    unchecked: 0,
    disabled: 0,
  };

  for (const item of pool) {
    if (!item.isActive) {
      summary.disabled += 1;
      continue;
    }
    switch (item.status) {
      case 'active':
        summary.active += 1;
        break;
      case 'quota_exceeded':
        summary.quotaExceeded += 1;
        break;
      case 'invalid':
        summary.invalid += 1;
        break;
      case 'error':
        summary.error += 1;
        break;
      default:
        summary.unchecked += 1;
        break;
    }
  }

  return summary;
};

export const parseRetryAfterSecondsFromMessage = (message?: string, retryAfterHeader?: string | null): number => {
  if (retryAfterHeader) {
    const asNum = Number(retryAfterHeader);
    if (Number.isFinite(asNum) && asNum > 0) {
      return Math.min(3600, Math.max(5, Math.ceil(asNum)));
    }
    const asDate = Date.parse(retryAfterHeader);
    if (Number.isFinite(asDate)) {
      const delta = Math.ceil((asDate - Date.now()) / 1000);
      if (delta > 0) return Math.min(3600, Math.max(5, delta));
    }
  }
  const msg = String(message || '');
  const secMatch = msg.match(/retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*s/i);
  if (secMatch) {
    const parsed = Math.ceil(Number(secMatch[1]));
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(3600, Math.max(5, parsed));
    }
  }
  return 60;
};

export const classifyApiKeyError = (
  httpStatus: number,
  rawMessage?: string,
  err?: any,
  providerLabel: string = 'Google Gemini',
  retryAfterHeader?: string | null
): {
  status: 'quota_exceeded' | 'invalid' | 'error';
  httpStatus: number;
  retryAfterSeconds?: number;
  message: string;
} => {
  const cleanRaw = String(rawMessage || err?.message || '').trim();
  if (
    err?.name === 'TimeoutError' ||
    err?.name === 'AbortError' ||
    /timeout|timed out|aborted/i.test(cleanRaw)
  ) {
    return {
      status: 'error',
      httpStatus: httpStatus || 504,
      message: `Hết thời gian chờ kết nối tới ${providerLabel} (Timeout).`,
    };
  }

  if (
    httpStatus === 429 ||
    /\b429\b|quota|rate.?limit|resource_exhausted|too many requests|exhausted/i.test(cleanRaw)
  ) {
    const retryAfterSeconds = parseRetryAfterSecondsFromMessage(cleanRaw, retryAfterHeader);
    return {
      status: 'quota_exceeded',
      httpStatus: httpStatus || 429,
      retryAfterSeconds,
      message: cleanRaw
        ? `Hết hạn mức ${providerLabel} (HTTP ${httpStatus || 429}): ${cleanRaw}`
        : `Hết hạn mức ${providerLabel} (HTTP 429) — Đang chờ hồi hoặc chuyển khóa dự phòng.`,
    };
  }

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    /API_KEY_INVALID|key not valid|PERMISSION_DENIED|invalid.?api.?key|unauthorized|authentication|api key expired|billing|revoked/i.test(
      cleanRaw
    )
  ) {
    const isPermissionOrBilling = httpStatus === 403 || /PERMISSION_DENIED|billing|not enabled/i.test(cleanRaw);
    return {
      status: 'invalid',
      httpStatus: httpStatus || 401,
      message: isPermissionOrBilling
        ? `Khóa ${providerLabel} bị từ chối quyền hoặc chưa bật thanh toán (HTTP ${httpStatus || 403})${cleanRaw ? `: ${cleanRaw}` : ''}`
        : `Khóa ${providerLabel} không hợp lệ hoặc đã bị thu hồi (HTTP ${httpStatus || 401})${cleanRaw ? `: ${cleanRaw}` : ''}`,
    };
  }

  return {
    status: 'error',
    httpStatus: httpStatus || 0,
    message: cleanRaw
      ? `Lỗi kết nối ${providerLabel}${httpStatus ? ` (HTTP ${httpStatus})` : ''}: ${cleanRaw}`
      : `Không thể kết nối tới máy chủ ${providerLabel}.`,
  };
};

const emitApiKeyPoolUpdated = (pool: GeminiKeyItem[]): void => {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(API_KEY_STATUS_UPDATED_EVENT, { detail: { pool } }));
  } catch (_) {}
};

export const getStoredGeminiKey = (): string => {
  const pool = getGeminiKeysPool();
  const activePrimary = pool.find((k) => k.isActive && k.key.trim().length > 0 && !k.key.includes('••••'));
  if (activePrimary) return activePrimary.key.trim();
  const rawSingle = localStorage.getItem(GEMINI_KEY_STORAGE) || localStorage.getItem('gemini_api_key') || '';
  if (rawSingle && !rawSingle.includes('••••')) return rawSingle.trim();
  return '';
};

export const setStoredGeminiKey = (key: string): void => {
  const trimmed = key.trim();
  localStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
  const pool = getGeminiKeysPool();
  if (pool.length === 0) {
    if (trimmed) {
      addGeminiKey(trimmed, 'Khóa chính (Mặc định)');
    }
  } else {
    // Update first key or add
    pool[0].key = trimmed;
    saveGeminiKeysPool(pool);
  }
};

/**
 * Lấy toàn bộ danh sách Khóa API Gemini trong hệ thống (gồm cả khóa chính & các khóa dự phòng)
 */
export const getGeminiKeysPool = (): GeminiKeyItem[] => {
  try {
    const raw = localStorage.getItem(GEMINI_KEYS_POOL_STORAGE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (_) {}

  // Auto-migration from legacy single key
  const legacyKey = localStorage.getItem(GEMINI_KEY_STORAGE);
  if (legacyKey && legacyKey.trim()) {
    const initialPool: GeminiKeyItem[] = [
      {
        id: 'key_primary',
        name: 'Khóa chính (Mặc định)',
        key: legacyKey.trim(),
        isActive: true,
        status: 'unchecked',
      },
    ];
    saveGeminiKeysPool(initialPool);
    return initialPool;
  }

  return [];
};

/**
 * Lưu danh sách Khóa API Gemini vào bộ nhớ an toàn của client và phát sự kiện cập nhật realtime
 */
export const saveGeminiKeysPool = (pool: GeminiKeyItem[]): void => {
  try {
    localStorage.setItem(GEMINI_KEYS_POOL_STORAGE, JSON.stringify(pool));
    const activePrimary = pool.find((k) => k.isActive && k.key.trim().length > 0 && !k.key.includes('••••'));
    if (activePrimary) {
      localStorage.setItem(GEMINI_KEY_STORAGE, activePrimary.key.trim());
    } else if (pool.length > 0 && pool[0].key.trim() && !pool[0].key.includes('••••')) {
      localStorage.setItem(GEMINI_KEY_STORAGE, pool[0].key.trim());
    } else if (pool.length === 0) {
      localStorage.removeItem(GEMINI_KEY_STORAGE);
    }
  } catch (_) {}
  emitApiKeyPoolUpdated(pool);
};

/**
 * Lấy các khóa đang kích hoạt sẵn sàng sử dụng (ưu tiên khóa khỏe/chưa kiểm tra trước khóa đang cooldown hoặc lỗi)
 */
export const getActiveGeminiKeys = (): GeminiKeyItem[] => {
  const enabled = getGeminiKeysPool().filter(
    (k) => k.isActive && k.key.trim().length > 0 && !k.key.includes('••••')
  );
  const nowMs = Date.now();
  const priorityScore = (item: GeminiKeyItem): number => {
    if (item.status === 'active') return 0;
    if (item.status === 'unchecked') return 1;
    if (item.status === 'error') return 2;
    if (item.status === 'quota_exceeded') return isKeyInCooldown(item, nowMs) ? 4 : 2;
    return 5; // invalid
  };
  return enabled
    .map((item, idx) => ({ item, idx, score: priorityScore(item) }))
    .sort((a, b) => (a.score !== b.score ? a.score - b.score : a.idx - b.idx))
    .map((entry) => entry.item);
};

/**
 * Ghi nhận kết quả thực tế (runtime hoặc verify) cho một API key, lưu localStorage và broadcast realtime
 */
export const recordApiKeyRuntimeOutcome = (
  keyId: string,
  outcome: {
    status: GeminiKeyStatus;
    message?: string;
    httpStatus?: number;
    model?: string;
    provider?: AIProvider;
    endpointType?: ApiKeyEndpointType;
    retryAfterSeconds?: number;
    usedNow?: boolean;
    checkedNow?: boolean;
  }
): GeminiKeyItem | null => {
  const pool = getGeminiKeysPool();
  const idx = pool.findIndex((item) => item.id === keyId);
  if (idx === -1) return null;

  const nowIso = new Date().toISOString();
  const existing = pool[idx];
  const nextCooldown =
    outcome.status === 'quota_exceeded'
      ? new Date(Date.now() + Math.max(5, outcome.retryAfterSeconds || 60) * 1000).toISOString()
      : outcome.status === 'active'
      ? undefined
      : existing.cooldownUntil;

  const updatedItem: GeminiKeyItem = {
    ...existing,
    status: outcome.status,
    statusMessage: outcome.message ?? existing.statusMessage,
    httpStatus: typeof outcome.httpStatus === 'number' ? outcome.httpStatus : existing.httpStatus,
    model:
      outcome.status === 'invalid'
        ? undefined
        : outcome.model ?? existing.model,
    provider: outcome.provider ?? existing.provider ?? detectProvider(existing.key),
    endpointType: outcome.endpointType ?? existing.endpointType,
    cooldownUntil: nextCooldown,
    lastCheckedAt: outcome.checkedNow === false ? existing.lastCheckedAt : nowIso,
    lastUsedAt: outcome.usedNow ? nowIso : existing.lastUsedAt,
  };

  const nextPool = pool.map((item, i) => (i === idx ? updatedItem : item));
  saveGeminiKeysPool(nextPool);
  return updatedItem;
};

/**
 * Đồng bộ danh sách telemetry keyAttempts từ backend proxy về localStorage & UI realtime
 */
export const applyBackendKeyAttempts = (
  candidateKeys: GeminiKeyItem[],
  keyAttempts?: ApiKeyAttemptTelemetry[],
  usedNow: boolean = true
): void => {
  if (!Array.isArray(keyAttempts) || keyAttempts.length === 0 || candidateKeys.length === 0) return;

  const pool = getGeminiKeysPool();
  if (pool.length === 0) return;

  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  let changed = false;
  const nextPool = [...pool];

  for (const attempt of keyAttempts) {
    const targetKey = candidateKeys[attempt.keyIndex];
    if (!targetKey) continue;
    const poolIdx = nextPool.findIndex((item) => item.id === targetKey.id);
    if (poolIdx === -1) continue;

    const existing = nextPool[poolIdx];
    const nextCooldown =
      attempt.status === 'quota_exceeded'
        ? new Date(nowMs + Math.max(5, attempt.retryAfterSeconds || 60) * 1000).toISOString()
        : attempt.status === 'active'
        ? undefined
        : existing.cooldownUntil;

    nextPool[poolIdx] = {
      ...existing,
      status: attempt.status,
      statusMessage: attempt.message || existing.statusMessage,
      httpStatus: typeof attempt.httpStatus === 'number' ? attempt.httpStatus : existing.httpStatus,
      model: attempt.status === 'invalid' ? undefined : attempt.model || existing.model,
      endpointType: attempt.endpointType || existing.endpointType,
      cooldownUntil: nextCooldown,
      lastCheckedAt: nowIso,
      lastUsedAt: usedNow ? nowIso : existing.lastUsedAt,
    };
    changed = true;
  }

  if (changed) {
    saveGeminiKeysPool(nextPool);
  }
};

/**
 * Thêm một khóa mới vào pool (không giới hạn số lượng khóa dự phòng)
 */
export const addGeminiKey = (key: string, name?: string): GeminiKeyItem => {
  const cleanKey = key.trim();
  const pool = getGeminiKeysPool();
  const id = 'key_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 6);
  const count = pool.length;
  const defaultName = count === 0 ? 'Khóa chính' : `Khóa dự phòng #${count}`;
  const provider = detectProvider(cleanKey);
  const newItem: GeminiKeyItem = {
    id,
    name: name?.trim() || defaultName,
    key: cleanKey,
    provider,
    endpointType: provider === 'gemini' ? (isVertexExpressKey(cleanKey) ? 'vertex_express' : 'google_ai_studio') : undefined,
    isActive: true,
    status: 'unchecked',
  };
  const updated = [...pool, newItem];
  saveGeminiKeysPool(updated);
  return newItem;
};

/**
 * Cập nhật thông tin hoặc trạng thái một khóa
 */
export const updateGeminiKey = (id: string, updates: Partial<GeminiKeyItem>): void => {
  const pool = getGeminiKeysPool();
  const updated = pool.map((item) => (item.id === id ? { ...item, ...updates } : item));
  saveGeminiKeysPool(updated);
};

/**
 * Xóa một khóa khỏi danh sách
 */
export const deleteGeminiKey = (id: string): void => {
  const pool = getGeminiKeysPool();
  const updated = pool.filter((item) => item.id !== id);
  saveGeminiKeysPool(updated);
};

/**
 * Đặt khóa được chọn lên làm khóa chính ưu tiên số 1
 */
export const setPrimaryKey = (id: string): void => {
  const pool = getGeminiKeysPool();
  const index = pool.findIndex((item) => item.id === id);
  if (index > 0) {
    const item = pool[index];
    const rest = pool.filter((_, i) => i !== index);
    const updated = [item, ...rest];
    saveGeminiKeysPool(updated);
  }
};

/**
 * Free instant translation using public Google Translate endpoint (zero auth, 100% reliable)
 */
export const OFFLINE_VI_TO_EN_DICT: Record<string, string> = {
  'xin chào': 'hello',
  'cảm ơn': 'thank you',
  'tạm biệt': 'goodbye',
  'bút': 'pen',
  'bút chì': 'pencil',
  'sổ tay': 'notebook',
  'sổ': 'notebook',
  'báo cáo': 'report',
  'hợp đồng': 'contract',
  'nhà cung cấp': 'supplier',
  'giá': 'price',
  'đơn hàng': 'order',
  'thanh toán': 'payment',
  'kiểm tra': 'check',
  'hoàn thành': 'completed',
  'kế hoạch': 'plan',
  'khách hàng': 'customer',
  'sản phẩm': 'product',
  'tồn kho': 'inventory',
  'doanh thu': 'revenue',
  'chi phí': 'cost',
  'yêu cầu': 'requirement',
  'cuộc họp': 'meeting',
  'họp': 'meeting',
  'gửi': 'send',
  'nhận': 'receive',
  'mua': 'buy',
  'bán': 'sell',
  'số lượng': 'quantity',
  'chất lượng': 'quality',
  'tiến độ': 'progress',
  'hạn chót': 'deadline',
  'ngày mai': 'tomorrow',
  'hôm nay': 'today',
  'tuần này': 'this week',
  'tháng này': 'this month',
};

export const OFFLINE_EN_TO_VI_DICT: Record<string, string> = {
  'hello': 'xin chào',
  'hi': 'xin chào',
  'thank you': 'cảm ơn',
  'thanks': 'cảm ơn',
  'goodbye': 'tạm biệt',
  'bye': 'tạm biệt',
  'pen': 'bút',
  'pencil': 'bút chì',
  'notebook': 'sổ tay',
  'report': 'báo cáo',
  'contract': 'hợp đồng',
  'supplier': 'nhà cung cấp',
  'price': 'giá',
  'order': 'đơn hàng',
  'payment': 'thanh toán',
  'check': 'kiểm tra',
  'completed': 'hoàn thành',
  'plan': 'kế hoạch',
  'customer': 'khách hàng',
  'product': 'sản phẩm',
  'inventory': 'tồn kho',
  'revenue': 'doanh thu',
  'cost': 'chi phí',
  'requirement': 'yêu cầu',
  'meeting': 'cuộc họp',
  'send': 'gửi',
  'receive': 'nhận',
  'buy': 'mua',
  'sell': 'bán',
  'quantity': 'số lượng',
  'quality': 'chất lượng',
  'progress': 'tiến độ',
  'deadline': 'hạn chót',
  'tomorrow': 'ngày mai',
  'today': 'hôm nay',
  'this week': 'tuần này',
  'this month': 'tháng này',
};

export const offlineDictionaryTranslate = (text: string, targetLang: 'vi' | 'en'): string => {
  const trimmed = text.trim();
  if (!trimmed) return text;
  const dict = targetLang === 'en' ? OFFLINE_VI_TO_EN_DICT : OFFLINE_EN_TO_VI_DICT;
  const lower = trimmed.toLowerCase();
  if (dict[lower]) {
    const res = dict[lower];
    return trimmed[0] === trimmed[0].toUpperCase() ? res.charAt(0).toUpperCase() + res.slice(1) : res;
  }
  let translated = trimmed;
  for (const [k, v] of Object.entries(dict)) {
    const reg = new RegExp(`\\b${k}\\b`, 'gi');
    translated = translated.replace(reg, v);
  }
  return translated;
};

export const freeTranslate = async (text: string, targetLang: 'vi' | 'en'): Promise<string> => {
  const trimmed = text.trim();
  if (!trimmed) return text;

  // Primary endpoint: Google Translate single endpoint
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(trimmed)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const translated = data[0].map((item: any) => item[0]).filter(Boolean).join('');
        if (translated && translated.trim()) return translated.trim();
      }
    }
  } catch (e) {
    console.warn('Free translate primary endpoint failed:', e);
  }

  // Secondary endpoint: Google Translate client5 endpoint fallback
  try {
    const url2 = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${targetLang}&q=${encodeURIComponent(trimmed)}`;
    const res2 = await fetch(url2, { signal: AbortSignal.timeout(8000) });
    if (res2.ok) {
      const data2 = await res2.json();
      if (Array.isArray(data2) && data2[0]) {
        const translated2 = typeof data2[0] === 'string' ? data2[0] : data2[0][0];
        if (translated2 && typeof translated2 === 'string' && translated2.trim()) return translated2.trim();
      }
    }
  } catch (e) {
    console.warn('Free translate secondary endpoint failed:', e);
  }

  return offlineDictionaryTranslate(trimmed, targetLang);
};

const BACKEND_TIMEOUT_MS = 20_000;
const BACKEND_UNAVAILABLE_TTL_MS = 5 * 60 * 1000;
let backendUnavailableUntil = 0;

const isBackendTemporarilyUnavailable = (): boolean => Date.now() < backendUnavailableUntil;

const markBackendUnavailableIfAppropriate = (err: any): void => {
  const status = err?.response?.status;
  const code = err?.code;
  if (
    status === 404 ||
    status === 502 ||
    status === 503 ||
    !err?.response ||
    code === 'ERR_NETWORK' ||
    code === 'ECONNREFUSED'
  ) {
    backendUnavailableUntil = Date.now() + BACKEND_UNAVAILABLE_TTL_MS;
  }
};

/**
 * Call backend AI proxy endpoint (/api/ai/writing-tool)
 * Benefit: Zero CORS issues, server-side failover, 20s timeout & 5m circuit breaker on 404/network error
 */
const callBackendWritingTool = async (
  text: string,
  action: WritingToolAction,
  apiKeys?: string[],
  signal?: AbortSignal
): Promise<{
  result: string;
  model?: string;
  usedKeyIndex?: number;
  fallbackKeyUsed?: boolean;
  keyAttempts?: ApiKeyAttemptTelemetry[];
}> => {
  if (isBackendTemporarilyUnavailable()) {
    throw new Error('Backend AI temporarily unavailable');
  }
  try {
    const res = await api.post(
      '/ai/writing-tool',
      {
        text,
        action,
        apiKeys: apiKeys && apiKeys.length > 0 ? apiKeys : undefined,
        apiKey: apiKeys?.[0] || undefined,
      },
      { signal, timeout: BACKEND_TIMEOUT_MS, suppressErrorToast: true }
    );
    if (res.data?.success && res.data?.result) {
      backendUnavailableUntil = 0;
      return {
        result: res.data.result.trim(),
        model: res.data.model,
        usedKeyIndex: res.data.usedKeyIndex,
        fallbackKeyUsed: res.data.fallbackKeyUsed,
        keyAttempts: Array.isArray(res.data.keyAttempts) ? res.data.keyAttempts : undefined,
      };
    }
    const err: any = new Error(res.data?.message || 'Không thể tạo nội dung từ máy chủ AI');
    err.keyAttempts = Array.isArray(res.data?.keyAttempts) ? res.data.keyAttempts : undefined;
    throw err;
  } catch (err: any) {
    if (!signal?.aborted) {
      markBackendUnavailableIfAppropriate(err);
    }
    throw err;
  }
};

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

const FALLBACK_STABLE_FLASH_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
];

/**
 * Chỉ chấp nhận các mô hình Gemini Flash ổn định (gemini-2.5-flash, gemini-2.0-flash, *-flash-lite).
 * Loại bỏ preview, exp, thinking, pro, tts, image, live, embedding, robotics, computer-use.
 */
export const isStableFlashGeminiModel = (name: string): boolean => {
  if (!name || typeof name !== 'string') return false;
  const clean = name.trim();
  if (!/^[a-zA-Z0-9._-]{1,120}$/.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (!lower.startsWith('gemini-')) return false;
  if (!lower.includes('flash')) return false;
  return !EXCLUDED_GEMINI_MODEL_TOKENS.some((token) => lower.includes(token));
};

/**
 * Trích xuất văn bản thuần từ phản hồi Gemini candidates, bỏ qua hoàn toàn các thought parts.
 */
export const extractGeminiCandidateText = (data: any): string => {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p: any) => p && !p.thought && typeof p.text === 'string')
    .map((p: any) => p.text)
    .join('')
    .trim();
};

const buildGeminiGenerationConfig = (
  model: string,
  options: { temperature?: number; maxOutputTokens?: number; responseMimeType?: string } = {}
) => {
  const { temperature = 0.2, maxOutputTokens = 2048, responseMimeType } = options;
  const is25 = /^gemini-2\.5/i.test(model || '');
  return {
    temperature,
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(responseMimeType ? { responseMimeType } : {}),
    ...(is25 ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
  };
};

/**
 * Lọc các mô hình Gemini Flash ổn định và sắp xếp theo phiên bản mới nhất trước (2.5 > 2.0 > 1.5, non-lite trước lite).
 */
export const sortGeminiModelsNewestFirst = (models: string[]): string[] => {
  const stable = Array.from(new Set((models || []).filter(isStableFlashGeminiModel)));
  return stable.sort((a, b) => {
    const extractVersion = (name: string): number => {
      const match = name.match(/gemini-(\d+(?:\.\d+)?)/i) || name.match(/(\d+(?:\.\d+)?)/);
      return match ? parseFloat(match[1]) : 0;
    };
    const verA = extractVersion(a);
    const verB = extractVersion(b);
    if (verB !== verA) {
      return verB - verA;
    }
    const aIsLite = a.toLowerCase().includes('lite') ? 1 : 0;
    const bIsLite = b.toLowerCase().includes('lite') ? 1 : 0;
    if (aIsLite !== bIsLite) {
      return aIsLite - bIsLite;
    }
    const aIsCanonical = /^gemini-\d+(?:\.\d+)?-flash(?:-lite)?$/i.test(a) ? 0 : 1;
    const bIsCanonical = /^gemini-\d+(?:\.\d+)?-flash(?:-lite)?$/i.test(b) ? 0 : 1;
    if (aIsCanonical !== bIsCanonical) {
      return aIsCanonical - bIsCanonical;
    }
    return a.localeCompare(b);
  });
};

const dynamicModelCache = new Map<string, { models: string[]; timestamp: number }>();

/**
 * Tự động truy vấn và nhận diện mô hình Flash ổn định mới nhất của từng API Key từ Google ModelService.
 */
export const discoverBestFlashModels = async (apiKey: string): Promise<string[]> => {
  const cleanKey = apiKey.trim();
  if (!cleanKey || cleanKey.includes('••••')) {
    return [...FALLBACK_STABLE_FLASH_MODELS];
  }

  // Tận dụng cache ngắn hạn (10 phút) tránh gọi thừa
  const cached = dynamicModelCache.get(cleanKey);
  if (cached && Date.now() - cached.timestamp < 10 * 60 * 1000) {
    return cached.models;
  }

  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${cleanKey}`);
    if (res.ok) {
      const data = await res.json();
      const models: any[] = data.models || [];
      const supported = models
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => m.name?.replace(/^models\//, ''))
        .filter((name: string) => isStableFlashGeminiModel(name));

      if (supported.length > 0) {
        const sorted = sortGeminiModelsNewestFirst(supported);
        dynamicModelCache.set(cleanKey, { models: sorted, timestamp: Date.now() });
        try {
          if (sorted[0]) {
            localStorage.setItem('gemini_preferred_model', sorted[0]);
          }
        } catch (_) {}
        return sorted;
      }
    }
  } catch (_) {
    // Network or CORS fallback
  }

  let preferred: string | null = null;
  try {
    const rawPreferred = localStorage.getItem('gemini_preferred_model');
    if (rawPreferred && isStableFlashGeminiModel(rawPreferred)) {
      preferred = rawPreferred;
    }
  } catch (_) {}

  return preferred
    ? [preferred, ...FALLBACK_STABLE_FLASH_MODELS.filter((m) => m !== preferred)]
    : [...FALLBACK_STABLE_FLASH_MODELS];
};

const buildDirectGeminiUrl = (model: string, apiKey: string, useVertexExpress: boolean): string => {
  const encodedModel = encodeURIComponent(model);
  const encodedKey = encodeURIComponent(apiKey.trim());
  if (useVertexExpress) {
    return `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodedModel}:generateContent?key=${encodedKey}`;
  }
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}:generateContent?key=${encodedKey}`;
};

/**
 * Direct Gemini API call from client with dynamic stable Flash model fallback
 */
const callGeminiApi = async (
  prompt: string,
  apiKey: string,
  systemInstruction?: string,
  signal?: AbortSignal
): Promise<{ text: string; model: string; endpointType: ApiKeyEndpointType }> => {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const cleanKey = apiKey.trim();
  const useVertex = isVertexExpressKey(cleanKey);
  let preferredModel: string | null = null;
  try {
    const rawPreferred = localStorage.getItem('gemini_preferred_model');
    if (rawPreferred && isStableFlashGeminiModel(rawPreferred)) {
      preferredModel = rawPreferred;
    }
  } catch (_) {}

  const discoveredModels = useVertex ? [...FALLBACK_STABLE_FLASH_MODELS] : await discoverBestFlashModels(cleanKey);
  const models = Array.from(new Set([preferredModel, ...discoveredModels]))
    .filter((m): m is string => typeof m === 'string' && isStableFlashGeminiModel(m))
    .slice(0, 3);
  let lastError: any = null;

  for (const model of models) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const url = buildDirectGeminiUrl(model, cleanKey, useVertex);
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          ...(systemInstruction
            ? {
                systemInstruction: {
                  parts: [{ text: systemInstruction }],
                },
              }
            : {}),
          generationConfig: buildGeminiGenerationConfig(model, {
            temperature: 0.2,
            maxOutputTokens: 2048,
          }),
        }),
        signal,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const err: any = new Error(errorData.error?.message || `Lỗi Gemini API (${model}): HTTP ${response.status}`);
        err.httpStatus = response.status;
        err.retryAfterHeader = response.headers?.get?.('retry-after') || null;
        lastError = err;
        if (response.status === 401 || response.status === 403) break;
        continue;
      }

      const data = await response.json();
      const text = extractGeminiCandidateText(data);
      if (!text) throw new Error('Không nhận được nội dung từ Gemini');
      try {
        localStorage.setItem('gemini_preferred_model', model);
      } catch (_) {}
      return {
        text: sanitizeAiWritingOutput(text),
        model,
        endpointType: useVertex ? 'vertex_express' : 'google_ai_studio',
      };
    } catch (err: any) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }

  throw lastError || new Error('Không thể kết nối tới Google Gemini API');
};

/**
 * Test Gemini / Vertex Express API key live using REAL generateContent inference.
 * Never trusts GET /models alone because ListModels returns 200 even on exhausted (429) or billing-blocked keys.
 */
export const testGeminiApiKey = async (
  key: string
): Promise<ApiKeyVerificationResult & { isQuota?: boolean }> => {
  const cleanKey = key.trim();
  if (!cleanKey) {
    return {
      success: false,
      status: 'invalid',
      isQuota: false,
      message: 'Vui lòng nhập Gemini API Key.',
      provider: 'gemini',
    };
  }

  const useVertex = isVertexExpressKey(cleanKey);
  const providerLabel = useVertex ? 'Vertex AI Express' : 'Google Gemini';
  let candidateModels = [...FALLBACK_STABLE_FLASH_MODELS];

  // Optional model discovery for standard AI Studio keys (strictly for ordering — never marks active)
  if (!useVertex) {
    try {
      const discovered = await discoverBestFlashModels(cleanKey);
      if (discovered.length > 0) {
        candidateModels = discovered.slice(0, 2);
      }
    } catch (_) {}
  }

  type VerificationFailure = {
    status: 'quota_exceeded' | 'invalid' | 'error';
    httpStatus: number;
    retryAfterSeconds?: number;
    message: string;
    model?: string;
  };
  let lastFailure: VerificationFailure | null = null;
  let sawQuota: VerificationFailure | null = null;

  for (const model of candidateModels.slice(0, 2)) {
    try {
      const pingUrl = buildDirectGeminiUrl(model, cleanKey, useVertex);
      const res = await fetch(pingUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: '1' }] }],
          generationConfig: buildGeminiGenerationConfig(model, {
            temperature: 0,
            maxOutputTokens: 4,
          }),
        }),
      });

      if (res.ok) {
        try {
          localStorage.setItem('gemini_preferred_model', model);
        } catch (_) {}
        return {
          success: true,
          status: 'active',
          isQuota: false,
          httpStatus: res.status,
          provider: 'gemini',
          endpointType: useVertex ? 'vertex_express' : 'google_ai_studio',
          model,
          checkedAt: new Date().toISOString(),
          message: `Hoạt động thực tế (${model}${useVertex ? ' • Vertex Express' : ''}).`,
        };
      }

      const errData = await res.json().catch(() => ({}));
      const rawMsg = errData.error?.message || `HTTP ${res.status}`;
      const classified = classifyApiKeyError(
        res.status,
        rawMsg,
        null,
        providerLabel,
        res.headers?.get?.('retry-after') || null
      );
      lastFailure = { ...classified, model };
      if (classified.status === 'quota_exceeded') {
        sawQuota = lastFailure;
        continue;
      }
      if (classified.status === 'invalid') {
        break;
      }
    } catch (err: any) {
      const classified = classifyApiKeyError(0, err?.message, err, providerLabel);
      lastFailure = { ...classified, model };
    }
  }

  const finalFailure = sawQuota || lastFailure || {
    status: 'error' as const,
    httpStatus: 0,
    message: `Không thể xác thực khóa ${providerLabel}.`,
  };

  return {
    success: false,
    status: finalFailure.status,
    isQuota: finalFailure.status === 'quota_exceeded',
    httpStatus: finalFailure.httpStatus,
    retryAfterSeconds: finalFailure.retryAfterSeconds,
    provider: 'gemini',
    endpointType: useVertex ? 'vertex_express' : 'google_ai_studio',
    model: finalFailure.model,
    checkedAt: new Date().toISOString(),
    message: finalFailure.message,
  };
};

/**
 * Kiểm tra khóa API của DeepSeek bằng yêu cầu chat/completions thực tế
 */
export const testDeepSeekKey = async (key: string): Promise<ApiKeyVerificationResult> => {
  const cleanKey = key.trim();
  try {
    const res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: '1' }],
        max_tokens: 5,
      }),
    });

    if (res.ok) {
      return {
        success: true,
        status: 'active',
        httpStatus: res.status,
        message: 'Hoạt động thực tế với DeepSeek (deepseek-chat).',
        model: 'deepseek-chat',
        provider: 'deepseek',
        checkedAt: new Date().toISOString(),
      };
    }

    const err = await res.json().catch(() => ({}));
    const classified = classifyApiKeyError(
      res.status,
      err.error?.message || `HTTP ${res.status}`,
      null,
      'DeepSeek',
      res.headers?.get?.('retry-after') || null
    );
    return {
      success: false,
      status: classified.status,
      httpStatus: classified.httpStatus,
      retryAfterSeconds: classified.retryAfterSeconds,
      message: classified.message,
      model: 'deepseek-chat',
      provider: 'deepseek',
      checkedAt: new Date().toISOString(),
    };
  } catch (err: any) {
    const classified = classifyApiKeyError(0, err?.message, err, 'DeepSeek');
    return {
      success: false,
      status: classified.status,
      httpStatus: classified.httpStatus,
      message: classified.message,
      provider: 'deepseek',
      checkedAt: new Date().toISOString(),
    };
  }
};

/**
 * Kiểm tra khóa API của OpenAI bằng yêu cầu chat/completions thực tế (tránh false-positive từ GET /models)
 */
export const testOpenAiKey = async (key: string): Promise<ApiKeyVerificationResult> => {
  const cleanKey = key.trim();
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: '1' }],
        max_tokens: 5,
      }),
    });

    if (res.ok) {
      return {
        success: true,
        status: 'active',
        httpStatus: res.status,
        message: 'Hoạt động thực tế với OpenAI (gpt-4o-mini).',
        model: 'gpt-4o-mini',
        provider: 'openai',
        checkedAt: new Date().toISOString(),
      };
    }

    const err = await res.json().catch(() => ({}));
    const classified = classifyApiKeyError(
      res.status,
      err.error?.message || `HTTP ${res.status}`,
      null,
      'OpenAI',
      res.headers?.get?.('retry-after') || null
    );
    return {
      success: false,
      status: classified.status,
      httpStatus: classified.httpStatus,
      retryAfterSeconds: classified.retryAfterSeconds,
      message: classified.message,
      model: 'gpt-4o-mini',
      provider: 'openai',
      checkedAt: new Date().toISOString(),
    };
  } catch (err: any) {
    const classified = classifyApiKeyError(0, err?.message, err, 'OpenAI');
    return {
      success: false,
      status: classified.status,
      httpStatus: classified.httpStatus,
      message: classified.message,
      provider: 'openai',
      checkedAt: new Date().toISOString(),
    };
  }
};

/**
 * Kiểm tra trạng thái thực tế của một khóa API (ưu tiên backend /ai/verify-key để tránh CORS & hỗ trợ Vertex Express AQ.*,
 * dự phòng kiểm tra trực tiếp từ trình duyệt nếu backend không khả dụng).
 */
export const testSingleGeminiKey = async (key: string): Promise<ApiKeyVerificationResult> => {
  const cleanKey = key.trim();
  const provider = detectProvider(cleanKey);

  if (!cleanKey) {
    return {
      success: false,
      status: 'invalid',
      message: 'Khóa API đang để trống.',
      provider,
      checkedAt: new Date().toISOString(),
    };
  }

  if (cleanKey.includes('••••')) {
    return {
      success: false,
      status: 'invalid',
      message: 'Khóa đang bị ẩn. Vui lòng nhập lại khóa đầy đủ.',
      provider,
      checkedAt: new Date().toISOString(),
    };
  }

  // 1. Prefer backend proxy /ai/verify-key (zero CORS issues, handles Vertex Express AQ.*, Claude, OpenAI, DeepSeek, AI Studio)
  if (!isBackendTemporarilyUnavailable()) {
    try {
      const res = await api.post(
        '/ai/verify-key',
        { apiKey: cleanKey, provider },
        { suppressErrorToast: true, timeout: 15000 }
      );
      if (res.data && typeof res.data.status === 'string') {
        backendUnavailableUntil = 0;
        return {
          success: Boolean(res.data.success),
          status: res.data.status as GeminiKeyStatus,
          httpStatus: typeof res.data.httpStatus === 'number' ? res.data.httpStatus : undefined,
          retryAfterSeconds: typeof res.data.retryAfterSeconds === 'number' ? res.data.retryAfterSeconds : undefined,
          message: res.data.message || (res.data.success ? 'Hoạt động thực tế.' : 'Xác thực khóa thất bại.'),
          model: res.data.model,
          provider: (res.data.provider as AIProvider) || provider,
          endpointType: res.data.endpointType as ApiKeyEndpointType | undefined,
          checkedAt: res.data.checkedAt || new Date().toISOString(),
        };
      }
      if (res.data?.success) {
        backendUnavailableUntil = 0;
        return {
          success: true,
          status: 'active',
          httpStatus: 200,
          message: res.data.message || `Hoạt động thực tế (${res.data.model || 'gemini-2.5-flash'}).`,
          model: res.data.model,
          provider: (res.data.provider as AIProvider) || provider,
          endpointType: res.data.endpointType as ApiKeyEndpointType | undefined,
          checkedAt: res.data.checkedAt || new Date().toISOString(),
        };
      }
    } catch (serverErr: any) {
      const respData = serverErr?.response?.data;
      // If server responded with a structured verification status (e.g. 400/401/429), trust it instead of hiding it
      if (respData && typeof respData.status === 'string') {
        return {
          success: false,
          status: respData.status as GeminiKeyStatus,
          httpStatus: respData.httpStatus || serverErr?.response?.status,
          retryAfterSeconds: respData.retryAfterSeconds,
          message: respData.message || 'Xác thực khóa API thất bại.',
          model: respData.model,
          provider: (respData.provider as AIProvider) || provider,
          endpointType: respData.endpointType as ApiKeyEndpointType | undefined,
          checkedAt: respData.checkedAt || new Date().toISOString(),
        };
      }
      markBackendUnavailableIfAppropriate(serverErr);
    }
  }

  // 2. Direct browser fallback when backend proxy is unavailable
  if (provider === 'claude') {
    return {
      success: false,
      status: 'error',
      httpStatus: 0,
      message: 'Không thể kết nối máy chủ proxy để xác thực khóa Anthropic Claude.',
      provider: 'claude',
      checkedAt: new Date().toISOString(),
    };
  }
  if (provider === 'openai') {
    return testOpenAiKey(cleanKey);
  }
  if (provider === 'deepseek') {
    return testDeepSeekKey(cleanKey);
  }

  return testGeminiApiKey(cleanKey);
};

/**
 * Kiểm tra đồng loạt toàn bộ các khóa API trong pool và lưu/phát sóng trạng thái thời gian thực từng khóa một
 */
export const testAllGeminiKeys = async (
  onProgress?: (index: number, total: number, item: GeminiKeyItem) => void
): Promise<GeminiKeyItem[]> => {
  const pool = getGeminiKeysPool();
  const updatedList: GeminiKeyItem[] = [];

  for (let i = 0; i < pool.length; i++) {
    const item = pool[i];
    if (!item.key.trim()) {
      const recorded =
        recordApiKeyRuntimeOutcome(item.id, {
          status: 'invalid',
          message: 'Khóa đang để trống.',
          httpStatus: 400,
          checkedNow: true,
        }) || {
          ...item,
          status: 'invalid' as const,
          statusMessage: 'Khóa đang để trống.',
          httpStatus: 400,
          lastCheckedAt: new Date().toISOString(),
        };
      updatedList.push(recorded);
      onProgress?.(i + 1, pool.length, recorded);
      continue;
    }

    // Nghỉ nhẹ 350ms giữa các khóa để tránh chạm RPM burst rate limit
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, 350));
    }

    const testRes = await testSingleGeminiKey(item.key);
    const recorded =
      recordApiKeyRuntimeOutcome(item.id, {
        status: testRes.status,
        message: testRes.message,
        httpStatus: testRes.httpStatus,
        model: testRes.model,
        provider: testRes.provider || item.provider || detectProvider(item.key),
        endpointType: testRes.endpointType,
        retryAfterSeconds: testRes.retryAfterSeconds,
        checkedNow: true,
      }) || {
        ...item,
        status: testRes.status,
        statusMessage: testRes.message,
        httpStatus: testRes.httpStatus,
        model: testRes.status === 'invalid' ? undefined : testRes.model || item.model,
        provider: testRes.provider || item.provider || detectProvider(item.key),
        endpointType: testRes.endpointType || item.endpointType,
        lastCheckedAt: testRes.checkedAt || new Date().toISOString(),
      };
    updatedList.push(recorded);
    onProgress?.(i + 1, pool.length, recorded);
  }

  return getGeminiKeysPool();
};

/**
 * Intelligent local text transformer — high-quality offline fallback
 * Uses NLP-inspired heuristics to produce genuinely useful output
 */
export const localTransform = (text: string, action: WritingToolAction): string => {
  const rawLines = text.split('\n');
  const lines = rawLines.map((l) => l.trim()).filter(Boolean);

  // Helper: strip checklist/bullet prefix
  const cleanLine = (l: string): string =>
    l
      .replace(/^[-*•]\s*/, '')
      .replace(/^\[[ xX]\]\s*/i, '')
      .replace(/^\d+\.\s+/, '')
      .trim();

  // Helper: Vietnamese sentence detection — ends with ? ! . or newline before capital
  const splitIntoSentences = (txt: string): string[] => {
    return txt
      .replace(/([.!?。？！])\s+/g, '$1\n')
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.length > 2);
  };

  // Helper: detect important lines — lines with numbers, dates, amounts, or long content
  const isImportantLine = (l: string): boolean =>
    /[\d,]+/.test(l) || // numbers
    /\d{1,2}\/\d{1,2}/.test(l) || // dates
    /đồng|vnđ|triệu|tỷ|usd|\$|kg|tấn|sản phẩm|nhà cung cấp|đơn hàng|hợp đồng|deadline|hạn/i.test(l) ||
    l.length > 40;

  switch (action) {
    case 'summarize': {
      // Multi-pass extraction: pick important lines, avoid duplicates
      const important = lines.filter(isImportantLine).slice(0, 8);
      const fallback = lines.slice(0, 5);
      const selected = important.length >= 2 ? important : fallback;
      return selected.map((l) => `• ${cleanLine(l)}`).join('\n') || text;
    }

    case 'keypoints': {
      // Smart extraction: prioritize numbered items, action verbs, then general lines
      const numbered = lines.filter((l) => /^\d+[\.\)]\s/.test(l.trim())).map(cleanLine);
      const actionLines = lines
        .filter((l) => /cần|phải|nên|đảm bảo|thực hiện|hoàn thành|kiểm tra|xem xét|báo cáo|liên hệ|gửi|nhận/i.test(l))
        .map(cleanLine);
      const valuableLines = lines.filter(isImportantLine).map(cleanLine);

      // Merge and deduplicate (priority: numbered > action > valuable)
      const allCandidates = [...new Set([...numbered, ...actionLines, ...valuableLines])];
      const keyPoints = allCandidates.slice(0, 7);
      const fallbackPoints = lines.slice(0, 5).map(cleanLine);
      const final = keyPoints.length >= 1 ? keyPoints : fallbackPoints;

      return final.map((p, i) => `${i + 1}. ${p}`).join('\n') || text;
    }

    case 'professional': {
      // Viết lại trang trọng, sạch sẽ, chuẩn mực văn phong công vụ/kinh doanh
      const cleanBase = localTransform(text, 'proofread');
      const cleanLines = cleanBase.split('\n').map((l) => l.trim()).filter(Boolean);
      return cleanLines
        .map((l) => {
          let line = l;
          // Chuẩn hóa từ ngữ trang trọng
          line = line
            .replace(/\b(em|tớ|tui|mình)\b/gi, 'Tôi')
            .replace(/\b(bạn|cậu|đằng ấy)\b/gi, 'Quý đối tác / Anh/Chị')
            .replace(/\b(ko|k|hem)\b/gi, 'không')
            .replace(/\b(đc|dc)\b/gi, 'được')
            .replace(/\b(nhé|nha|nghen)\b/gi, 'trân trọng')
            .replace(/\b(ok|okie|oke)\b/gi, 'đồng ý xác nhận')
            .trim();
          const cap = line.charAt(0).toUpperCase() + line.slice(1);
          return /[.!?…]$/.test(cap) ? cap : `${cap}.`;
        })
        .join('\n') || text;
    }

    case 'concise': {
      // Shorten: remove filler words, trim repeated phrases, keep key info — KHÔNG kèm đếm từ
      const fillerPattern = /\b(hôm nay|ngày mai|vui lòng|cần phải|chú ý rằng|lưu ý rằng|thật ra|thực ra|về cơ bản|thực tế là|đúng là|rất là|cực kỳ|vô cùng|thực sự là|nói chung là)\s*/gi;
      const redundantPatterns = /\s+(để mà|cho nên|vì vậy|do đó)\s+/gi;
      const shortened = lines.map((l) => {
        const clean = cleanLine(l)
          .replace(fillerPattern, '')
          .replace(redundantPatterns, ' ')
          .replace(/\s{2,}/g, ' ')
          .trim();
        if (clean.length > 90) {
          const cutAt = clean.indexOf(',', 55);
          return cutAt > 0 ? clean.substring(0, cutAt) + '.' : clean.substring(0, 90) + '...';
        }
        return clean;
      }).filter(Boolean);

      return shortened.join('\n') || text.trim();
    }

    case 'proofread': {
      let clean = text;

      // 1. Common Vietnamese typing mistakes, tone inversions & phonetic misspellings
      const phraseReplacements: [RegExp, string][] = [
        // Phrasal typos & idioms
        [/\bchai\s+tay\b/gi, 'chia tay'],
        [/\bbắt\s+chai\b/gi, 'bắt tay'],
        [/\bchia\s+xẻ\b/gi, 'chia sẻ'],
        [/\bsẽ\s+chia\b/gi, 'sẻ chia'],
        [/\bsơ\s+xài\b/gi, 'sơ sài'],
        [/\bxúc\s+tích\b/gi, 'súc tích'],
        [/\bthăm\s+quan\b/gi, 'tham quan'],
        [/\bsắp\s+sếp\b/gi, 'sắp xếp'],
        [/\bbổ\s+xung\b/gi, 'bổ sung'],
        [/\bcọ\s+sát\b/gi, 'cọ xát'],
        [/\bchuẩn\s+đoán\b/gi, 'chẩn đoán'],
        [/\bgiành\s+dụm\b/gi, 'dành dụm'],
        [/\bvô\s+hình\s+chung\b/gi, 'vô hình trung'],
        [/\bđều\s+tra\b/gi, 'điều tra'],
        [/\bchính\s+sách\s+ưu\s+đãi\b/gi, 'chính sách ưu đãi'],

        // Context-aware words & missing/wrong tones
        [/\bhiêu\b/gi, 'hiểu'],
        [/\bhỉu\b/gi, 'hiểu'],
        [/\bnhìu\b/gi, 'nhiều'],
        [/\bchìu\b/gi, 'chiều'],
        [/\biu\b/gi, 'yêu'],
        [/\bbùn\b/gi, 'buồn'],
        [/\brùi\b/gi, 'rồi'],
        [/\bwa\b/gi, 'quá'],
        [/\bbik\b/gi, 'biết'],
        [/\bbit\b/gi, 'biết'],
        [/\bthik\b/gi, 'thích'],
        [/\blun\b/gi, 'luôn'],
        [/\btks\b/gi, 'cảm ơn'],
        [/\bcmon\b/gi, 'cảm ơn'],
        [/\bokie\b/gi, 'đồng ý'],
        [/\boke\b/gi, 'đồng ý'],
        [/\bchx\b/gi, 'chưa'],
        [/\bms\b/gi, 'mới'],
        [/\blm\b/gi, 'làm'],
        [/\bng\b/gi, 'người'],
        [/\bnhg\b/gi, 'nhưng'],
        [/\btrc\b/gi, 'trước'],
        [/\bchac\b/gi, 'chắc'],
        [/\btui\b/gi, 'tôi'],
        [/\bko\b/gi, 'không'],
        [/\bk\b/gi, 'không'],
        [/\bdc\b/gi, 'được'],
        [/\bđc\b/gi, 'được'],
        [/\bvs\b/gi, 'với'],
        [/\bmk\b/gi, 'mình'],
        [/\bbn\b/gi, 'bạn'],
        [/\bcx\b/gi, 'cũng'],
        [/\bbt\b/gi, 'bình thường'],
        [/\bntn\b/gi, 'như thế nào'],
        [/\bj\b/gi, 'gì'],
        [/\bz\b/gi, 'vậy'],
        // Common typos in procurement & Vietnamese typing
        [/\bsai\s+xót\b/gi, 'sai sót'],
        [/\bxai\s+xót\b/gi, 'sai sót'],
        [/\bgủi\b/gi, 'gửi'],
        [/\bgiử\b/gi, 'giữ'],
        [/\bkiễm\s+tra\b/gi, 'kiểm tra'],
        [/\bbáo\s+cáp\b/gi, 'báo cáo'],
        [/\bxử\s+lí\b/gi, 'xử lý'],
        [/\bliên\s+hẹ\b/gi, 'liên hệ'],
        [/\bkế\s+hoạc\b/gi, 'kế hoạch'],
        [/\bthu\s+muaa\b/gi, 'thu mua'],
        [/\btập\s+chung\b/gi, 'tập trung'],
        [/\bxuất\s+săc\b/gi, 'xuất sắc'],
        [/\bthời\s+hạng\b/gi, 'thời hạn'],
        [/\bhạn\s+trót\b/gi, 'hạn chót'],
        [/\bhoàng\s+thành\b/gi, 'hoàn thành'],
        [/\bsản\s+phẫm\b/gi, 'sản phẩm'],
        [/\bđơn\s+hang\b/gi, 'đơn hàng'],
        [/\bnhà\s+cung\s+câp\b/gi, 'nhà cung cấp'],
        [/\brút\s+cục\b/gi, 'rốt cuộc'],
        // Unaccented common phrases & folk verses
        [/\bcon\s+co\s+ma\s+di\s+an\s+dem\b/gi, 'Con cò mà đi ăn đêm'],
        [/\bcon\s+cò\s+mà\s+đi\s+ăn\s+đêm\b/gi, 'Con cò đi ăn đêm'],
        [/\bdau\s+long\s+co\s+con\b/gi, 'Đau lòng cò con'],
        [/\bkheo\s+sa\s+xuong\s+ho\b/gi, 'Khéo sa xuống hố'],
        [/\bxin\s+chao\b/gi, 'xin chào'],
        [/\bcam\s+on\b/gi, 'cảm ơn'],
        [/\bkhong\s+co\s+gi\b/gi, 'không có gì'],
        [/\bhen\s+gap\s+lai\b/gi, 'hẹn gặp lại'],
        // Proper nouns in Vietnamese
        [/\bviệt\s+nam\b/gi, 'Việt Nam'],
        [/\bhà\s+nội\b/gi, 'Hà Nội'],
        [/\btp\.?\s*hcm\b|\bsài\s+gòn\b/gi, 'TP. Hồ Chí Minh'],
        [/\bđà\s+nẵng\b/gi, 'Đà Nẵng'],
        [/\bhải\s+phòng\b/gi, 'Hải Phòng'],
        [/\bcần\s+thơ\b/gi, 'Cần Thơ'],
      ];

      for (const [pattern, replacement] of phraseReplacements) {
        clean = clean.replace(pattern, replacement);
      }

      // 2. Fix Vietnamese spacing & punctuation
      clean = clean
        .replace(/\s+([,.:;!?])/g, '$1')             // Xóa khoảng trắng trước dấu câu
        .replace(/([,.:;!?])(?=[^\s\d\n])/g, '$1 ')   // Thêm khoảng trắng sau dấu câu
        .replace(/\s{2,}/g, ' ')                       // Gộp nhiều khoảng trắng thành 1
        .trim();

      // 3. Capitalize start of text and after sentence-ending punctuation
      if (clean.length > 0) {
        clean = clean.charAt(0).toUpperCase() + clean.slice(1);
      }
      clean = clean.replace(/([.!?]\s+)([a-zà-ỹ])/g, (_, p1, p2) => p1 + p2.toUpperCase());

      // 4. Ensure complete sentences end with punctuation
      if (clean.length > 0 && !/[.!?…]$/.test(clean)) {
        clean += '.';
      }

      return clean;
    }

    case 'expand': {
      const trimmedText = text.trim();
      if (!trimmedText) return '';
      const cleanBase = localTransform(trimmedText, 'proofread');
      const rawLines = cleanBase.split('\n').map((l) => l.trim()).filter(Boolean);

      const expandSingleSentence = (sentence: string): string => {
        const clean = sentence.replace(/[.!?…]+$/, '').trim();
        if (!clean) return '';
        const lower = clean.toLowerCase();

        // 1. Procurement / Purchasing / Orders / Supplies
        if (/(?:mua|nhập|đặt hàng|báo giá|vật tư|thiết bị|hàng hóa|văn phòng phẩm|nhà cung cấp|ncc|hợp đồng|đơn hàng)/i.test(lower)) {
          if (/mua|đặt/i.test(lower) && !/báo giá|khảo sát|liên hệ/i.test(lower)) {
            return `${clean}, chủ động liên hệ nhà cung cấp uy tín để lấy báo giá cạnh tranh và kiểm tra kỹ số lượng, thông số kỹ thuật trước khi phê duyệt đặt hàng.`;
          }
          return `${clean}, đồng thời rà soát lại dự toán ngân sách, tiến độ giao hàng dự kiến và đảm bảo các tiêu chuẩn nghiệm thu cần thiết.`;
        }

        // 2. Inspection / Quality Control / Auditing / Checking
        if (/(?:kiểm tra|rà soát|đánh giá|nghiệm thu|review|soát lỗi|kiểm kê|đối chiếu)/i.test(lower)) {
          return `${clean}, đối chiếu chi tiết theo từng tiêu chí chất lượng và lập biên bản ghi nhận cụ thể các hạng mục đạt chuẩn hoặc cần khắc phục.`;
        }

        // 3. Meetings / Calls / Discussions / Contact
        if (/(?:họp|gặp|trao đổi|liên hệ|gọi|thảo luận|thống nhất|hẹn)/i.test(lower)) {
          return `${clean}, chuẩn bị trước nội dung trọng tâm cần trao đổi và ghi chép lại kết luận sau cuộc họp để các bên phối hợp triển khai thuận tiện.`;
        }

        // 4. Reporting / Submitting / Documentation / Planning
        if (/(?:báo cáo|gửi|soạn|lập kế hoạch|kế hoạch|tài liệu|hồ sơ|tổng hợp)/i.test(lower)) {
          return `${clean}, bảo đảm số liệu được cập nhật chuẩn xác, định dạng rõ ràng và gửi đến các bên liên quan đúng thời hạn quy định.`;
        }

        // 5. Daily Life / Personal / Food / Leisure / Travel
        if (/(?:ăn|uống|cà phê|cafe|trà|cơm|bún|phở|du lịch|nghỉ ngơi|chơi|sách|xem phim)/i.test(lower)) {
          return `${clean}, lựa chọn không gian và thời điểm phù hợp để có trải nghiệm thoải mái và trọn vẹn nhất.`;
        }

        // 6. Generic natural elaboration based on length
        if (clean.length < 35) {
          return `${clean}, chuẩn bị kỹ các bước cần thiết và lưu ý theo dõi để đạt kết quả tốt nhất.`;
        }
        return `${clean}, bảo đảm thực hiện đầy đủ các yêu cầu và cập nhật thông tin kịp thời khi có thay đổi.`;
      };

      const expanded = rawLines.map(expandSingleSentence);
      return expanded.join('\n') || cleanBase;
    }

    case 'action_items': {
      const actionableVerbRegex = /^(?:cần|phải|hãy|nên|mua|bán|gửi|nhận|kiểm tra|rà soát|liên hệ|gọi|họp|báo cáo|hoàn thành|thực hiện|lập|soạn|xác nhận|cập nhật|theo dõi|đôn đốc|thanh toán|ký|duyệt|chuẩn bị|đặt|chuyển|xử lý|nghiệm thu|đánh giá|tìm|thảo luận|triển khai|tổng hợp|chốt|thống nhất|in|gặp|hẹn|nhắc|sửa|tạo|nộp|đăng ký|sắp xếp|check|send|buy|order|review|call|meet|update|complete|prepare|submit|contact|create|fix)\b/i;

      const allLines = lines.length > 1 ? lines : splitIntoSentences(text);
      const actionCandidates: string[] = [];

      for (const line of allLines) {
        const cleaned = cleanLine(line);
        if (!cleaned) continue;

        // Numbered line (e.g. 1. or 1)) or bullet
        const isNumberedOrBullet = /^(?:\d+[\.\)]|[-*•])\s+/.test(line.trim());
        // Starts with action verb or modal verb
        const startsWithVerb = actionableVerbRegex.test(cleaned);

        if (isNumberedOrBullet || startsWithVerb) {
          actionCandidates.push(cleaned);
        }
      }

      // If actionable items detected, use them. If none matched, use non-empty clean lines.
      const chosenItems = actionCandidates.length > 0 ? actionCandidates : lines.map(cleanLine).filter(Boolean);
      const items = chosenItems.map((item) => `- [ ] ${item}`).join('\n');
      return items || '- [ ] ' + text.trim();
    }

    case 'translate_en': {
      return offlineDictionaryTranslate(text, 'en');
    }

    case 'translate_vi': {
      return offlineDictionaryTranslate(text, 'vi');
    }

    default:
      return text;
  }
};

/**
 * Execute Apple Intelligence Writing Tool
 * Multi-tier pipeline with automatic backup keys failover:
 * 1. Try Backend AI Proxy (/api/ai/writing-tool) with all configured active keys
 * 2. Try Direct Browser Google Gemini API iterating through active backup keys
 * 3. Fallback to resilient local offline NLP engine / Free Translate API
 */
export const runWritingTool = async (
  text: string,
  action: WritingToolAction,
  signal?: AbortSignal
): Promise<{ result: string; usedGemini: boolean; needsApiKey?: boolean; usedFallbackKey?: boolean; usedKeyName?: string }> => {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Nội dung ghi chú đang trống');
  }

  const activeKeys = getActiveGeminiKeys();
  const rawKeyStrings = activeKeys.map((k) => k.key.trim()).filter(Boolean);

  // Tier 1: Try backend AI endpoint (passes full keys pool for seamless failover)
  try {
    const backendRes = await callBackendWritingTool(trimmed, action, rawKeyStrings, signal);
    if (backendRes?.result) {
      const sanitized = sanitizeAiWritingOutput(backendRes.result);
      const usedIndex = backendRes.usedKeyIndex ?? 0;
      const keyObj = activeKeys[usedIndex];
      if (backendRes.keyAttempts && backendRes.keyAttempts.length > 0) {
        applyBackendKeyAttempts(activeKeys, backendRes.keyAttempts, true);
      } else if (keyObj) {
        recordApiKeyRuntimeOutcome(keyObj.id, {
          status: 'active',
          httpStatus: 200,
          model: backendRes.model || keyObj.model,
          message: `Hoạt động thực tế${backendRes.model ? ` (${backendRes.model})` : ''}.`,
          usedNow: true,
          checkedNow: true,
        });
      }
      return {
        result: sanitized,
        usedGemini: true,
        usedFallbackKey: Boolean(backendRes.fallbackKeyUsed),
        usedKeyName: keyObj?.name,
      };
    }
  } catch (backendErr: any) {
    if (signal?.aborted) throw backendErr;
    const attemptsFromErr = backendErr?.response?.data?.keyAttempts || backendErr?.keyAttempts;
    if (Array.isArray(attemptsFromErr) && attemptsFromErr.length > 0) {
      applyBackendKeyAttempts(activeKeys, attemptsFromErr, true);
    }
    console.warn('Backend AI writing tool failed or not configured, trying direct API:', backendErr?.message);
  }

  // Tier 2: Try direct browser Gemini API with active keys pool failover
  if (activeKeys.length > 0) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const systemInstruction =
      'Bạn là công cụ xử lý văn bản Apple Intelligence thông minh.\n' +
      'YÊU CẦU BẮT BUỘC:\n' +
      '1. Đầu ra PHẢI LÀ MỘT VĂN BẢN HOÀN CHỈNH, MẠCH LẠC, ĐẦY ĐỦ, ĐỌC LIỀN TỪ ĐẦU ĐẾN CUỐI ĐỂ NGƯỜI DÙNG CÓ THỂ THAY THẾ VÀO GHI CHÚ VÀ SỬ DỤNG ĐƯỢC NGAY LẬP TỨC.\n' +
      '2. TUYỆT ĐỐI KHÔNG trả về danh sách đối chiếu thay đổi (KHÔNG viết dạng `* \'cũ\' -> mới`), KHÔNG liệt kê từng từ thay thế, KHÔNG kèm lời bình luận hay chú thích.\n' +
      '3. Tuyệt đối KHÔNG kèm giải thích, KHÔNG tiêu đề, KHÔNG lời chào/kết ngoài nội dung văn bản.\n' +
      '4. Tuyệt đối KHÔNG phân tích cấu trúc prompt, KHÔNG in các nhãn "* Input:", "* Goal:", "* Constraint", "Analysis:" hoặc các bước suy luận.';

    let prompt = '';
    if (action === 'summarize') {
      prompt = `Hãy tóm tắt cô đọng đúng bản chất các thông tin cốt lõi (Ai, làm gì, khi nào, số lượng, lưu ý chính) của nội dung sau thành một bản tóm tắt hoàn chỉnh bằng tiếng Việt:\n\n${trimmed}`;
    } else if (action === 'keypoints') {
      prompt = `Hãy rút ra các ý chính mấu chốt quan trọng nhất từ văn bản sau bằng tiếng Việt, đánh số thứ tự 1, 2, 3... rõ ràng, ngắn gọn và đi thẳng vào trọng tâm:\n\n${trimmed}`;
    } else if (action === 'professional') {
      prompt = `Hãy viết lại toàn bộ văn bản sau thành một bức thư/email/văn bản hoàn chỉnh theo chuẩn văn phong công vụ, thương mại trang trọng, lịch sự và chuẩn mực tiếng Việt. BẢO TOÀN cấu trúc phân đoạn và thông tin cốt lõi (PO, số lượng, giá, thời hạn...), nhưng trau chuốt câu từ trang trọng. Trả về DUY NHẤT toàn văn bản đã viết lại hoàn chỉnh để người dùng có thể gửi ngay:\n\n${trimmed}`;
    } else if (action === 'concise') {
      prompt = `Hãy viết lại toàn bộ văn bản sau thành một văn bản hoàn chỉnh thật ngắn gọn, súc tích bằng tiếng Việt, giản lược tối đa các từ đệm, trạng từ thừa, cụm từ lặp lại, giữ nguyên 100% cốt lõi thông tin. Trả về DUY NHẤT toàn văn bản hoàn chỉnh đã rút gọn để người dùng có thể sử dụng ngay:\n\n${trimmed}`;
    } else if (action === 'proofread') {
      prompt = `Hãy sửa đúng chính tả tiếng Việt, chuẩn hóa dấu thanh, dấu câu, ngắt câu, viết hoa đầu câu trong văn bản sau mà KHÔNG làm thay đổi cấu trúc hay ý nghĩa câu. Trả về DUY NHẤT toàn bộ văn bản hoàn chỉnh sau khi sửa để người dùng có thể thay thế sử dụng ngay (TUYỆT ĐỐI KHÔNG liệt kê danh sách từ thay thế dạng A -> B):\n\n${trimmed}`;
    } else if (action === 'expand') {
      prompt = `Hãy phát triển câu từ tự nhiên, mạch lạc, bám sát ngữ cảnh thực tế của câu gốc bằng tiếng Việt (không dùng mẫu câu máy móc hay văn mẫu rập khuôn). Trả về DUY NHẤT toàn văn bản hoàn chỉnh đã mở rộng để người dùng có thể sử dụng ngay:\n\n${trimmed}`;
    } else if (action === 'action_items') {
      prompt = `Hãy trích xuất chính xác các hành động hoặc đầu việc cần thực hiện từ văn bản sau thành định dạng danh sách việc cần làm '- [ ] [Hành động cụ thể]':\n\n${trimmed}`;
    } else if (action === 'translate_en') {
      prompt = `Hãy dịch toàn bộ nội dung sau sang một văn bản tiếng Anh hoàn chỉnh, chuẩn, tự nhiên, chính xác cả về thuật ngữ kinh doanh/thu mua và đời sống để người dùng có thể sử dụng ngay:\n\n${trimmed}`;
    } else if (action === 'translate_vi') {
      prompt = `Hãy dịch toàn bộ nội dung sau sang một văn bản tiếng Việt hoàn chỉnh, mượt mà, thuần Việt, chuẩn ngữ pháp để người dùng có thể sử dụng ngay:\n\n${trimmed}`;
    } else {
      prompt = `Hãy sửa đúng chính tả tiếng Việt, chuẩn hóa dấu thanh, dấu câu, ngắt câu, viết hoa đầu câu trong văn bản sau mà KHÔNG làm thay đổi cấu trúc hay ý nghĩa câu. Trả về DUY NHẤT toàn văn bản hoàn chỉnh sau khi sửa để người dùng có thể sử dụng ngay:\n\n${trimmed}`;
    }

    // Helper function to call appropriate API provider
    const callProviderApi = async (
      keyItem: GeminiKeyItem,
      pr: string,
      sig?: AbortSignal
    ): Promise<{ text: string; model?: string; endpointType?: ApiKeyEndpointType }> => {
      const cleanKey = keyItem.key.trim();
      const prov = keyItem.provider || detectProvider(cleanKey);

      if (prov === 'claude' || cleanKey.startsWith('sk-ant-')) {
        const err: any = new Error('Khóa Anthropic Claude cần kết nối qua máy chủ proxy (/api/ai/writing-tool).');
        err.httpStatus = 0;
        throw err;
      }

      if (prov === 'deepseek' || (cleanKey.startsWith('sk-') && !cleanKey.startsWith('sk-ant-') && prov !== 'openai')) {
        const res = await fetch('https://api.deepseek.com/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cleanKey}`,
          },
          body: JSON.stringify({
            model: 'deepseek-chat',
            messages: [
              {
                role: 'system',
                content: systemInstruction,
              },
              { role: 'user', content: pr },
            ],
            temperature: 0.2,
          }),
          signal: sig,
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          const err: any = new Error(errData.error?.message || `Lỗi DeepSeek HTTP ${res.status}`);
          err.httpStatus = res.status;
          err.retryAfterHeader = res.headers?.get?.('retry-after') || null;
          throw err;
        }

        const data = await res.json();
        const text = data.choices?.[0]?.message?.content?.trim();
        if (!text) throw new Error('Không nhận được phản hồi từ DeepSeek');
        return { text: sanitizeAiWritingOutput(text), model: 'deepseek-chat' };
      }

      if (prov === 'openai') {
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cleanKey}`,
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            messages: [
              {
                role: 'system',
                content: systemInstruction,
              },
              { role: 'user', content: pr },
            ],
            temperature: 0.2,
          }),
          signal: sig,
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          const err: any = new Error(errData.error?.message || `Lỗi OpenAI HTTP ${res.status}`);
          err.httpStatus = res.status;
          err.retryAfterHeader = res.headers?.get?.('retry-after') || null;
          throw err;
        }

        const data = await res.json();
        const text = data.choices?.[0]?.message?.content?.trim();
        if (!text) throw new Error('Không nhận được phản hồi từ OpenAI');
        return { text: sanitizeAiWritingOutput(text), model: 'gpt-4o-mini' };
      }

      // Default: Google Gemini / Vertex Express
      return callGeminiApi(pr, cleanKey, systemInstruction, sig);
    };

    // Try keys sequentially until one succeeds
    for (let i = 0; i < activeKeys.length; i++) {
      const keyObj = activeKeys[i];
      try {
        const callRes = await callProviderApi(keyObj, prompt, signal);
        const cleanResult = sanitizeAiWritingOutput(callRes.text);
        recordApiKeyRuntimeOutcome(keyObj.id, {
          status: 'active',
          httpStatus: 200,
          model: callRes.model || keyObj.model,
          endpointType: callRes.endpointType,
          message: `Hoạt động thực tế${callRes.model ? ` (${callRes.model})` : ''}.`,
          usedNow: true,
          checkedNow: true,
        });
        return {
          result: cleanResult,
          usedGemini: true,
          usedFallbackKey: i > 0,
          usedKeyName: keyObj.name,
        };
      } catch (err: any) {
        if (signal?.aborted) throw err;
        const prov = keyObj.provider || detectProvider(keyObj.key);
        const label =
          prov === 'openai'
            ? 'OpenAI'
            : prov === 'deepseek'
            ? 'DeepSeek'
            : prov === 'claude'
            ? 'Anthropic Claude'
            : isVertexExpressKey(keyObj.key)
            ? 'Vertex AI Express'
            : 'Google Gemini';
        const classified = classifyApiKeyError(
          typeof err?.httpStatus === 'number' ? err.httpStatus : 0,
          err?.message,
          err,
          label,
          err?.retryAfterHeader || null
        );
        recordApiKeyRuntimeOutcome(keyObj.id, {
          status: classified.status,
          httpStatus: classified.httpStatus,
          retryAfterSeconds: classified.retryAfterSeconds,
          message: classified.message,
          usedNow: true,
          checkedNow: true,
        });
        console.warn(`Key #${i + 1} (${keyObj.name}) failed, attempting next key in pool...`, err?.message);
      }
    }
  }

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  // Tier 3: Instant translation using free public Google Translate endpoint (100% reliable)
  if (action === 'translate_en' || action === 'translate_vi') {
    const targetLang = action === 'translate_vi' ? 'vi' : 'en';
    const translated = await freeTranslate(trimmed, targetLang);
    return { result: translated, usedGemini: false };
  }

  // Tier 4: Resilient offline NLP transformer
  const result = localTransform(trimmed, action);
  return { result, usedGemini: false, needsApiKey: activeKeys.length === 0 };
};

/**
 * Direct browser Gemini Vision OCR call
 */
export const extractTextFromImageDirect = async (
  imageDataUrl: string,
  apiKey: string,
  signal?: AbortSignal
): Promise<{ text: string; model: string; endpointType: ApiKeyEndpointType }> => {
  const dataUrlMatch = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
  if (!dataUrlMatch) throw new Error('Định dạng ảnh không hợp lệ');
  const mimeType = dataUrlMatch[1];
  const base64Data = dataUrlMatch[2];

  const cleanKey = apiKey.trim();
  const useVertex = isVertexExpressKey(cleanKey);
  const models = useVertex ? [...FALLBACK_STABLE_FLASH_MODELS] : await discoverBestFlashModels(cleanKey);
  let lastErr: any = null;

  const ocrPrompt =
    'Bạn là chuyên gia OCR văn bản chuyên nghiệp. Hãy trích xuất TOÀN BỘ nội dung chữ/văn bản xuất hiện trong hình ảnh một cách đầy đủ và chính xác 100%:\n- Nhận diện chính xác từng từ tiếng Việt có dấu, số hiệu, mã chứng từ (PO, SKU), ngày tháng, giờ giấc, tên riêng, email, số điện thoại.\n- Giữ nguyên trật tự trên-dưới, cấu trúc từng dòng, đoạn văn và các danh sách có đánh số.\n- Không tự ý tóm tắt, không sửa từ, không bỏ qua các dòng chữ nhỏ, chữ ký hay ghi chú ở cuối.\n- Nếu trong ảnh hoàn toàn không có bất kỳ ký tự chữ hay số nào, hãy trả về chính xác: [KHÔNG CÓ VĂN BẢN]\n- Chỉ trả về duy nhất nội dung văn bản thuần túy được trích xuất, tuyệt đối không thêm lời mở đầu hay giải thích.';

  for (const model of models) {
    try {
      const url = buildDirectGeminiUrl(model, cleanKey, useVertex);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: ocrPrompt },
                {
                  inlineData: {
                    mimeType,
                    data: base64Data,
                  },
                },
              ],
            },
          ],
          generationConfig: buildGeminiGenerationConfig(model, {
            temperature: 0.1,
            maxOutputTokens: 4096,
          }),
        }),
        signal,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        const e: any = new Error(err.error?.message || `HTTP ${res.status}`);
        e.httpStatus = res.status;
        e.retryAfterHeader = res.headers?.get?.('retry-after') || null;
        lastErr = e;
        if (res.status === 401 || res.status === 403) break;
        continue;
      }

      const data = await res.json();
      const extracted = extractGeminiCandidateText(data);
      return {
        text: extracted,
        model,
        endpointType: useVertex ? 'vertex_express' : 'google_ai_studio',
      };
    } catch (err: any) {
      if (signal?.aborted) throw err;
      lastErr = err;
    }
  }

  throw lastErr || new Error('Không thể trích xuất văn bản từ ảnh');
};

/**
 * Trích xuất nội dung văn bản từ ảnh (OCR) sử dụng danh sách Khóa API với cơ chế dự phòng tự động
 */
export const extractTextFromImageWithFailover = async (
  imageDataUrl: string,
  signal?: AbortSignal
): Promise<{ success: boolean; text: string; model?: string; noText?: boolean; usedKeyName?: string; fallbackKeyUsed?: boolean }> => {
  const activeKeys = getActiveGeminiKeys();

  // Lọc các khóa hỗ trợ Vision (ưu tiên Gemini keys: AIzaSy, AQ. hoặc provider gemini)
  const visionCandidates = activeKeys.filter(
    (k) => k.provider === 'gemini' || k.key.trim().startsWith('AIzaSy') || k.key.trim().startsWith('AQ.') || !k.key.trim().startsWith('sk-')
  );
  const candidateKeys = visionCandidates.length > 0 ? visionCandidates : activeKeys;
  const rawVisionKeyStrings = candidateKeys.map((k) => k.key.trim()).filter(Boolean);

  let lastErr = '';

  // Tier 1: Trực tiếp gọi Google Gemini Vision từ trình duyệt (hoạt động 100% không phụ thuộc máy chủ backend)
  for (let i = 0; i < candidateKeys.length; i++) {
    const keyObj = candidateKeys[i];
    if (keyObj.provider === 'gemini' || keyObj.key.trim().startsWith('AIzaSy') || keyObj.key.trim().startsWith('AQ.') || !keyObj.key.trim().startsWith('sk-')) {
      try {
        const directRes = await extractTextFromImageDirect(imageDataUrl, keyObj.key, signal);
        recordApiKeyRuntimeOutcome(keyObj.id, {
          status: 'active',
          httpStatus: 200,
          model: directRes.model,
          endpointType: directRes.endpointType,
          message: `Hoạt động thực tế (${directRes.model}).`,
          usedNow: true,
          checkedNow: true,
        });

        if (!directRes.text || directRes.text === '[KHÔNG CÓ VĂN BẢN]') {
          return {
            success: true,
            text: '',
            model: directRes.model,
            noText: true,
            usedKeyName: keyObj.name,
            fallbackKeyUsed: i > 0,
          };
        }

        return {
          success: true,
          text: directRes.text,
          model: directRes.model,
          usedKeyName: keyObj.name,
          fallbackKeyUsed: i > 0,
        };
      } catch (err: any) {
        if (signal?.aborted) throw err;
        const classified = classifyApiKeyError(
          typeof err?.httpStatus === 'number' ? err.httpStatus : 0,
          err?.message,
          err,
          isVertexExpressKey(keyObj.key) ? 'Vertex AI Express' : 'Google Gemini',
          err?.retryAfterHeader || null
        );
        recordApiKeyRuntimeOutcome(keyObj.id, {
          status: classified.status,
          httpStatus: classified.httpStatus,
          retryAfterSeconds: classified.retryAfterSeconds,
          message: classified.message,
          usedNow: true,
          checkedNow: true,
        });
        lastErr = err?.message || 'Lỗi xử lý ảnh';
      }
    }
  }

  // Tier 2: Gọi thử qua endpoint backend proxy nếu có (hữu ích cho khóa AQ. Vertex Express gặp CORS trên trình duyệt)
  try {
    const res = await api.post(
      '/ai/extract-image-text',
      {
        imageDataUrl,
        apiKeys: rawVisionKeyStrings.length > 0 ? rawVisionKeyStrings : undefined,
        apiKey: rawVisionKeyStrings[0] || undefined,
      },
      { signal, suppressErrorToast: true }
    );

    if (res.data?.success) {
      const usedIndex = res.data.usedKeyIndex ?? 0;
      const keyObj = candidateKeys[usedIndex];
      if (Array.isArray(res.data.keyAttempts) && res.data.keyAttempts.length > 0) {
        applyBackendKeyAttempts(candidateKeys, res.data.keyAttempts, true);
      } else if (keyObj) {
        recordApiKeyRuntimeOutcome(keyObj.id, {
          status: 'active',
          httpStatus: 200,
          model: res.data.model || keyObj.model,
          message: `Hoạt động thực tế${res.data.model ? ` (${res.data.model})` : ''}.`,
          usedNow: true,
          checkedNow: true,
        });
      }
      return {
        success: true,
        text: res.data.text || '',
        model: res.data.model,
        noText: res.data.noText,
        usedKeyName: keyObj?.name,
        fallbackKeyUsed: Boolean(res.data.fallbackKeyUsed),
      };
    }
  } catch (backendErr: any) {
    if (signal?.aborted) throw backendErr;
    const attemptsFromErr = backendErr?.response?.data?.keyAttempts;
    if (Array.isArray(attemptsFromErr) && attemptsFromErr.length > 0) {
      applyBackendKeyAttempts(candidateKeys, attemptsFromErr, true);
    }
    console.warn('Backend proxy OCR unavailable, falling back:', backendErr?.message);
  }

  if (activeKeys.length === 0) {
    throw new Error('Chưa cấu hình API Key. Vui lòng cài đặt khóa API trong Cài đặt → API Key.');
  }

  // Nếu tất cả các khóa đều là DeepSeek (chỉ text, không hỗ trợ Vision)
  const allTextOnly = activeKeys.every((k) => k.provider === 'deepseek' || k.key.trim().startsWith('sk-'));
  if (allTextOnly) {
    throw new Error('Tính năng quét chữ từ ảnh (OCR) cần khóa hỗ trợ hình ảnh (Google Gemini). Vui lòng thêm khóa Gemini trong Cài đặt → API Key.');
  }

  throw new Error(lastErr || 'Không thể trích xuất văn bản từ ảnh qua các khóa API hiện có');
};

const parseRefinedOcrLinesResponse = (rawText: string, expectedLength: number): string[] | null => {
  if (!rawText || typeof rawText !== 'string') return null;
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```') && cleaned.endsWith('```')) {
    cleaned = cleaned.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
  }
  try {
    const parsed = JSON.parse(cleaned);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.lines) ? parsed.lines : null;
    if (!arr || arr.length !== expectedLength) return null;
    if (!arr.every((item: any) => typeof item === 'string')) return null;
    return arr;
  } catch (_) {
    return null;
  }
};

/**
 * Hiệu đính dấu tiếng Việt & lỗi chính tả OCR theo từng dòng cho Live Text.
 * Luôn đảm bảo trả về mảng có ĐÚNG số phần tử bằng đầu vào để không lệch bounding box.
 * Trả về `null` một cách êm ái nếu không có API key hoặc có lỗi để Live Text không bị gián đoạn.
 */
export const refineOcrLinesWithAi = async (
  lines: string[],
  signal?: AbortSignal
): Promise<string[] | null> => {
  if (signal?.aborted) return null;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > 200) return null;

  const activeKeys = getActiveGeminiKeys();
  const geminiKeyItems = activeKeys.filter(
    (k) =>
      k.provider === 'gemini' ||
      k.key.trim().startsWith('AIzaSy') ||
      k.key.trim().startsWith('AQ.') ||
      !k.key.trim().startsWith('sk-')
  );
  const rawGeminiKeys = geminiKeyItems.map((k) => k.key.trim()).filter(Boolean);

  // Tier 1: Backend proxy (/api/ai/refine-ocr-lines) unless marked unavailable
  if (!isBackendTemporarilyUnavailable()) {
    try {
      const res = await api.post(
        '/ai/refine-ocr-lines',
        {
          lines,
          apiKeys: rawGeminiKeys.length > 0 ? rawGeminiKeys : undefined,
          apiKey: rawGeminiKeys[0] || undefined,
        },
        { signal, timeout: BACKEND_TIMEOUT_MS, suppressErrorToast: true }
      );
      if (
        res.data?.success &&
        Array.isArray(res.data.lines) &&
        res.data.lines.length === lines.length &&
        res.data.lines.every((l: any) => typeof l === 'string')
      ) {
        backendUnavailableUntil = 0;
        if (Array.isArray(res.data.keyAttempts) && res.data.keyAttempts.length > 0) {
          applyBackendKeyAttempts(geminiKeyItems, res.data.keyAttempts, true);
        } else if (geminiKeyItems[res.data.usedKeyIndex ?? 0]) {
          const usedKey = geminiKeyItems[res.data.usedKeyIndex ?? 0];
          recordApiKeyRuntimeOutcome(usedKey.id, {
            status: 'active',
            httpStatus: 200,
            model: res.data.model || usedKey.model,
            message: `Hoạt động thực tế${res.data.model ? ` (${res.data.model})` : ''}.`,
            usedNow: true,
            checkedNow: true,
          });
        }
        return res.data.lines;
      }
    } catch (err: any) {
      if (signal?.aborted) return null;
      const attemptsFromErr = err?.response?.data?.keyAttempts;
      if (Array.isArray(attemptsFromErr) && attemptsFromErr.length > 0) {
        applyBackendKeyAttempts(geminiKeyItems, attemptsFromErr, true);
      }
      markBackendUnavailableIfAppropriate(err);
    }
  }

  // Tier 2: Direct Gemini API fallback if user has an active Gemini key
  if (rawGeminiKeys.length === 0) return null;

  const systemInstruction =
    'Bạn là chuyên gia hiệu đính OCR tiếng Việt. Nhận một mảng JSON gồm N dòng OCR và sửa lỗi dấu tiếng Việt, lỗi chính tả do OCR. ' +
    'Trả về DUY NHẤT một mảng JSON gồm ĐÚNG N chuỗi theo thứ tự 1-1 với đầu vào. Tuyệt đối không gộp dòng, không tách dòng, không thêm/bớt phần tử, không giải thích.';
  const prompt = `Hiệu đính chính tả và dấu tiếng Việt cho đúng ${lines.length} dòng OCR sau và trả về mảng JSON gồm đúng ${lines.length} phần tử:\n${JSON.stringify(lines)}`;

  for (const keyItem of geminiKeyItems.slice(0, 2)) {
    const apiKey = keyItem.key.trim();
    const useVertex = isVertexExpressKey(apiKey);
    if (signal?.aborted) return null;
    try {
      const models = (useVertex ? [...FALLBACK_STABLE_FLASH_MODELS] : await discoverBestFlashModels(apiKey)).slice(0, 2);
      for (const model of models) {
        if (signal?.aborted) return null;
        try {
          const url = buildDirectGeminiUrl(model, apiKey, useVertex);
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemInstruction }] },
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: buildGeminiGenerationConfig(model, {
                temperature: 0.1,
                maxOutputTokens: 4096,
                responseMimeType: 'application/json',
              }),
            }),
            signal,
          });
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            const classified = classifyApiKeyError(
              res.status,
              errData.error?.message || `HTTP ${res.status}`,
              null,
              useVertex ? 'Vertex AI Express' : 'Google Gemini',
              res.headers?.get?.('retry-after') || null
            );
            recordApiKeyRuntimeOutcome(keyItem.id, {
              status: classified.status,
              httpStatus: classified.httpStatus,
              retryAfterSeconds: classified.retryAfterSeconds,
              message: classified.message,
              usedNow: true,
              checkedNow: true,
            });
            if (classified.status === 'invalid') break;
            continue;
          }
          const data = await res.json();
          const rawText = extractGeminiCandidateText(data);
          const refined = parseRefinedOcrLinesResponse(rawText, lines.length);
          if (refined) {
            recordApiKeyRuntimeOutcome(keyItem.id, {
              status: 'active',
              httpStatus: res.status,
              model,
              endpointType: useVertex ? 'vertex_express' : 'google_ai_studio',
              message: `Hoạt động thực tế (${model}).`,
              usedNow: true,
              checkedNow: true,
            });
            return refined;
          }
        } catch (err: any) {
          if (signal?.aborted) return null;
          const classified = classifyApiKeyError(0, err?.message, err, useVertex ? 'Vertex AI Express' : 'Google Gemini');
          recordApiKeyRuntimeOutcome(keyItem.id, {
            status: classified.status,
            httpStatus: classified.httpStatus,
            message: classified.message,
            usedNow: true,
            checkedNow: true,
          });
        }
      }
    } catch (_) {
      if (signal?.aborted) return null;
    }
  }

  return null;
};
