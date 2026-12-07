const nameCharacters = /^[\p{L}\p{M} .'’-]+$/u;
const letter = /\p{L}/u;
const nameSpace = /[\p{Z}\t]+/gu;

function cleanName(value: string) {
  return value.trim().replace(nameSpace, ' ');
}

function nameKey(value: string) {
  return cleanName(value).toLowerCase();
}

export function previewGuestNames(raw: string, existing: string[], bulk: boolean) {
  if (raw.length > 5000) return { rows: [], valid: false, duplicates: false, tooLong: true };
  const seen = new Set(existing.map(nameKey));
  const rows = (bulk ? raw.split(/\r\n|\n|\r/) : [raw]).flatMap((value, index) => {
    const name = cleanName(value);
    if (!name) return [];
    const key = nameKey(name);
    const duplicate = seen.has(key);
    seen.add(key);
    return [{
      name, duplicate, line: index + 1,
      valid: name.length <= 80 && nameCharacters.test(name) && letter.test(name),
    }];
  });
  return {
    rows,
    tooLong: false,
    valid: rows.length >= 1 && rows.length <= 50 && rows.every((row) => row.valid),
    duplicates: rows.some((row) => row.duplicate),
  };
}
