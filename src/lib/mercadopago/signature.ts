import crypto from "node:crypto";

export interface SignatureVerificationResult {
  valid: boolean;
  reason?: string;
  ts?: string;
  v1?: string;
}

/**
 * Faz o parse do cabeçalho `x-signature` do Mercado Pago (ex.: "ts=1704908010,v1=abc...").
 */
export function parseMercadoPagoSignatureHeader(headerValue: string | null): {
  ts: string | null;
  v1: string | null;
} {
  if (!headerValue) return { ts: null, v1: null };
  let ts: string | null = null;
  let v1: string | null = null;

  for (const part of headerValue.split(",")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (!rawKey || rest.length === 0) continue;
    const key = rawKey.trim().toLowerCase();
    const val = rest.join("=").trim();
    if (key === "ts") ts = val;
    if (key === "v1") v1 = val.toLowerCase();
  }

  return { ts, v1 };
}

/**
 * Constrói o manifesto oficial exigido pelo Mercado Pago:
 * `id:[data.id_url];request-id:[x-request-id];ts:[ts];`
 * Omitindo partes ausentes conforme documentação oficial.
 */
export function buildMercadoPagoManifest(params: {
  dataId?: string | null;
  requestId?: string | null;
  ts: string;
}): string {
  const parts: string[] = [];
  if (params.dataId) {
    parts.push(`id:${params.dataId.toLowerCase()}`);
  }
  if (params.requestId) {
    parts.push(`request-id:${params.requestId}`);
  }
  parts.push(`ts:${params.ts}`);
  return `${parts.join(";")};`;
}

export function computeMercadoPagoSignature(
  manifest: string,
  secret: string,
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(manifest)
    .digest("hex")
    .toLowerCase();
}

/**
 * Valida a assinatura `x-signature` usando comparação em tempo constante (timingSafeEqual).
 */
export function verifyMercadoPagoSignature(params: {
  xSignature: string | null;
  xRequestId: string | null;
  dataId: string | null;
  secret: string | undefined;
}): SignatureVerificationResult {
  if (!params.secret?.trim()) {
    return { valid: false, reason: "missing_secret" };
  }

  const { ts, v1 } = parseMercadoPagoSignatureHeader(params.xSignature);
  if (!ts || !v1) {
    return { valid: false, reason: "invalid_signature_header" };
  }

  if (!/^[a-f0-9]{64}$/.test(v1)) {
    return { valid: false, reason: "invalid_hash_format", ts, v1 };
  }

  const manifest = buildMercadoPagoManifest({
    dataId: params.dataId,
    requestId: params.xRequestId,
    ts,
  });

  const expected = computeMercadoPagoSignature(manifest, params.secret.trim());
  const expectedBuf = Buffer.from(expected, "hex");
  const actualBuf = Buffer.from(v1, "hex");

  if (expectedBuf.length !== actualBuf.length) {
    return { valid: false, reason: "signature_mismatch", ts, v1 };
  }

  const matches = crypto.timingSafeEqual(expectedBuf, actualBuf);
  return matches
    ? { valid: true, ts, v1 }
    : { valid: false, reason: "signature_mismatch", ts, v1 };
}
