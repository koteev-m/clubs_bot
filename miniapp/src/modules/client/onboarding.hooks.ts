import { useCallback, useEffect, useRef, useState } from 'react';
import { OnboardingError, onboardingRequest, readClientRequest, recoverableClientRead, repeatableClientRead } from './onboarding.api';
import { useClubRequestScope } from './clubRequestScope';
import { commandKey } from '../../shared/api/commandKey';

export function useRemote<T>(
  credential: string,
  path: string | null,
  body?: object,
  {
    retainOnForeground = false,
    retainOnFailure = false,
    onSuccess,
    onError,
  }: {
    retainOnForeground?: boolean;
    retainOnFailure?: boolean;
    onSuccess?: (data: T) => void;
    onError?: (error: unknown) => void;
  } = {},
) {
  const scope = useClubRequestScope();
  const sequence = useRef({ value: 0 });
  const callbacks = useRef({ onSuccess, onError });
  callbacks.current = { onSuccess, onError };
  const activeRead = useRef<AbortController>();
  const serialized = body === undefined ? undefined : JSON.stringify(body);
  const [attempt, setAttempt] = useState(0);
  const [foregroundEpoch, setForegroundEpoch] = useState(0);
  const requestIdentity = useRef({ credential, path, serialized, attempt, foregroundEpoch });
  requestIdentity.current = { credential, path, serialized, attempt, foregroundEpoch };
  const cancelled = useRef<typeof requestIdentity.current>();
  const [state, setState] = useState<{
    path?: string | null;
    serialized?: string;
    credential?: string;
    attempt?: number;
    foregroundEpoch?: number;
    data?: T;
    error?: unknown;
    loading: boolean;
    retrying?: boolean;
  }>({ loading: true });
  const cancel = useCallback(() => {
    sequence.current.value++;
    activeRead.current?.abort();
    cancelled.current = requestIdentity.current;
    setState({ ...requestIdentity.current, loading: false });
  }, []);
  useEffect(() => {
    if (!path) {
      setState({ loading: false });
      return;
    }
    if (cancelled.current && (cancelled.current.path !== path ||
        cancelled.current.credential !== credential || cancelled.current.serialized !== serialized)) {
      cancelled.current = undefined;
    }
    const controller = new AbortController();
    const lifecycle = sequence.current;
    const requestSequence = ++lifecycle.value;
    const ticket = scope?.capture(credential, path);
    const current = () =>
      lifecycle.value === requestSequence &&
      !controller.signal.aborted &&
      (!scope || scope.current(ticket));
    const untrack = scope?.track(ticket, () => controller.abort());
    const cleanup = () => {
      lifecycle.value++;
      controller.abort();
      untrack?.();
    };
    activeRead.current = controller;
    if (!current()) return cleanup;
    const request = {
      path,
      serialized,
      credential,
      attempt,
      foregroundEpoch,
    };
    let responseReceived = false;
    const publishError = (error: unknown, retrying = false) => {
      setState((previous) => ({
        ...request, error, loading: false, retrying,
        data: retainOnFailure && recoverableClientRead(error) &&
          previous.path === path && previous.credential === credential && previous.serialized === serialized
          ? previous.data : undefined,
      }));
    };
    const body = serialized === undefined ? undefined : JSON.parse(serialized);
    const response = repeatableClientRead(path, serialized !== undefined)
      ? readClientRequest<T>(credential, path, controller.signal, current, body, (error) => {
        if (current()) publishError(error, true);
      })
      : onboardingRequest<T>(credential, path, {
        signal: controller.signal, isCurrent: current, body,
      });
    response
      .then((data) => {
        responseReceived = true;
        if (!current()) return;
        callbacks.current.onSuccess?.(data);
        if (!current()) return;
        setState({ ...request, data, loading: false });
      })
      .catch((error) => {
        if (!current()) return;
        if (!responseReceived)
          scope?.reject(
            ticket,
            error,
            path,
            serialized === undefined ? 'GET' : 'POST',
          );
        if (!current()) return;
        callbacks.current.onError?.(error);
        // Some denial handlers cancel the read while clearing private forms.
        // This completed denial still belongs to the current request.
        publishError(error);
      })
      .finally(untrack);
    return () => {
      lifecycle.value++;
      controller.abort();
      untrack?.();
    };
  }, [credential, path, serialized, attempt, foregroundEpoch, scope, retainOnFailure]);
  const refresh = useCallback(() => {
    sequence.current.value++;
    activeRead.current?.abort();
    cancelled.current = undefined;
    setAttempt((value) => value + 1);
  }, []);
  const revalidate = useCallback(() => {
    cancelled.current = undefined;
    setForegroundEpoch((value) => value + 1);
  }, []);
  useEffect(() => {
    if (!path) return;
    let lastForegroundCheck: { type: string; at: number } | undefined;
    const reset = () => { lastForegroundCheck = undefined; };
    const foreground = (event: Event) => {
      if (document.hidden) {
        reset();
        return;
      }
      const stopped = cancelled.current;
      if (event.type === 'online' && stopped && stopped.path === path &&
          stopped.credential === credential && stopped.serialized === serialized) return;
      // Raw foreground events can precede the return of usable Telegram credentials.
      const now = performance.now();
      if (lastForegroundCheck && now - lastForegroundCheck.at < 100 &&
          (lastForegroundCheck.type === event.type ||
            (event.type !== 'client-session-resumed' && event.type !== 'online'))) return;
      lastForegroundCheck = { type: event.type, at: now };
      if (retainOnForeground) revalidate();
      else refresh();
    };
    window.addEventListener('focus', foreground);
    window.addEventListener('pageshow', foreground);
    window.addEventListener('client-session-resumed', foreground);
    window.addEventListener('blur', reset);
    if (repeatableClientRead(path, serialized !== undefined)) window.addEventListener('online', foreground);
    document.addEventListener('visibilitychange', foreground);
    return () => {
      window.removeEventListener('focus', foreground);
      window.removeEventListener('pageshow', foreground);
      window.removeEventListener('client-session-resumed', foreground);
      window.removeEventListener('blur', reset);
      window.removeEventListener('online', foreground);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [credential, path, serialized, refresh, retainOnForeground, revalidate]);
  const current =
    state.path === path &&
    state.serialized === serialized &&
    state.credential === credential &&
    ((state.attempt === attempt && (state.foregroundEpoch === foregroundEpoch ||
      (retainOnForeground && state.data !== undefined))) ||
      (retainOnFailure && state.data !== undefined));
  return current
    ? {
        data: state.data,
        error: state.error,
        stale: state.data !== undefined && (Boolean(state.error) ||
          state.attempt !== attempt || state.foregroundEpoch !== foregroundEpoch),
        loading: state.loading,
        revalidating: state.attempt !== attempt || state.foregroundEpoch !== foregroundEpoch || Boolean(state.retrying),
        retrying: Boolean(state.retrying),
        refresh,
        revalidate,
        cancel,
      }
    : { loading: path !== null, revalidating: false, retrying: false, stale: false, refresh, revalidate, cancel };
}

interface PendingCommand<T> {
  path: string;
  body: object;
  method: string;
  key: string;
  unknown?: boolean;
  onSuccess: (data: T) => void | boolean;
}
export function useCommand<T>(
  credential: string,
  {
    onError,
    preserveUnknownOnRetryFailure = false,
    canSend,
  }: {
    onError?: (error: unknown) => void;
    preserveUnknownOnRetryFailure?: boolean;
    canSend?: (body: object) => boolean;
  } = {},
) {
  const scope = useClubRequestScope();
  const sequence = useRef({ value: 0 });
  const callbacks = useRef({ onError });
  callbacks.current = { onError };
  const [state, setState] = useState<{
    saving: boolean;
    unknown: boolean;
    success: boolean;
    resolving?: boolean;
    error?: unknown;
  }>({
    saving: false,
    unknown: false,
    success: false,
  });
  const pending = useRef<PendingCommand<T> | null>(null);
  const executing = useRef(false);
  const lifetime = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    const lifecycle = sequence.current;
    lifecycle.value++;
    lifetime.current = controller;
    executing.current = false;
    setState({ saving: false, unknown: false, success: false });
    return () => {
      lifecycle.value++;
      controller.abort();
      pending.current = null;
    };
  }, [credential]);
  const execute = async (command: PendingCommand<T>) => {
    if (executing.current || canSend?.(command.body) === false) return;
    executing.current = true;
    const controller = lifetime.current;
    const commandSequence = sequence.current.value;
    const lifecycle = sequence.current;
    const ticket = scope?.capture(credential, command.path);
    const current = () =>
      lifecycle.value === commandSequence &&
      !controller.signal.aborted &&
      (!scope || scope.current(ticket));
    const untrack = scope?.track(ticket, () => controller.abort());
    if (!current()) {
      untrack?.();
      executing.current = false;
      return;
    }
    setState({ saving: true, unknown: false, success: false });
    let responseReceived = false;
    try {
      const result = await onboardingRequest<T>(credential, command.path, {
        method: command.method,
        body: command.body,
        key: command.key,
        signal: controller.signal,
        isCurrent: current,
      });
      responseReceived = true;
      if (!current()) return;
      const accepted = command.onSuccess(result);
      const unknown =
        preserveUnknownOnRetryFailure &&
        Boolean(command.unknown) &&
        accepted === false;
      command.unknown = unknown;
      if (!unknown) pending.current = null;
      setState({
        saving: false,
        unknown,
        success: !unknown && accepted !== false,
      });
    } catch (error) {
      if (!current()) return;
      if (!responseReceived)
        scope?.reject(ticket, error, command.path, command.method);
      const unknown =
        (preserveUnknownOnRetryFailure && Boolean(command.unknown)) ||
        (error instanceof OnboardingError &&
          (command.unknown || error.code !== 'invitation_link_unavailable') &&
          (error.status === 0 || error.status >= 500));
      command.unknown = unknown;
      if (!unknown) pending.current = null;
      callbacks.current.onError?.(error);
      setState({ saving: false, unknown, success: false, error });
    } finally {
      untrack?.();
      if (lifecycle.value === commandSequence) executing.current = false;
    }
  };
  const retry = (onSuccess?: PendingCommand<T>['onSuccess']) => {
    if (!pending.current || executing.current) return;
    if (onSuccess) pending.current.onSuccess = onSuccess;
    void execute(pending.current);
  };
  // Receipt lookup is a business read: it never enters execute/retry. The
  // original request and key stay private and unchanged while outcome is unknown.
  const resolve = async <R>(
    path: string,
    onResult: (data: R) => boolean | 'obsolete',
    method = 'POST',
  ) => {
    const command = pending.current;
    if (!command?.unknown || executing.current || canSend?.(command.body) === false) return;
    executing.current = true;
    const controller = lifetime.current;
    const lifecycle = sequence.current;
    const requestSequence = lifecycle.value;
    const ticket = scope?.capture(credential, path);
    const current = () =>
      lifecycle.value === requestSequence &&
      !controller.signal.aborted &&
      pending.current === command &&
      (!scope || scope.current(ticket));
    const untrack = scope?.track(ticket, () => controller.abort());
    if (!current()) {
      untrack?.();
      executing.current = false;
      return;
    }
    setState({ saving: false, unknown: true, success: false, resolving: true });
    let responseReceived = false;
    try {
      const data = await onboardingRequest<R>(credential, path, {
        method,
        ...(method === 'GET' ? {} : { body: command.body, key: command.key }),
        signal: controller.signal,
        isCurrent: current,
      });
      responseReceived = true;
      if (!current()) return;
      const completed = onResult(data);
      if (!current()) return;
      if (completed) pending.current = null;
      setState({
        saving: false,
        unknown: !completed,
        success: completed === true,
      });
    } catch (error) {
      if (!current()) return;
      if (!responseReceived) scope?.reject(ticket, error, path, method);
      callbacks.current.onError?.(error);
      setState({ saving: false, unknown: true, success: false, error });
    } finally {
      untrack?.();
      if (lifecycle.value === requestSequence) executing.current = false;
    }
  };
  return {
    ...state,
    resolving: Boolean(state.resolving),
    resolve,
    blocked: state.saving || state.unknown,
    run(
      path: string,
      body: object,
      onSuccess: (data: T) => void | boolean,
      method = 'POST',
    ) {
      if (pending.current || state.saving || canSend?.(body) === false) return;
      const command = {
        path,
        body,
        method,
        key: commandKey(),
        onSuccess,
      };
      pending.current = command;
      void execute(command);
    },
    retry() {
      retry();
    },
    retryWith: retry,
    acknowledgeUnknown() {
      if (!pending.current?.unknown || executing.current) return false;
      pending.current = null;
      setState({ saving: false, unknown: false, success: false });
      return true;
    },
    reset() {
      // A pending unknown command must be retried with its original intent.
      if (pending.current || executing.current) return;
      setState({ saving: false, unknown: false, success: false });
    },
  };
}
