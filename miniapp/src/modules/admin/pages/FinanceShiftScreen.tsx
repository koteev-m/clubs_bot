import MoneyInput from '../../../shared/MoneyInput';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { useUiStore } from '../../../shared/store/ui';
import { http } from '../../../shared/api/http';
import { AdminApiError, AdminClub, listClubs } from '../api/admin.api';
import {
  AdminFinanceRevenueGroup,
  AdminShiftReportDetails,
  AdminShiftReportUpdatePayload,
  closeShiftReport,
  createFinanceBraceletType,
  createFinanceRevenueArticle,
  updateShiftReport,
} from '../api/adminFinance.api';
import { useShiftReport } from '../hooks/useShiftReport';
import { NightDto } from '../../../shared/types';
import AuthorizationRequired from '../../../shared/ui/AuthorizationRequired';
import { isRequestCanceled } from '../../../shared/api/error';

type FinanceShiftScreenProps = {
  clubId: number | null;
  onSelectClub: (clubId: number | null) => void;
  onForbidden: () => void;
};

type BraceletRow = {
  key: string;
  braceletTypeId?: number;
  name: string;
  count: string;
  enabled: boolean;
  hasExisting: boolean;
  savedToTemplate: boolean;
  isCustom: boolean;
};

type RevenueEntryRow = {
  key: string;
  entryId?: number;
  articleId?: number | null;
  name: string;
  groupId: number | null;
  amount: string;
  includeInTotal: boolean;
  showSeparately: boolean;
  orderIndex?: number;
  hasExisting: boolean;
  isCustom: boolean;
  isTemplateArticle: boolean;
};

type ValidationFocusTarget =
  | { type: 'bracelet'; key: string; field?: 'name' | 'count' }
  | { type: 'revenue'; key: string; field?: 'name' | 'group' | 'amount' };

type ValidationResult = {
  error?: string;
  focus?: ValidationFocusTarget;
};

const createKey = () => Math.random().toString(36).slice(2);

const parseNonNegativeInt = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return { value: 0 };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || !Number.isInteger(parsed)) {
    return { value: null, error: 'Введите целое неотрицательное число' };
  }
  return { value: parsed };
};

const parseNonNegativeAmount = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return { value: 0 };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || !Number.isInteger(parsed)) {
    return { value: null, error: 'Введите сумму неотрицательным числом' };
  }
  return { value: parsed };
};

const sortByOrderIndex = <T extends { orderIndex: number }>(items: T[]) => {
  return [...items].sort((a, b) => a.orderIndex - b.orderIndex);
};

const buildBraceletRows = (details: AdminShiftReportDetails): BraceletRow[] => {
  const reportMap = new Map(details.report.bracelets.map((item) => [item.braceletTypeId, item.count]));
  const templateBracelets = sortByOrderIndex(details.template.bracelets);
  const enabledBracelets = templateBracelets.filter((item) => item.enabled);
  const rows: BraceletRow[] = enabledBracelets.map((item) => ({
    key: `bracelet-${item.id}`,
    braceletTypeId: item.id,
    name: item.name,
    count: String(reportMap.get(item.id) ?? 0),
    enabled: true,
    hasExisting: reportMap.has(item.id),
    savedToTemplate: true,
    isCustom: false,
  }));
  details.report.bracelets.forEach((item) => {
    if (enabledBracelets.some((bracelet) => bracelet.id === item.braceletTypeId)) return;
    const templateMatch = templateBracelets.find((bracelet) => bracelet.id === item.braceletTypeId);
    rows.push({
      key: `bracelet-${item.braceletTypeId}`,
      braceletTypeId: item.braceletTypeId,
      name: templateMatch?.name ?? `Браслет #${item.braceletTypeId}`,
      count: String(item.count),
      enabled: false,
      hasExisting: true,
      savedToTemplate: Boolean(templateMatch),
      isCustom: !templateMatch,
    });
  });
  return rows;
};

const buildRevenueRows = (details: AdminShiftReportDetails): RevenueEntryRow[] => {
  const reportEntries = details.report.revenueEntries;
  const reportByArticle = new Map(reportEntries.filter((item) => item.articleId).map((item) => [item.articleId!, item]));
  const templateArticles = sortByOrderIndex(details.template.revenueArticles);
  const enabledArticles = templateArticles.filter((item) => item.enabled);
  const rows: RevenueEntryRow[] = enabledArticles.map((article) => {
    const entry = reportByArticle.get(article.id);
    return {
      key: `article-${article.id}`,
      entryId: entry?.id,
      articleId: article.id,
      name: article.name,
      groupId: entry?.groupId ?? article.groupId,
      amount: entry ? String(entry.amountMinor) : '',
      includeInTotal: entry?.includeInTotal ?? article.includeInTotal,
      showSeparately: entry?.showSeparately ?? article.showSeparately,
      orderIndex: entry?.orderIndex ?? article.orderIndex,
      hasExisting: Boolean(entry),
      isCustom: false,
      isTemplateArticle: true,
    };
  });
  reportEntries.forEach((entry) => {
    if (entry.articleId && enabledArticles.some((item) => item.id === entry.articleId)) return;
    const templateMatch = entry.articleId ? templateArticles.find((item) => item.id === entry.articleId) : null;
    rows.push({
      key: `entry-${entry.id}`,
      entryId: entry.id,
      articleId: entry.articleId,
      name: entry.name || templateMatch?.name || `Статья #${entry.articleId ?? entry.id}`,
      groupId: entry.groupId,
      amount: String(entry.amountMinor),
      includeInTotal: entry.includeInTotal,
      showSeparately: entry.showSeparately,
      orderIndex: entry.orderIndex,
      hasExisting: true,
      isCustom: !entry.articleId,
      isTemplateArticle: Boolean(entry.articleId),
    });
  });
  return rows;
};

const normalizeGroupLabel = (group?: AdminFinanceRevenueGroup | null) => {
  if (!group) return 'Без группы';
  return group.name || `Группа #${group.id}`;
};

export const resolveRevenueGroupId = (
  value: string,
  currentGroupId: number | null,
  enabledGroups: AdminFinanceRevenueGroup[],
): number | null => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return currentGroupId;
  if (!enabledGroups.some((group) => group.id === parsed)) return currentGroupId;
  return parsed;
};

export const validateShiftReportDraft = ({
  bracelets,
  revenueEntries,
}: {
  bracelets: BraceletRow[];
  revenueEntries: RevenueEntryRow[];
}): ValidationResult => {
  const braceletIds = new Set<number>();
  for (const row of bracelets) {
    const parsed = parseNonNegativeInt(row.count);
    if (parsed.error || parsed.value === null) {
      return { error: `Браслеты: ${parsed.error}`, focus: { type: 'bracelet', key: row.key, field: 'count' } };
    }
    if (!row.braceletTypeId) {
      return {
        error: 'Сохраните браслет в шаблон перед сохранением отчета',
        focus: { type: 'bracelet', key: row.key, field: 'name' },
      };
    }
    const shouldInclude = parsed.value > 0 || row.hasExisting;
    if (shouldInclude) {
      if (braceletIds.has(row.braceletTypeId)) {
        return { error: 'Браслет дублируется в списке', focus: { type: 'bracelet', key: row.key } };
      }
      braceletIds.add(row.braceletTypeId);
    }
  }

  const revenueArticleIds = new Set<number>();
  for (const entry of revenueEntries) {
    const parsed = parseNonNegativeAmount(entry.amount);
    if (parsed.error || parsed.value === null) {
      return {
        error: `Статья "${entry.name || 'без названия'}": ${parsed.error}`,
        focus: { type: 'revenue', key: entry.key, field: 'amount' },
      };
    }
    const shouldInclude = parsed.value > 0 || entry.hasExisting || entry.isCustom;
    if (entry.articleId != null && shouldInclude) {
      if (revenueArticleIds.has(entry.articleId)) {
        return { error: 'Статья выручки дублируется', focus: { type: 'revenue', key: entry.key } };
      }
      revenueArticleIds.add(entry.articleId);
    }
    if (entry.articleId == null && shouldInclude) {
      if (!entry.name.trim()) {
        return { error: 'Укажите название для разовой статьи', focus: { type: 'revenue', key: entry.key, field: 'name' } };
      }
      if (!entry.groupId) {
        return { error: 'Укажите группу для разовой статьи', focus: { type: 'revenue', key: entry.key, field: 'group' } };
      }
      if (typeof entry.includeInTotal !== 'boolean' || typeof entry.showSeparately !== 'boolean') {
        return { error: 'Укажите параметры для разовой статьи', focus: { type: 'revenue', key: entry.key, field: 'amount' } };
      }
    }
  }

  return {};
};

export default function FinanceShiftScreen({ clubId, onSelectClub, onForbidden }: FinanceShiftScreenProps) {
  const addToast = useUiStore((state) => state.addToast);
  const [clubs, setClubs] = useState<AdminClub[]>([]);
  const [clubsStatus, setClubsStatus] = useState<'idle' | 'loading' | 'ready' | 'error' | 'unauthorized'>('idle');
  const [clubsError, setClubsError] = useState('');
  const [clubsCanRetry, setClubsCanRetry] = useState(false);
  const [nights, setNights] = useState<NightDto[]>([]);
  const [selectedNight, setSelectedNight] = useState('');
  const [nightsStatus, setNightsStatus] = useState<'idle' | 'loading' | 'ready' | 'error' | 'unauthorized'>('idle');
  const [nightsError, setNightsError] = useState('');
  const [nightsCanRetry, setNightsCanRetry] = useState(false);
  const [isUnauthorized, setIsUnauthorized] = useState(false);
  const [details, setDetails] = useState<AdminShiftReportDetails | null>(null);
  const [peopleWomen, setPeopleWomen] = useState('0');
  const [peopleMen, setPeopleMen] = useState('0');
  const [peopleRejected, setPeopleRejected] = useState('0');
  const [comment, setComment] = useState('');
  const [bracelets, setBracelets] = useState<BraceletRow[]>([]);
  const [revenueEntries, setRevenueEntries] = useState<RevenueEntryRow[]>([]);
  const [formError, setFormError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [commentError, setCommentError] = useState('');
  const commentRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const nightsAbortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const nightRequestIdRef = useRef(0);

  const { status, data, errorMessage, canRetry, reload } = useShiftReport(clubId ?? undefined, selectedNight, onForbidden);

  const focusOnValidationTarget = useCallback((target?: ValidationFocusTarget) => {
    if (!target) return;
    const baseSelector = target.type === 'bracelet' ? `[data-bracelet-key="${target.key}"]` : `[data-revenue-key="${target.key}"]`;
    const fieldSelector =
      target.type === 'bracelet'
        ? target.field
          ? `[data-bracelet-field="${target.field}"]`
          : 'input,select,textarea,button'
        : target.field
          ? `[data-revenue-field="${target.field}"]`
          : 'input,select,textarea,button';
    const container = document.querySelector(baseSelector);
    const focusTarget =
      (container?.querySelector(fieldSelector) as HTMLElement | null) ?? (container instanceof HTMLElement ? container : null);
    if (focusTarget) {
      focusTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });
      focusTarget.focus?.();
    }
  }, []);

  useEffect(() => {
    if (status === 'unauthorized') {
      setIsUnauthorized(true);
    }
  }, [status]);

  useEffect(() => {
    if (status === 'ready' && data) {
      setDetails(data);
      setPeopleWomen(String(data.report.peopleWomen));
      setPeopleMen(String(data.report.peopleMen));
      setPeopleRejected(String(data.report.peopleRejected));
      setComment(data.report.comment ?? '');
      setBracelets(buildBraceletRows(data));
      setRevenueEntries(buildRevenueRows(data));
      setFormError('');
      setCommentError('');
    }
  }, [data, status]);

  const loadClubs = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestId = ++requestIdRef.current;
    setClubsStatus('loading');
    setClubsError('');
    setClubsCanRetry(false);
    try {
      const clubsData = await listClubs(controller.signal);
      if (requestIdRef.current !== requestId) return;
      setClubs(clubsData);
      setClubsStatus('ready');
    } catch (error) {
      if (requestIdRef.current !== requestId) return;
      if (error instanceof AdminApiError) {
        if (error.status === 401) {
          setIsUnauthorized(true);
          setClubsStatus('unauthorized');
          return;
        }
        if (error.status === 403) {
          onForbidden();
          setClubsError('Нет доступа');
          setClubsStatus('error');
          setClubsCanRetry(false);
          return;
        }
        if (!error.status) {
          setClubsError('Не удалось связаться с сервером');
          setClubsCanRetry(true);
          setClubsStatus('error');
          return;
        }
        if (error.status >= 500) {
          setClubsError('Сервис временно недоступен');
          setClubsCanRetry(true);
          setClubsStatus('error');
          return;
        }
        setClubsError(error.message);
        setClubsStatus('error');
        return;
      }
      setClubsError('Не удалось загрузить список клубов');
      setClubsStatus('error');
    }
  }, [onForbidden]);

  useEffect(() => {
    void loadClubs();
    return () => abortRef.current?.abort();
  }, [loadClubs]);

  useEffect(() => {
    setSelectedNight('');
    setNights([]);
    setNightsStatus('idle');
    setNightsError('');
    setNightsCanRetry(false);
    setDetails(null);
  }, [clubId]);

  const loadNights = useCallback(async () => {
    if (!clubId) return;
    nightsAbortRef.current?.abort();
    const controller = new AbortController();
    nightsAbortRef.current = controller;
    const requestId = ++nightRequestIdRef.current;
    setNightsStatus('loading');
    setNightsError('');
    setNightsCanRetry(false);
    try {
      const response = await http.get<NightDto[]>(`/api/clubs/${clubId}/nights?limit=8`, { signal: controller.signal });
      if (nightRequestIdRef.current !== requestId) return;
      setNights(response.data);
      setNightsStatus('ready');
      if (!selectedNight && response.data.length > 0) {
        setSelectedNight(response.data[0].startUtc);
      }
    } catch (error) {
      if (isRequestCanceled(error)) return;
      if (nightRequestIdRef.current !== requestId) return;
      if (axios.isAxiosError(error)) {
        const statusCode = error.response?.status;
        if (statusCode === 401) {
          setIsUnauthorized(true);
          setNightsStatus('unauthorized');
          return;
        }
        if (statusCode === 403) {
          onForbidden();
          setNightsError('Нет доступа');
          setNightsStatus('error');
          setNightsCanRetry(false);
          return;
        }
        if (!statusCode) {
          setNightsError('Не удалось связаться с сервером');
          setNightsCanRetry(true);
          setNightsStatus('error');
          return;
        }
        if (statusCode >= 500) {
          setNightsError('Сервис временно недоступен');
          setNightsCanRetry(true);
          setNightsStatus('error');
          return;
        }
      }
      setNightsError('Не удалось загрузить ночи');
      setNightsStatus('error');
    } finally {
      if (nightsAbortRef.current === controller) {
        nightsAbortRef.current = null;
      }
    }
  }, [clubId, onForbidden, selectedNight]);

  useEffect(() => {
    if (!clubId) return;
    void loadNights();
    return () => nightsAbortRef.current?.abort();
  }, [clubId, loadNights]);

  const isClosed = details?.report.status === 'CLOSED';

  const enabledGroups = useMemo(() => {
    return details ? sortByOrderIndex(details.template.revenueGroups).filter((group) => group.enabled) : [];
  }, [details]);

  const templateGroups = useMemo(() => {
    return details ? sortByOrderIndex(details.template.revenueGroups) : [];
  }, [details]);

  const totals = useMemo(() => {
    const totalsByGroup = new Map<number, number>();
    let totalAmount = 0;
    revenueEntries.forEach((entry) => {
      const parsed = parseNonNegativeAmount(entry.amount);
      const value = parsed.value ?? 0;
      if (!Number.isFinite(value) || value < 0) return;
      if (entry.includeInTotal) {
        totalAmount += value;
        if (entry.groupId) {
          totalsByGroup.set(entry.groupId, (totalsByGroup.get(entry.groupId) ?? 0) + value);
        }
      }
    });
    return { totalAmount, totalsByGroup };
  }, [revenueEntries]);

  const indicatorsSum = useMemo(() => {
    return revenueEntries.reduce((acc, entry) => {
      if (!entry.includeInTotal && entry.showSeparately) {
        const parsed = parseNonNegativeAmount(entry.amount);
        const value = parsed.value ?? 0;
        if (Number.isFinite(value) && value >= 0) {
          return acc + value;
        }
      }
      return acc;
    }, 0);
  }, [revenueEntries]);

  const depositMismatch = useMemo(() => {
    const sumDeposits = details?.depositHints.sumDepositsForNight ?? 0;
    const mismatch = Math.abs(sumDeposits - indicatorsSum);
    return { sumDeposits, mismatch };
  }, [details, indicatorsSum]);

  const handleBraceletChange = useCallback((key: string, value: string) => {
    setBracelets((prev) => prev.map((item) => (item.key === key ? { ...item, count: value } : item)));
  }, []);

  const handleAddBracelet = useCallback(() => {
    setBracelets((prev) => [
      ...prev,
      {
        key: `custom-${createKey()}`,
        name: '',
        count: '0',
        enabled: true,
        hasExisting: false,
        savedToTemplate: false,
        isCustom: true,
      },
    ]);
  }, []);

  const handleSaveBraceletToTemplate = useCallback(
    async (row: BraceletRow) => {
      if (!clubId) return;
      const name = row.name.trim();
      if (!name) {
        setFormError('Укажите название браслета для сохранения в шаблон');
        return;
      }
      setFormError('');
      try {
        const orderIndex = details ? details.template.bracelets.length : 0;
        const created = await createFinanceBraceletType(clubId, { name, orderIndex });
        setBracelets((prev) =>
          prev.map((item) =>
            item.key === row.key
              ? {
                  ...item,
                  braceletTypeId: created.id,
                  name: created.name,
                  savedToTemplate: true,
                  isCustom: false,
                }
              : item,
          ),
        );
        addToast('Браслет добавлен в шаблон');
      } catch (error) {
        const normalized = error as AdminApiError;
        if (normalized.status === 401) {
          setIsUnauthorized(true);
          return;
        }
        if (normalized.status === 403) {
          onForbidden();
          return;
        }
        addToast(normalized.message);
      }
    },
    [addToast, clubId, details, onForbidden],
  );

  const handleRemoveBracelet = useCallback((key: string) => {
    setBracelets((prev) => prev.filter((item) => item.key !== key));
  }, []);

  const handleRevenueAmountChange = useCallback((key: string, value: string) => {
    setRevenueEntries((prev) => prev.map((item) => (item.key === key ? { ...item, amount: value } : item)));
  }, []);

  const handleRevenueToggle = useCallback((key: string, patch: Partial<RevenueEntryRow>) => {
    setRevenueEntries((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }, []);

  const handleAddRevenueEntry = useCallback(() => {
    if (enabledGroups.length === 0) {
      setFormError('Нет групп выручки, добавьте группу в шаблон');
      return;
    }
    const fallbackGroupId = enabledGroups[0]?.id ?? null;
    setRevenueEntries((prev) => [
      ...prev,
      {
        key: `custom-${createKey()}`,
        name: '',
        groupId: fallbackGroupId,
        amount: '',
        includeInTotal: false,
        showSeparately: false,
        hasExisting: false,
        isCustom: true,
        isTemplateArticle: false,
      },
    ]);
  }, [enabledGroups]);

  const handleSaveRevenueToTemplate = useCallback(
    async (row: RevenueEntryRow) => {
      if (!clubId) return;
      const name = row.name.trim();
      if (!name) {
        setFormError('Укажите название статьи для сохранения в шаблон');
        return;
      }
      if (!row.groupId) {
        setFormError('Выберите группу для статьи');
        return;
      }
      setFormError('');
      try {
        const orderIndex = details ? details.template.revenueArticles.length : 0;
        const created = await createFinanceRevenueArticle(
          clubId,
          { groupId: row.groupId, name, includeInTotal: false, showSeparately: false, orderIndex },
        );
        setRevenueEntries((prev) =>
          prev.map((item) =>
            item.key === row.key
              ? {
                  ...item,
                  articleId: created.id,
                  name: created.name,
                  isCustom: false,
                  isTemplateArticle: true,
                }
              : item,
          ),
        );
        addToast('Статья добавлена в шаблон');
      } catch (error) {
        const normalized = error as AdminApiError;
        if (normalized.status === 401) {
          setIsUnauthorized(true);
          return;
        }
        if (normalized.status === 403) {
          onForbidden();
          return;
        }
        addToast(normalized.message);
      }
    },
    [addToast, clubId, details, onForbidden],
  );

  const handleRemoveRevenueEntry = useCallback((key: string) => {
    setRevenueEntries((prev) => prev.filter((item) => item.key !== key));
  }, []);

  const resolveBraceletPayload = useCallback(
    async () => {
      if (!clubId) return { payload: [], error: 'Выберите клуб' };
      const resolved: AdminShiftReportUpdatePayload['bracelets'] = [];
      for (const row of bracelets) {
        const parsed = parseNonNegativeInt(row.count);
        if (parsed.error || parsed.value === null) {
          return { payload: [], error: `Браслеты: ${parsed.error}` };
        }
        const braceletTypeId = row.braceletTypeId;
        if (!braceletTypeId) {
          return { payload: [], error: 'Сохраните браслет в шаблон перед сохранением отчета' };
        }
        if (parsed.value > 0 || row.hasExisting) {
          resolved.push({ braceletTypeId: braceletTypeId!, count: parsed.value });
        }
      }
      return { payload: resolved };
    },
    [bracelets, clubId],
  );

  const buildUpdatePayload = useCallback(async () => {
    const womenParsed = parseNonNegativeInt(peopleWomen);
    if (womenParsed.error || womenParsed.value === null) return { payload: null, error: 'Проверьте число женщин' };
    const menParsed = parseNonNegativeInt(peopleMen);
    if (menParsed.error || menParsed.value === null) return { payload: null, error: 'Проверьте число мужчин' };
    const rejectedParsed = parseNonNegativeInt(peopleRejected);
    if (rejectedParsed.error || rejectedParsed.value === null) return { payload: null, error: 'Проверьте число отказов' };

    const braceletResult = await resolveBraceletPayload();
    if (braceletResult.error) return { payload: null, error: braceletResult.error };

    const revenuePayload: AdminShiftReportUpdatePayload['revenueEntries'] = [];
    for (const entry of revenueEntries) {
      const parsed = parseNonNegativeAmount(entry.amount);
      if (parsed.error || parsed.value === null) {
        return { payload: null, error: `Статья "${entry.name || 'без названия'}": ${parsed.error}` };
      }
      if (!entry.articleId && entry.isCustom) {
        const name = entry.name.trim();
        if (!name) {
          return { payload: null, error: 'Укажите название для разовой статьи' };
        }
        if (!entry.groupId) {
          return { payload: null, error: 'Укажите группу для разовой статьи' };
        }
      }
      if (parsed.value > 0 || entry.hasExisting || entry.isCustom) {
        revenuePayload.push({
          articleId: entry.articleId ?? null,
          name: entry.articleId ? undefined : entry.name.trim() || null,
          groupId: entry.groupId ?? null,
          amountMinor: parsed.value,
          includeInTotal: entry.includeInTotal,
          showSeparately: entry.showSeparately,
          orderIndex: entry.orderIndex ?? null,
        });
      }
    }

    const payload: AdminShiftReportUpdatePayload = {
      peopleWomen: womenParsed.value,
      peopleMen: menParsed.value,
      peopleRejected: rejectedParsed.value,
      comment: comment.trim() ? comment.trim() : null,
      bracelets: braceletResult.payload,
      revenueEntries: revenuePayload,
    };
    return { payload };
  }, [comment, peopleMen, peopleRejected, peopleWomen, resolveBraceletPayload, revenueEntries]);

  const handleSaveReport = useCallback(async () => {
    if (!details) return;
    if (isSaving) return;
    setFormError('');
    setCommentError('');
    const validation = validateShiftReportDraft({ bracelets, revenueEntries });
    if (validation.error) {
      setFormError(validation.error);
      focusOnValidationTarget(validation.focus);
      return;
    }
    setIsSaving(true);
    try {
      const update = await buildUpdatePayload();
      if (update.error || !update.payload) {
        setFormError(update.error ?? 'Проверьте данные');
        return;
      }
      const response = await updateShiftReport(details.report.clubId, details.report.id, update.payload);
      setDetails(response);
      setPeopleWomen(String(response.report.peopleWomen));
      setPeopleMen(String(response.report.peopleMen));
      setPeopleRejected(String(response.report.peopleRejected));
      setComment(response.report.comment ?? '');
      setBracelets(buildBraceletRows(response));
      setRevenueEntries(buildRevenueRows(response));
      addToast('Отчет обновлен');
    } catch (error) {
      const normalized = error as AdminApiError;
      if (normalized.status === 401) {
        setIsUnauthorized(true);
        return;
      }
      if (normalized.status === 403) {
        onForbidden();
        return;
      }
      setFormError(normalized.message);
    } finally {
      setIsSaving(false);
    }
  }, [addToast, bracelets, buildUpdatePayload, details, focusOnValidationTarget, isSaving, onForbidden, revenueEntries]);

  const handleCloseReport = useCallback(async () => {
    if (!details || isClosing) return;
    setFormError('');
    setCommentError('');
    const validation = validateShiftReportDraft({ bracelets, revenueEntries });
    if (validation.error) {
      setFormError(validation.error);
      focusOnValidationTarget(validation.focus);
      return;
    }
    setIsClosing(true);
    try {
      const update = await buildUpdatePayload();
      if (update.error || !update.payload) {
        setFormError(update.error ?? 'Проверьте данные');
        return;
      }
      const updated = await updateShiftReport(details.report.clubId, details.report.id, update.payload);
      const closed = await closeShiftReport(details.report.clubId, details.report.id);
      setDetails((prev) =>
        prev
          ? { ...prev, report: closed.report, totals: closed.totals }
          : {
              report: closed.report,
              template: updated.template,
              totals: closed.totals,
              nonTotalIndicators: updated.nonTotalIndicators,
              depositHints: updated.depositHints,
            },
      );
      setPeopleWomen(String(updated.report.peopleWomen));
      setPeopleMen(String(updated.report.peopleMen));
      setPeopleRejected(String(updated.report.peopleRejected));
      setComment(updated.report.comment ?? '');
      setBracelets(buildBraceletRows(updated));
      setRevenueEntries(buildRevenueRows(updated));
      addToast('Смена закрыта');
    } catch (error) {
      const normalized = error as AdminApiError;
      if (normalized.status === 401) {
        setIsUnauthorized(true);
        return;
      }
      if (normalized.status === 403) {
        onForbidden();
        return;
      }
      if (normalized.code === 'validation_error' && normalized.details?.comment === 'required_for_mismatch') {
        setCommentError('Нужен комментарий при расхождении депозитов');
        commentRef.current?.focus();
        return;
      }
      setFormError(normalized.message);
    } finally {
      setIsClosing(false);
    }
  }, [addToast, bracelets, buildUpdatePayload, details, focusOnValidationTarget, isClosing, onForbidden, revenueEntries]);

  const entriesByGroup = useMemo(() => {
    const grouped = new Map<number, RevenueEntryRow[]>();
    revenueEntries.forEach((entry) => {
      if (!entry.groupId) return;
      const list = grouped.get(entry.groupId) ?? [];
      list.push(entry);
      grouped.set(entry.groupId, list);
    });
    return grouped;
  }, [revenueEntries]);

  const disabledGroupEntries = useMemo(() => {
    const enabledIds = new Set(enabledGroups.map((group) => group.id));
    return revenueEntries.filter((entry) => entry.groupId && !enabledIds.has(entry.groupId));
  }, [enabledGroups, revenueEntries]);

  const nonTotalEntries = useMemo(() => revenueEntries.filter((entry) => !entry.includeInTotal), [revenueEntries]);
  const indicatorEntries = useMemo(
    () => revenueEntries.filter((entry) => !entry.includeInTotal && entry.showSeparately),
    [revenueEntries],
  );

  if (isUnauthorized) {
    return <AuthorizationRequired />;
  }

  return (
    <div className="px-4 py-6 space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-ink">Финансы · Закрытие смены</h2>
        <div className="mt-3 rounded-lg bg-surface p-4 shadow-sm space-y-4">
          <label className="text-xs text-muted">
            Клуб
            <select
              className="mt-1 w-full rounded-md border border-divider p-2 text-sm"
              value={clubId ?? ''}
              onChange={(event) => {
                const value = Number(event.target.value);
                onSelectClub(Number.isFinite(value) && value > 0 ? value : null);
              }}
              disabled={clubsStatus === 'loading'}
            >
              <option value="">Выберите клуб</option>
              {clubs.map((club) => (
                <option key={club.id} value={club.id}>
                  {club.name}
                </option>
              ))}
            </select>
          </label>
          {clubsStatus === 'loading' && <div className="text-xs text-muted">Загрузка клубов...</div>}
          {clubsStatus === 'error' && (
            <div className="space-y-2 text-xs text-danger">
              <div>{clubsError || 'Не удалось загрузить клубы'}</div>
              {clubsCanRetry && (
                <button type="button" className="rounded border border-danger-line px-3 py-1" onClick={loadClubs}>
                  Повторить
                </button>
              )}
            </div>
          )}
          <label className="text-xs text-muted">
            Ночь
            <select
              className="mt-1 w-full rounded-md border border-divider p-2 text-sm"
              value={selectedNight}
              onChange={(event) => setSelectedNight(event.target.value)}
              disabled={!clubId || nightsStatus === 'loading'}
            >
              <option value="">Выберите ночь</option>
              {nights.map((night) => (
                <option key={night.startUtc} value={night.startUtc}>
                  {night.name}
                </option>
              ))}
            </select>
          </label>
          {nightsStatus === 'loading' && <div className="text-xs text-muted">Загрузка ночей...</div>}
          {nightsStatus === 'error' && (
            <div className="space-y-2 text-xs text-danger">
              <div>{nightsError || 'Не удалось загрузить ночи'}</div>
              {nightsCanRetry && (
                <button type="button" className="rounded border border-danger-line px-3 py-1" onClick={loadNights}>
                  Повторить
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {!clubId && <div className="text-sm text-muted">Выберите клуб, чтобы начать работу с отчетом.</div>}
      {clubId && !selectedNight && <div className="text-sm text-muted">Выберите ночь, чтобы открыть отчет.</div>}
      {status === 'loading' && <div className="text-sm text-muted">Загрузка отчета...</div>}
      {status === 'error' && (
        <div className="space-y-2 text-sm text-danger">
          <div>{errorMessage || 'Не удалось загрузить отчет'}</div>
          {canRetry && (
            <button type="button" className="rounded border border-danger-line px-3 py-1 text-danger" onClick={reload}>
              Повторить
            </button>
          )}
        </div>
      )}
      {status === 'forbidden' && <div className="text-sm text-muted">Нет доступа к отчету.</div>}

      {details?.report.automaticRevenue && status === 'ready' && (
        <div className="rounded-lg border border-divider bg-surface p-4 text-sm text-ink">
          {details.totals.totalAmountMinor == null
            ? 'Смена открыта. Промежуточные отчёты доступны в финансовом кабинете.'
            : 'Выручка на закрытии · ' + new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' })
              .format(details.totals.totalAmountMinor / 100)}
        </div>
      )}
      {details && !details.report.automaticRevenue && status === 'ready' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-divider bg-surface p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-ink">Отчет смены</div>
              {isClosed && <span className="rounded bg-tint px-2 py-1 text-xs text-muted">Закрыта</span>}
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="text-xs text-muted">
                Женщины
                <input
                  className="mt-1 w-full rounded-md border border-divider p-2 text-sm"
                  value={peopleWomen}
                  onChange={(event) => setPeopleWomen(event.target.value)}
                  disabled={isClosed}
                />
              </label>
              <label className="text-xs text-muted">
                Мужчины
                <input
                  className="mt-1 w-full rounded-md border border-divider p-2 text-sm"
                  value={peopleMen}
                  onChange={(event) => setPeopleMen(event.target.value)}
                  disabled={isClosed}
                />
              </label>
              <label className="text-xs text-muted">
                Отказы
                <input
                  className="mt-1 w-full rounded-md border border-divider p-2 text-sm"
                  value={peopleRejected}
                  onChange={(event) => setPeopleRejected(event.target.value)}
                  disabled={isClosed}
                />
              </label>
            </div>
            <label className="text-xs text-muted">
              Комментарий
              <textarea
                ref={commentRef}
                className={`mt-1 w-full rounded-md border p-2 text-sm ${commentError ? 'border-danger-line' : 'border-divider'}`}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                disabled={isClosed}
                rows={3}
              />
              {commentError && <div className="mt-1 text-xs text-danger">{commentError}</div>}
            </label>
          </div>

          <div className="rounded-lg border border-divider bg-surface p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-ink">Браслеты</div>
              <button
                type="button"
                className="rounded border border-divider px-2 py-1 text-xs text-accent"
                onClick={handleAddBracelet}
                disabled={isClosed}
              >
                + добавить
              </button>
            </div>
            <div className="space-y-2">
              {bracelets.map((row) => (
                <div key={row.key} className="grid gap-2 md:grid-cols-[2fr_1fr_auto] items-center" data-bracelet-key={row.key}>
                  <div className="text-xs text-muted">
                    {row.isCustom ? (
                      <input
                        className="mt-1 w-full rounded-md border border-divider p-2 text-sm"
                        value={row.name}
                        onChange={(event) =>
                          setBracelets((prev) => prev.map((item) => (item.key === row.key ? { ...item, name: event.target.value } : item)))
                        }
                        data-bracelet-field="name"
                        placeholder="Название браслета"
                        disabled={isClosed}
                      />
                    ) : (
                      <div className="text-sm text-ink">
                        {row.name}
                        {!row.enabled && <span className="ml-2 text-xs text-muted">(архив)</span>}
                      </div>
                    )}
                  </div>
                  <input
                    className="w-full rounded-md border border-divider p-2 text-sm"
                    value={row.count}
                    onChange={(event) => handleBraceletChange(row.key, event.target.value)}
                    data-bracelet-field="count"
                    disabled={isClosed}
                  />
                  {row.isCustom ? (
                    <div className="flex flex-col gap-2">
                      <button
                        type="button"
                        className="rounded border border-divider px-2 py-1 text-xs text-accent"
                        onClick={() => handleSaveBraceletToTemplate(row)}
                        disabled={isClosed}
                      >
                        Сохранить в шаблон
                      </button>
                      <button
                        type="button"
                        className="rounded border border-divider px-2 py-1 text-xs text-muted"
                        onClick={() => handleRemoveBracelet(row.key)}
                        disabled={isClosed}
                      >
                        Удалить
                      </button>
                    </div>
                  ) : (
                    <div />
                  )}
                </div>
              ))}
              {bracelets.length === 0 && <div className="text-xs text-muted">Нет типов браслетов.</div>}
            </div>
          </div>

          <div className="rounded-lg border border-divider bg-surface p-4 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-ink">Выручка</div>
              <button
                type="button"
                className="rounded border border-divider px-2 py-1 text-xs text-accent"
                onClick={handleAddRevenueEntry}
                disabled={isClosed || enabledGroups.length === 0}
              >
                + разово
              </button>
            </div>
            {enabledGroups.length === 0 && (
              <div className="text-xs text-danger">Нет групп выручки, добавьте группу в шаблон.</div>
            )}

            {enabledGroups.map((group) => {
              const groupEntries = entriesByGroup.get(group.id) ?? [];
              return (
                <div key={group.id} className="space-y-2">
                  <div className="text-xs font-semibold text-muted">{group.name}</div>
                  {groupEntries.length === 0 && <div className="text-xs text-muted">Нет статей</div>}
                  {groupEntries.map((entry) => (
                    <div key={entry.key} className="grid gap-2 md:grid-cols-[2fr_1fr_auto] items-center" data-revenue-key={entry.key}>
                      <div className="text-xs text-muted">
                        {entry.isCustom ? (
                          <input
                            className="mt-1 w-full rounded-md border border-divider p-2 text-sm"
                            value={entry.name}
                            onChange={(event) =>
                              setRevenueEntries((prev) =>
                                prev.map((item) => (item.key === entry.key ? { ...item, name: event.target.value } : item)),
                              )
                            }
                            data-revenue-field="name"
                            placeholder="Название статьи"
                            disabled={isClosed}
                          />
                        ) : (
                          <div className="text-sm text-ink">
                            {entry.name}
                            {!entry.isTemplateArticle && <span className="ml-2 text-xs text-muted">(архив)</span>}
                          </div>
                        )}
                        {entry.isCustom && (
                          <select
                            className="mt-2 w-full rounded-md border border-divider p-2 text-sm"
                            value={entry.groupId ?? ''}
                            onChange={(event) =>
                              handleRevenueToggle(entry.key, {
                                groupId: resolveRevenueGroupId(event.target.value, entry.groupId, enabledGroups),
                              })
                            }
                            data-revenue-field="group"
                            disabled={isClosed || enabledGroups.length === 0}
                          >
                            <option value="" disabled>
                              Выберите группу
                            </option>
                            {enabledGroups.map((groupOption) => (
                              <option key={groupOption.id} value={groupOption.id}>
                                {groupOption.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                      <div className="space-y-2">
                        <MoneyInput inputMode="numeric"
                          className="w-full rounded-md border border-divider p-2 text-sm"
                          value={entry.amount}
                          onChange={(event) => handleRevenueAmountChange(entry.key, event.target.value)}
                          data-revenue-field="amount"
                          disabled={isClosed}
                        />
                        <div className="flex gap-3 text-xs text-muted">
                          <label className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={entry.includeInTotal}
                              onChange={(event) => handleRevenueToggle(entry.key, { includeInTotal: event.target.checked })}
                              disabled={isClosed}
                            />
                            В итог
                          </label>
                          <label className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={entry.showSeparately}
                              onChange={(event) => handleRevenueToggle(entry.key, { showSeparately: event.target.checked })}
                              disabled={isClosed}
                            />
                            Индикатор
                          </label>
                        </div>
                      </div>
                      {entry.isCustom ? (
                        <div className="flex flex-col gap-2">
                          <button
                            type="button"
                            className="rounded border border-divider px-2 py-1 text-xs text-accent"
                            onClick={() => handleSaveRevenueToTemplate(entry)}
                            disabled={isClosed}
                          >
                            Сохранить в шаблон
                          </button>
                          <button
                            type="button"
                            className="rounded border border-divider px-2 py-1 text-xs text-muted"
                            onClick={() => handleRemoveRevenueEntry(entry.key)}
                            disabled={isClosed}
                          >
                            Удалить
                          </button>
                        </div>
                      ) : (
                        <div />
                      )}
                    </div>
                  ))}
                </div>
              );
            })}

            {revenueEntries.filter((entry) => !entry.groupId).length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-muted">Без группы</div>
                {revenueEntries
                  .filter((entry) => !entry.groupId)
                  .map((entry) => (
                    <div key={entry.key} className="grid gap-2 md:grid-cols-[2fr_1fr_auto] items-center" data-revenue-key={entry.key}>
                      <div className="text-xs text-muted">
                        {entry.isCustom ? (
                          <>
                            <input
                              className="mt-1 w-full rounded-md border border-divider p-2 text-sm"
                              value={entry.name}
                              onChange={(event) =>
                                setRevenueEntries((prev) =>
                                  prev.map((item) => (item.key === entry.key ? { ...item, name: event.target.value } : item)),
                                )
                              }
                              data-revenue-field="name"
                              placeholder="Название статьи"
                              disabled={isClosed}
                            />
                            <select
                              className="mt-2 w-full rounded-md border border-divider p-2 text-sm"
                              value={entry.groupId ?? ''}
                              onChange={(event) =>
                                handleRevenueToggle(entry.key, {
                                  groupId: resolveRevenueGroupId(event.target.value, entry.groupId, enabledGroups),
                                })
                              }
                              data-revenue-field="group"
                              disabled={isClosed || enabledGroups.length === 0}
                            >
                              <option value="" disabled>
                                Выберите группу
                              </option>
                              {enabledGroups.map((groupOption) => (
                                <option key={groupOption.id} value={groupOption.id}>
                                  {groupOption.name}
                                </option>
                              ))}
                            </select>
                          </>
                        ) : (
                          <div className="text-sm text-ink">{entry.name || 'Без названия'}</div>
                        )}
                      </div>
                      <div className="space-y-2">
                        <MoneyInput inputMode="numeric"
                          className="w-full rounded-md border border-divider p-2 text-sm"
                          value={entry.amount}
                          onChange={(event) => handleRevenueAmountChange(entry.key, event.target.value)}
                          data-revenue-field="amount"
                          disabled={isClosed}
                        />
                        <div className="flex items-center gap-2 text-xs text-muted">
                          <span>В итог: {entry.includeInTotal ? 'да' : 'нет'}</span>
                          <span>·</span>
                          <span>Индикатор: {entry.showSeparately ? 'да' : 'нет'}</span>
                        </div>
                      </div>
                      {entry.isCustom ? (
                        <div className="flex flex-col gap-2">
                          <button
                            type="button"
                            className="rounded border border-divider px-2 py-1 text-xs text-muted"
                            onClick={() => handleRemoveRevenueEntry(entry.key)}
                            disabled={isClosed}
                          >
                            Удалить
                          </button>
                        </div>
                      ) : (
                        <div />
                      )}
                    </div>
                  ))}
              </div>
            )}

            {disabledGroupEntries.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-muted">Архивные группы</div>
                {disabledGroupEntries.map((entry) => {
                  const group = templateGroups.find((item) => item.id === entry.groupId);
                  return (
                    <div key={entry.key} className="grid gap-2 md:grid-cols-[2fr_1fr_auto] items-center" data-revenue-key={entry.key}>
                      <div className="text-sm text-ink">
                        {entry.name} · {normalizeGroupLabel(group)}
                      </div>
                      <MoneyInput inputMode="numeric"
                        className="w-full rounded-md border border-divider p-2 text-sm"
                        value={entry.amount}
                        onChange={(event) => handleRevenueAmountChange(entry.key, event.target.value)}
                        data-revenue-field="amount"
                        disabled={isClosed}
                      />
                      <div className="flex items-center gap-2 text-xs text-muted">
                        <span>В итог: {entry.includeInTotal ? 'да' : 'нет'}</span>
                        <span>·</span>
                        <span>Индикатор: {entry.showSeparately ? 'да' : 'нет'}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-divider bg-surface p-4 shadow-sm space-y-3">
            <div className="text-sm font-semibold text-ink">Итоги</div>
            <div className="text-sm text-ink">Итого по выручке: {totals.totalAmount}</div>
            <div className="space-y-1 text-xs text-muted">
              {Array.from(totals.totalsByGroup.entries()).map(([groupId, amount]) => {
                const group = templateGroups.find((item) => item.id === groupId);
                return (
                  <div key={groupId} className="flex items-center justify-between">
                    <span>{normalizeGroupLabel(group)}</span>
                    <span>{amount}</span>
                  </div>
                );
              })}
              {totals.totalsByGroup.size === 0 && <div>Нет данных по группам.</div>}
            </div>
            <div className="pt-2 border-t border-divider space-y-2 text-xs text-muted">
              <div className="font-semibold text-muted">Не в итого</div>
              {nonTotalEntries.length === 0 && <div>Нет статей вне итога.</div>}
              {nonTotalEntries.map((entry) => (
                <div key={entry.key} className="flex items-center justify-between">
                  <span>{entry.name || 'Без названия'}</span>
                  <span>{entry.amount}</span>
                </div>
              ))}
              <div className="pt-2 font-semibold text-muted">Индикаторы</div>
              {indicatorEntries.length === 0 && <div>Нет индикаторов.</div>}
              {indicatorEntries.map((entry) => (
                <div key={`indicator-${entry.key}`} className="flex items-center justify-between">
                  <span>{entry.name || 'Без названия'}</span>
                  <span>{entry.amount}</span>
                </div>
              ))}
            </div>
            <div className="pt-2 border-t border-divider space-y-1 text-xs text-muted">
              <div>Индикаторы вне итога: {indicatorsSum}</div>
              <div className={depositMismatch.mismatch > 0 ? 'text-danger' : 'text-muted'}>
                Депозиты по столам: {depositMismatch.sumDeposits} · Расхождение: {depositMismatch.mismatch}
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-divider bg-surface p-4 shadow-sm space-y-3">
            <div className="text-sm font-semibold text-ink">Подсказки по столам</div>
            <div className="text-xs text-muted">
              Сумма депозитов за ночь: {details.depositHints.sumDepositsForNight}
            </div>
            <div className="space-y-1 text-xs text-muted">
              {Object.entries(details.depositHints.allocationSummaryForNight).map(([key, value]) => (
                <div key={key} className="flex items-center justify-between">
                  <span>{key}</span>
                  <span>{value}</span>
                </div>
              ))}
              {Object.keys(details.depositHints.allocationSummaryForNight).length === 0 && <div>Нет распределений.</div>}
            </div>
          </div>

          {formError && <div className="text-sm text-danger">{formError}</div>}

          <div className="flex flex-col gap-2 md:flex-row">
            <button
              type="button"
              className="rounded bg-accent px-4 py-2 text-sm font-semibold text-on-accent disabled:opacity-50"
              onClick={handleSaveReport}
              disabled={isSaving || isClosing || isClosed}
            >
              {isSaving ? 'Сохранение...' : 'Сохранить'}
            </button>
            <button
              type="button"
              className="rounded border border-danger-line px-4 py-2 text-sm font-semibold text-danger disabled:opacity-50"
              onClick={handleCloseReport}
              disabled={isSaving || isClosing || isClosed}
            >
              {isClosing ? 'Закрытие...' : 'Закрыть смену'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
