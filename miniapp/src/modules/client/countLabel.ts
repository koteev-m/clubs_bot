const plural = new Intl.PluralRules('ru');

export function countLabel(count: number, one: string, few: string, many: string) {
  const form = plural.select(count);
  return count + ' ' + (form === 'one' ? one : form === 'few' ? few : many);
}
