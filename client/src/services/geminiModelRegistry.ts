/**
 * Centralized Gemini Model Registry & Generation Config Builder (Client)
 * Supports Gemini 4 (Hydrogen/Neon/Carbon), Gemini 3.5 Flash-Lite, and legacy 2.5/2.0 models.
 */

export const EXCLUDED_GEMINI_MODEL_TOKENS = [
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

export const FALLBACK_STABLE_FLASH_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
];

export const isStableFlashGeminiModel = (name: string): boolean => {
  if (!name || typeof name !== 'string') return false;
  const clean = name.trim();
  if (!/^[a-zA-Z0-9._-]{1,120}$/.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (!lower.startsWith('gemini-')) return false;
  const verMatch = lower.match(/^gemini-(\d+(?:\.\d+)?)-/);
  if (!verMatch || parseFloat(verMatch[1]) < 3.1) return false;
  const isGen4Fast = /^gemini-4(?:\.\d+)?-(?:hydrogen|neon|carbon)(?:-|$)/.test(lower);
  if (!isGen4Fast && !lower.includes('flash')) return false;
  return !EXCLUDED_GEMINI_MODEL_TOKENS.some((token) => lower.includes(token));
};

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

    const getGen4Rank = (name: string): number => {
      const l = name.toLowerCase();
      if (l.includes('hydrogen')) return 0;
      if (l.includes('neon')) return 1;
      if (l.includes('carbon')) return 2;
      return 3;
    };
    if (verA >= 4 && verB >= 4) {
      const rA = getGen4Rank(a);
      const rB = getGen4Rank(b);
      if (rA !== rB) return rA - rB;
    }

    const aIsLite = a.toLowerCase().includes('lite') ? 1 : 0;
    const bIsLite = b.toLowerCase().includes('lite') ? 1 : 0;
    if (aIsLite !== bIsLite) {
      return aIsLite - bIsLite;
    }

    const aIsCanonical = /^gemini-\d+(?:\.\d+)?-(?:hydrogen|neon|carbon|flash(?:-lite)?)$/i.test(a) ? 0 : 1;
    const bIsCanonical = /^gemini-\d+(?:\.\d+)?-(?:hydrogen|neon|carbon|flash(?:-lite)?)$/i.test(b) ? 0 : 1;
    if (aIsCanonical !== bIsCanonical) {
      return aIsCanonical - bIsCanonical;
    }

    return a.localeCompare(b);
  });
};

export const buildGeminiGenerationConfig = (
  model: string,
  options: {
    temperature?: number;
    maxOutputTokens?: number;
    responseMimeType?: string;
    responseSchema?: Record<string, unknown>;
    thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  } = {}
) => {
  const {
    temperature = 0.2,
    maxOutputTokens = 2048,
    responseMimeType,
    responseSchema,
    thinkingLevel = 'low',
  } = options;
  const isGen4Or35 = /^gemini-(?:4|3\.5)/i.test(model || '');
  const is25 = /^gemini-2\.5/i.test(model || '');

  if (isGen4Or35) {
    const effectiveTokens =
      maxOutputTokens && maxOutputTokens <= 16
        ? maxOutputTokens
        : Math.max(maxOutputTokens || 2048, 4096);
    return {
      ...(typeof options.temperature === 'number' ? { temperature: options.temperature } : {}),
      maxOutputTokens: effectiveTokens,
      ...(responseMimeType ? { responseMimeType } : {}),
      ...(responseSchema ? { responseSchema } : {}),
      thinkingConfig: { thinkingLevel },
    };
  }

  return {
    temperature,
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(responseMimeType ? { responseMimeType } : {}),
    ...(responseSchema ? { responseSchema } : {}),
    ...(is25 ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
  };
};

export const isVertexExpressKey = (apiKey: string): boolean => {
  return typeof apiKey === 'string' && apiKey.trim().startsWith('AQ.');
};

export const getGeminiGenerateContentEndpoints = (apiKey: string): Array<(model: string) => string> => {
  if (isVertexExpressKey(apiKey)) {
    return [
      (m: string) =>
        `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`,
      (m: string) =>
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
    ];
  }
  return [
    (m: string) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
  ];
};

export const buildGeminiInteractionsPayload = (options: {
  model: string;
  input: string;
  systemInstruction?: string;
  previousInteractionId?: string;
  thinkingLevel?: 'low' | 'medium' | 'high';
  maxOutputTokens?: number;
}) => {
  const {
    model,
    input,
    systemInstruction,
    previousInteractionId,
    thinkingLevel = 'low',
    maxOutputTokens = 4096,
  } = options;
  return {
    model,
    input,
    ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
    ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : {}),
    generation_config: {
      thinking_level: thinkingLevel,
      max_output_tokens: maxOutputTokens,
    },
  };
};

export const extractGeminiInteractionsText = (data: any): string => {
  const outputs = Array.isArray(data?.outputs) ? data.outputs : [];
  const fromOutputs = outputs
    .filter((o: any) => o && (o.type === 'text' || typeof o.text === 'string'))
    .map((o: any) => o.text || '')
    .join('')
    .trim();
  if (fromOutputs) return fromOutputs;

  const steps = Array.isArray(data?.steps) ? data.steps : [];
  const fromSteps = steps
    .flatMap((step: any) => {
      if (Array.isArray(step?.outputs)) return step.outputs;
      if (Array.isArray(step?.content?.parts)) return step.content.parts;
      return step ? [step] : [];
    })
    .filter((part: any) => part && typeof part.text === 'string' && !part.thought)
    .map((part: any) => part.text || '')
    .join('')
    .trim();
  if (fromSteps) return fromSteps;

  return typeof data?.output?.text === 'string' ? data.output.text.trim() : '';
};
