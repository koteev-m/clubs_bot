export function rublesToMinor(value: string) {
  const parts = /^(\d{1,10})(?:[.,](\d{0,2}))?$/.exec(value.trim());
  return parts ? BigInt(parts[1]) * 100n + BigInt((parts[2] ?? '').padEnd(2, '0')) : null;
}

export function minorToRubles(value: string) {
  if (!/^\d{1,12}$/.test(value)) return '';
  const amount = BigInt(value);
  return String(amount / 100n) + ',' + String(amount % 100n).padStart(2, '0');
}
