/**
 * Mux Environment & Credential Configuration
 *
 * Strictly separates development and production Mux credentials.
 * - Production reads MUX_PROD_* first, falling back to unprefixed MUX_* (for
 *   environments like Vercel where each deployment target has its own env vars).
 * - Development reads MUX_DEV_* first, falling back to unprefixed MUX_* only
 *   when MUX_ALLOW_SHARED_DEV_FALLBACK is not 'false'.
 * - Development NEVER reads MUX_PROD_* and production NEVER reads MUX_DEV_*.
 * - Credentials stay strictly server-side; status helpers return booleans only.
 */

export function resolveMuxEnvironment(env = process.env) {
  const explicit = String(env.MUX_ENVIRONMENT || '').trim().toLowerCase();
  if (explicit === 'production' || explicit === 'prod') return 'production';
  if (explicit === 'development' || explicit === 'dev') return 'development';

  if (env.VERCEL_ENV === 'production') return 'production';
  if (env.VERCEL_ENV === 'preview' || env.VERCEL_ENV === 'development') return 'development';

  return env.NODE_ENV === 'production' ? 'production' : 'development';
}

function readKey(env, primaryKey, fallbackKey, allowFallback) {
  const primary = env[primaryKey];
  if (typeof primary === 'string' && primary.trim().length > 0) {
    return primary.trim();
  }
  if (allowFallback && fallbackKey) {
    const fallback = env[fallbackKey];
    if (typeof fallback === 'string' && fallback.trim().length > 0) {
      return fallback.trim();
    }
  }
  return null;
}

export function getMuxConfig(env = process.env) {
  const environment = resolveMuxEnvironment(env);
  const prefix = environment === 'production' ? 'MUX_PROD_' : 'MUX_DEV_';
  const allowFallback = environment === 'production'
    ? true
    : String(env.MUX_ALLOW_SHARED_DEV_FALLBACK || '').toLowerCase() !== 'false';

  const tokenId = readKey(env, `${prefix}TOKEN_ID`, 'MUX_TOKEN_ID', allowFallback);
  const tokenSecret = readKey(env, `${prefix}TOKEN_SECRET`, 'MUX_TOKEN_SECRET', allowFallback);
  const signingKeyId = readKey(env, `${prefix}SIGNING_KEY_ID`, 'MUX_SIGNING_KEY_ID', allowFallback);
  const signingKeyPrivateKey = readKey(
    env,
    `${prefix}SIGNING_KEY_PRIVATE_KEY`,
    'MUX_SIGNING_KEY_PRIVATE_KEY',
    allowFallback
  );
  const webhookSecret = readKey(env, `${prefix}WEBHOOK_SECRET`, 'MUX_WEBHOOK_SECRET', allowFallback);

  return {
    environment,
    tokenId,
    tokenSecret,
    signingKeyId,
    signingKeyPrivateKey,
    webhookSecret,
    configured: Boolean(tokenId && tokenSecret),
    signingConfigured: Boolean(signingKeyId && signingKeyPrivateKey),
    webhookConfigured: Boolean(webhookSecret),
  };
}

/**
 * Safe public/admin status summary — never includes secrets or key material.
 */
export function getMuxStatusSummary(env = process.env) {
  const cfg = getMuxConfig(env);
  return {
    environment: cfg.environment,
    configured: cfg.configured,
    signingConfigured: cfg.signingConfigured,
    webhookConfigured: cfg.webhookConfigured,
  };
}

/**
 * Decode a Mux signing private key (either raw PEM or base64-encoded PEM).
 */
export function decodeMuxPrivateKey(rawKey) {
  if (!rawKey || typeof rawKey !== 'string') {
    throw new Error('Mux signing private key is not configured');
  }
  const trimmed = rawKey.trim().replace(/\\n/g, '\n');
  if (trimmed.includes('-----BEGIN')) {
    return trimmed;
  }
  const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
  if (!decoded.includes('-----BEGIN')) {
    throw new Error('Mux signing private key is not a valid PEM or base64-encoded PEM');
  }
  return decoded;
}
