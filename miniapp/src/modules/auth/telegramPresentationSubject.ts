// A launch subject only remembers presentation. Every owner screen checks the full signed credential.
export function telegramPresentationSubject(initData: string) {
  try {
    const rawUser = new URLSearchParams(initData).get('user');
    if (rawUser) {
      const id: unknown = JSON.parse(rawUser)?.id;
      if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) return 'user:' + id;
    }
  } catch {
    // Malformed launch data cannot carry a mode into a different credential.
  }
  return initData;
}
