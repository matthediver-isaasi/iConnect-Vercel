import sharp from 'sharp';

export const AGREEMENT_SIGNATURE_MODES = Object.freeze(['drawn', 'typed', 'uploaded']);
export const AGREEMENT_SIGNATURE_PNG_PREFIX = 'data:image/png;base64,';
export const AGREEMENT_SIGNATURE_PNG_DATA_URL_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
export const AGREEMENT_SIGNATURE_PNG_MAGIC_HEX = '89504e470d0a1a0a';
export const AGREEMENT_SIGNATURE_MAX_DIMENSION = 4096;
export const AGREEMENT_SIGNATURE_MAX_PIXELS = 4000000;
export const AGREEMENT_SIGNATURE_SHARP_OPTIONS = Object.freeze({
  limitInputPixels: AGREEMENT_SIGNATURE_MAX_PIXELS,
  failOn: 'warning',
});
export const AGREEMENT_SIGNATURE_LIMITS = Object.freeze({
  intake: Object.freeze({ maxDataUrlLength: 700000, maxBytes: 500000 }),
  pdf: Object.freeze({ maxDataUrlLength: 2800000, maxBytes: 2 * 1024 * 1024 }),
});

export class AgreementSignatureError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AgreementSignatureError';
    this.code = code;
  }
}

export function isAllowedAgreementSignatureMode(mode) {
  return typeof mode === 'string' && AGREEMENT_SIGNATURE_MODES.includes(mode);
}

export function parseAgreementSignaturePng(data, { maxDataUrlLength, maxBytes } = AGREEMENT_SIGNATURE_LIMITS.intake) {
  if (typeof data !== 'string' || data.length > maxDataUrlLength || !AGREEMENT_SIGNATURE_PNG_DATA_URL_RE.test(data)) {
    throw new AgreementSignatureError('INVALID_DATA_URL', 'Signature must be a valid PNG data URL within the size limit');
  }
  const base64 = data.slice(AGREEMENT_SIGNATURE_PNG_PREFIX.length);
  const png = Buffer.from(base64, 'base64');
  if (png.length > maxBytes || png.length < 24
    || png.subarray(0, 8).toString('hex') !== AGREEMENT_SIGNATURE_PNG_MAGIC_HEX
    || png.toString('base64') !== base64
    || png.toString('ascii', 12, 16) !== 'IHDR') {
    throw new AgreementSignatureError('INVALID_PNG', 'Signature contains invalid PNG data');
  }
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (!width || !height) {
    throw new AgreementSignatureError('INVALID_PNG', 'Signature contains invalid PNG dimensions');
  }
  if (width > AGREEMENT_SIGNATURE_MAX_DIMENSION || height > AGREEMENT_SIGNATURE_MAX_DIMENSION
    || width * height > AGREEMENT_SIGNATURE_MAX_PIXELS) {
    throw new AgreementSignatureError('OVERSIZED_PNG', 'Signature PNG exceeds maximum allowed dimensions or pixels');
  }
  return { png, width, height };
}

export async function decodeAgreementSignaturePng(data, {
  maxDataUrlLength = AGREEMENT_SIGNATURE_LIMITS.intake.maxDataUrlLength,
  maxBytes = AGREEMENT_SIGNATURE_LIMITS.intake.maxBytes,
  resize = null,
} = {}) {
  const { png } = parseAgreementSignaturePng(data, { maxDataUrlLength, maxBytes });
  try {
    const metadata = await sharp(png, AGREEMENT_SIGNATURE_SHARP_OPTIONS).metadata();
    if (metadata.format !== 'png' || (metadata.pages || 1) !== 1) {
      throw new Error('Not a single PNG');
    }
    const pipeline = sharp(png, AGREEMENT_SIGNATURE_SHARP_OPTIONS);
    return await (resize ? pipeline.resize(resize) : pipeline.resize(1, 1)).png().toBuffer();
  } catch {
    throw new AgreementSignatureError('DECODE_FAILED', 'Signature PNG could not be decoded');
  }
}
