export const ROOM_PAYMENT_METHODS = ['VIETQR', 'WALLET', 'CASH'] as const;

export type RoomPaymentMethod = (typeof ROOM_PAYMENT_METHODS)[number];

export const DEFAULT_ROOM_PAYMENT_METHODS: RoomPaymentMethod[] = ['VIETQR', 'WALLET'];

function normalizeMethods(rawList: unknown[]): RoomPaymentMethod[] {
  const seen = new Set<RoomPaymentMethod>();
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const upper = item.trim().toUpperCase() as RoomPaymentMethod;
    if (ROOM_PAYMENT_METHODS.includes(upper)) {
      seen.add(upper);
    }
  }
  return seen.size > 0 ? Array.from(seen) : [...DEFAULT_ROOM_PAYMENT_METHODS];
}

export function parseAllowedPaymentMethods(raw?: string | null): RoomPaymentMethod[] {
  if (!raw || typeof raw !== 'string') {
    return [...DEFAULT_ROOM_PAYMENT_METHODS];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [...DEFAULT_ROOM_PAYMENT_METHODS];
    }
    return normalizeMethods(parsed);
  } catch {
    return [...DEFAULT_ROOM_PAYMENT_METHODS];
  }
}

export function serializeAllowedPaymentMethods(methods?: readonly string[]): string {
  if (!methods || !Array.isArray(methods) || methods.length === 0) {
    return JSON.stringify(DEFAULT_ROOM_PAYMENT_METHODS);
  }
  return JSON.stringify(normalizeMethods([...methods]));
}

export function isPaymentMethodAllowedForRoom(
  raw: string | null | undefined,
  method: string
): boolean {
  const normalized = method.trim().toUpperCase() as RoomPaymentMethod;
  return parseAllowedPaymentMethods(raw).includes(normalized);
}
