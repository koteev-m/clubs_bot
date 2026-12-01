export type DepositRule = {
  mode: 'FIXED' | 'PER_GUEST';
  baseMinor: string;
  includedGuests: number | null;
  extraMinor: string;
};
export type DepositQuote = DepositRule & { version: string; special: boolean };

export function depositExtra(rule: DepositRule, guests?: number) {
  return rule.includedGuests == null || guests == null ? 0 : Math.max(0, guests - rule.includedGuests);
}

export function depositTotal(rule: DepositRule, guests?: number) {
  return BigInt(rule.baseMinor) + BigInt(depositExtra(rule, guests)) * BigInt(rule.extraMinor);
}

export function depositMoney(minor: string | bigint) {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(Number(minor) / 100) + ' ₽';
}
