import axios from 'axios';
import { http } from '../../../shared/api/http';

export const supportTicketStatuses = [
  'new',
  'opened',
  'in_progress',
  'answered',
  'resolved',
  'closed',
] as const;
export type SupportTicketStatus = (typeof supportTicketStatuses)[number];
export type SupportDeliveryStatus = 'pending' | 'sending' | 'delivered' | 'failed' | 'unconfirmed';
export const SUPPORT_REPLY_MAX_LENGTH = 2000;

export type SupportClub = {
  id: number;
  name: string;
  canReply: boolean;
  canTakeInWork: boolean;
  canManageStatus: boolean;
};

export type SupportTicketSummary = {
  id: number;
  clubId: number;
  topic: string;
  status: SupportTicketStatus;
  updatedAt: string;
  lastMessagePreview?: string | null;
  lastSenderType?: string | null;
};

export type SupportTicket = {
  id: number;
  clubId: number;
  topic: string;
  status: SupportTicketStatus;
  createdAt: string;
  updatedAt: string;
};

export type SupportTicketMessage = {
  id: number;
  senderType: string;
  text: string;
  attachments: string | null;
  createdAt: string;
  deliveryStatus: SupportDeliveryStatus | null;
};

export type SupportTicketThread = {
  ticket: SupportTicket;
  messages: SupportTicketMessage[];
};

export type SupportTakeInWorkResponse = {
  id: number;
  clubId: number;
  topic: string;
  status: SupportTicketStatus;
  updatedAt: string;
};

export type SupportStatusMutationResponse = {
  id: number;
  clubId: number;
  topic: string;
  status: SupportTicketStatus;
  updatedAt: string;
};

export type SupportReplyResponse = {
  ticketId: number;
  clubId: number;
  replyMessageId: number;
  replyCreatedAt: string;
  ticketStatus: SupportTicketStatus;
  deliveryStatus: 'delivered';
};

type ApiErrorPayload = {
  code?: string;
  message?: string | null;
  error?: {
    code?: string;
    message?: string | null;
  };
};

export class SupportApiError extends Error {
  status?: number;
  code?: string;
  isAbort: boolean;

  constructor(
    message: string,
    options?: {
      status?: number;
      code?: string;
      isAbort?: boolean;
    },
  ) {
    super(message);
    this.name = 'SupportApiError';
    this.status = options?.status;
    this.code = options?.code;
    this.isAbort = options?.isAbort ?? false;
  }
}

export function isSupportRequestCanceled(error: unknown): boolean {
  if (error instanceof SupportApiError) return error.isAbort;
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return error.name === 'AbortError';
  }
  if (!axios.isAxiosError(error)) return false;
  return error.code === 'ERR_CANCELED' || error.name === 'CanceledError';
}

function normalizeSupportError(error: unknown): SupportApiError {
  if (error instanceof SupportApiError) return error;
  if (isSupportRequestCanceled(error)) {
    return new SupportApiError('Запрос отменен', { isAbort: true });
  }
  if (axios.isAxiosError(error)) {
    const payload = error.response?.data as ApiErrorPayload | undefined;
    return new SupportApiError(payload?.message ?? payload?.error?.message ?? 'Ошибка запроса', {
      status: error.response?.status,
      code: payload?.code ?? payload?.error?.code,
    });
  }
  if (error instanceof Error) return new SupportApiError(error.message);
  return new SupportApiError('Неизвестная ошибка');
}

type SupportCredential = string | { initData: string; clubId: string };

function supportApiRoot(credential?: SupportCredential) {
  if (typeof credential === 'object') return `/api/guest-club-support/${credential.clubId}`;
  if (credential) return '/api/guest-cabinet-support';
  return new URLSearchParams(window.location.search).get('mode') === 'guest-cabinet-support'
    ? '/api/guest-cabinet-support'
    : '/api/support';
}

function supportAuth(credential?: SupportCredential) {
  return credential ? { headers: { 'X-Telegram-Init-Data': typeof credential === 'string' ? credential : credential.initData } } : {};
}

export async function listPermittedSupportClubs(signal?: AbortSignal, credential?: SupportCredential): Promise<SupportClub[]> {
  try {
    const response = await http.get<SupportClub[]>(supportApiRoot(credential) + '/staff/clubs', { signal, ...supportAuth(credential) });
    return response.data;
  } catch (error) {
    throw normalizeSupportError(error);
  }
}

export async function listSupportTickets(
  params: { clubId: number; status?: SupportTicketStatus },
  signal?: AbortSignal,
  credential?: SupportCredential,
): Promise<SupportTicketSummary[]> {
  try {
    const response = await http.get<SupportTicketSummary[]>(supportApiRoot(credential) + '/tickets', {
      params,
      signal,
      ...supportAuth(credential),
    });
    return response.data;
  } catch (error) {
    throw normalizeSupportError(error);
  }
}

export async function getSupportTicket(ticketId: number, signal?: AbortSignal, credential?: SupportCredential): Promise<SupportTicketThread> {
  try {
    const response = await http.get<SupportTicketThread>(`${supportApiRoot(credential)}/tickets/${ticketId}`, { signal, ...supportAuth(credential) });
    return response.data;
  } catch (error) {
    throw normalizeSupportError(error);
  }
}

export async function takeSupportTicketInWork(
  ticketId: number,
  signal?: AbortSignal,
  credential?: SupportCredential,
): Promise<SupportTakeInWorkResponse> {
  try {
    const response = await http.post<SupportTakeInWorkResponse>(
      `${supportApiRoot(credential)}/tickets/${ticketId}/assign`,
      undefined,
      { signal, ...supportAuth(credential) },
    );
    return response.data;
  } catch (error) {
    throw normalizeSupportError(error);
  }
}

export async function replyToSupportTicket(
  ticketId: number,
  text: string,
  signal?: AbortSignal,
  credential?: SupportCredential,
): Promise<SupportReplyResponse> {
  try {
    const response = await http.post<SupportReplyResponse>(
      `${supportApiRoot(credential)}/tickets/${ticketId}/reply`,
      { text },
      { signal, ...supportAuth(credential) },
    );
    if (response.status !== 200 || response.data.deliveryStatus !== 'delivered') {
      throw new SupportApiError('Результат доставки не подтверждён', {
        status: response.status,
        code: 'invalid_delivery_response',
      });
    }
    return response.data;
  } catch (error) {
    throw normalizeSupportError(error);
  }
}

export async function resolveSupportTicket(
  ticketId: number,
  signal?: AbortSignal,
  credential?: SupportCredential,
): Promise<SupportStatusMutationResponse> {
  try {
    const response = await http.post<SupportStatusMutationResponse>(
      `${supportApiRoot(credential)}/tickets/${ticketId}/resolve`,
      { confirmed: true },
      { signal, ...supportAuth(credential) },
    );
    return response.data;
  } catch (error) {
    throw normalizeSupportError(error);
  }
}

export async function closeSupportTicket(
  ticketId: number,
  signal?: AbortSignal,
  credential?: SupportCredential,
): Promise<SupportStatusMutationResponse> {
  try {
    const response = await http.post<SupportStatusMutationResponse>(
      `${supportApiRoot(credential)}/tickets/${ticketId}/close`,
      undefined,
      { signal, ...supportAuth(credential) },
    );
    return response.data;
  } catch (error) {
    throw normalizeSupportError(error);
  }
}
