import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

export interface DecryptedAiKeys {
  geminiApiKey?: string;
  geminiModel?: string;
  groqApiKey?: string;
  groqModel?: string;
  nvidiaApiKey?: string;
  nvidiaModel?: string;
  openaiApiKey?: string;
  openaiModel?: string;
  openaiBaseUrl?: string;
  usePersonalKeysOnly?: boolean;
}

export interface AiKeySummary {
  hasGeminiKey: boolean;
  geminiMasked?: string;
  geminiModel?: string;
  hasGroqKey: boolean;
  groqMasked?: string;
  groqModel?: string;
  hasNvidiaKey: boolean;
  nvidiaMasked?: string;
  nvidiaModel?: string;
  hasOpenaiKey: boolean;
  openaiMasked?: string;
  openaiModel?: string;
  openaiBaseUrl?: string;
  hasAnyCustomKey: boolean;
  usePersonalKeysOnly: boolean;
}

type StoredEncryptedRecord = {
  geminiApiKeyEnc?: string;
  geminiModel?: string;
  groqApiKeyEnc?: string;
  groqModel?: string;
  nvidiaApiKeyEnc?: string;
  nvidiaModel?: string;
  openaiApiKeyEnc?: string;
  openaiModel?: string;
  openaiBaseUrl?: string;
  usePersonalKeysOnly?: boolean;
};

function getDerivedSecretKey(): Buffer {
  const configured = process.env.AI_KEYS_ENCRYPTION_SECRET?.trim();
  if (process.env.NODE_ENV === 'production') {
    if (!configured || configured.length < 32) {
      throw new Error(
        'AI_KEYS_ENCRYPTION_SECRET must be set to a random value of at least 32 characters in production.',
      );
    }
    return createHash('sha256').update(configured).digest();
  }
  const secret =
    configured ||
    process.env.JWT_ACCESS_SECRET?.trim() ||
    'applypilot-byok-local-secret';
  return createHash('sha256').update(secret).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getDerivedSecretKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload: string | undefined): string | undefined {
  if (!payload || typeof payload !== 'string') return undefined;
  const parts = payload.split(':');
  if (parts.length !== 3) return undefined;
  try {
    const [ivHex, tagHex, encHex] = parts;
    const decipher = createDecipheriv(
      'aes-256-gcm',
      getDerivedSecretKey(),
      Buffer.from(ivHex, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(encHex, 'hex')),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  } catch {
    return undefined;
  }
}

export function maskSecret(plain: string | undefined): string | undefined {
  if (!plain) return undefined;
  const trimmed = plain.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function mergeEncryptedAiKeys(
  existingPreferences: unknown,
  incoming: Partial<DecryptedAiKeys>,
): Record<string, unknown> {
  const basePrefs =
    existingPreferences && typeof existingPreferences === 'object' && !Array.isArray(existingPreferences)
      ? { ...(existingPreferences as Record<string, unknown>) }
      : {};
  const existingEnc =
    basePrefs.aiKeysEnc && typeof basePrefs.aiKeysEnc === 'object'
      ? { ...(basePrefs.aiKeysEnc as StoredEncryptedRecord) }
      : {};

  const assignKey = (
    plainField: keyof Pick<
      DecryptedAiKeys,
      'geminiApiKey' | 'groqApiKey' | 'nvidiaApiKey' | 'openaiApiKey'
    >,
    encField: keyof Pick<
      StoredEncryptedRecord,
      'geminiApiKeyEnc' | 'groqApiKeyEnc' | 'nvidiaApiKeyEnc' | 'openaiApiKeyEnc'
    >,
  ) => {
    const val = incoming[plainField];
    if (val === undefined) return;
    const trimmed = typeof val === 'string' ? val.trim() : '';
    if (!trimmed) {
      delete existingEnc[encField];
    } else {
      existingEnc[encField] = encryptSecret(trimmed);
    }
  };

  assignKey('geminiApiKey', 'geminiApiKeyEnc');
  assignKey('groqApiKey', 'groqApiKeyEnc');
  assignKey('nvidiaApiKey', 'nvidiaApiKeyEnc');
  assignKey('openaiApiKey', 'openaiApiKeyEnc');

  const assignString = (
    field: 'geminiModel' | 'groqModel' | 'nvidiaModel' | 'openaiModel' | 'openaiBaseUrl',
  ) => {
    const val = incoming[field];
    if (val === undefined) return;
    const trimmed = typeof val === 'string' ? val.trim() : '';
    if (!trimmed) delete existingEnc[field];
    else existingEnc[field] = trimmed;
  };

  assignString('geminiModel');
  assignString('groqModel');
  assignString('nvidiaModel');
  assignString('openaiModel');
  assignString('openaiBaseUrl');

  if (incoming.usePersonalKeysOnly !== undefined) {
    existingEnc.usePersonalKeysOnly = Boolean(incoming.usePersonalKeysOnly);
  }

  basePrefs.aiKeysEnc = existingEnc;
  return basePrefs;
}

export function extractDecryptedAiKeys(preferences: unknown): DecryptedAiKeys {
  if (!preferences || typeof preferences !== 'object') return {};
  const enc = (preferences as { aiKeysEnc?: StoredEncryptedRecord }).aiKeysEnc;
  if (!enc || typeof enc !== 'object') return {};

  return {
    geminiApiKey: decryptSecret(enc.geminiApiKeyEnc),
    geminiModel: enc.geminiModel,
    groqApiKey: decryptSecret(enc.groqApiKeyEnc),
    groqModel: enc.groqModel,
    nvidiaApiKey: decryptSecret(enc.nvidiaApiKeyEnc),
    nvidiaModel: enc.nvidiaModel,
    openaiApiKey: decryptSecret(enc.openaiApiKeyEnc),
    openaiModel: enc.openaiModel,
    openaiBaseUrl: enc.openaiBaseUrl,
    usePersonalKeysOnly: Boolean(enc.usePersonalKeysOnly),
  };
}

export function summarizeAiKeys(preferences: unknown): AiKeySummary {
  const keys = extractDecryptedAiKeys(preferences);
  const hasAnyCustomKey = Boolean(
    keys.geminiApiKey || keys.groqApiKey || keys.nvidiaApiKey || keys.openaiApiKey,
  );
  return {
    hasGeminiKey: Boolean(keys.geminiApiKey),
    geminiMasked: maskSecret(keys.geminiApiKey),
    geminiModel: keys.geminiModel,
    hasGroqKey: Boolean(keys.groqApiKey),
    groqMasked: maskSecret(keys.groqApiKey),
    groqModel: keys.groqModel,
    hasNvidiaKey: Boolean(keys.nvidiaApiKey),
    nvidiaMasked: maskSecret(keys.nvidiaApiKey),
    nvidiaModel: keys.nvidiaModel,
    hasOpenaiKey: Boolean(keys.openaiApiKey),
    openaiMasked: maskSecret(keys.openaiApiKey),
    openaiModel: keys.openaiModel,
    openaiBaseUrl: keys.openaiBaseUrl,
    hasAnyCustomKey,
    usePersonalKeysOnly: Boolean(keys.usePersonalKeysOnly),
  };
}

export function sanitizeSettingsForClient<
  T extends { automationMode: string; aiProvider: string; preferences?: unknown } | null | undefined,
>(settings: T) {
  if (!settings) return settings;
  const rawPrefs =
    settings.preferences && typeof settings.preferences === 'object' && !Array.isArray(settings.preferences)
      ? { ...(settings.preferences as Record<string, unknown>) }
      : {};
  const aiKeySummary = summarizeAiKeys(rawPrefs);
  delete rawPrefs.aiKeysEnc;
  return {
    ...settings,
    preferences: {
      ...rawPrefs,
      aiKeySummary,
    },
  };
}
