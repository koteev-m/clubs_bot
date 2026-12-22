import { useLayoutEffect } from 'react';

type LeaveState = { pending: boolean; dirty?: boolean };
const eventName = 'clubs-before-notice';

// A Telegram launch can replace the root cabinet without invoking the router's Back handler.
export function useNoticeLeaveGuard(read: () => LeaveState) {
  useLayoutEffect(() => {
    const collect = (event: Event) => {
      const state = (event as CustomEvent<LeaveState>).detail;
      const current = read();
      state.pending ||= current.pending;
      state.dirty ||= current.dirty;
    };
    window.addEventListener(eventName, collect);
    return () => window.removeEventListener(eventName, collect);
  });
}

export function noticeNavigation() {
  const detail: LeaveState = { pending: false };
  window.dispatchEvent(new CustomEvent(eventName, { detail }));
  if (detail.pending) return 'defer';
  if (detail.dirty && !window.confirm('Есть несохранённые изменения. Уйти без сохранения?')) return 'cancel';
  return 'open';
}
