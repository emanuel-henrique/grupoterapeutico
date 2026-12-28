import crypto from "node:crypto";

function getStatusSecret(): string {
  return (
    process.env.ORDER_STATUS_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.MERCADOPAGO_WEBHOOK_SECRET ||
    "dev-only-order-status-secret"
  );
}

export function signOrderStatusToken(orderId: string): string {
  return crypto
    .createHmac("sha256", getStatusSecret())
    .update(`order-status:${orderId}`)
    .digest("hex");
}

export function verifyOrderStatusToken(orderId: string, token: string): boolean {
  if (!orderId || !token) return false;
  const expected = signOrderStatusToken(orderId);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(token, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
