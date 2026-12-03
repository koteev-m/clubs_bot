import { useEffect, useState } from 'react';
import GuestPhotoReportCard, { photoReportDate } from './GuestPhotoReportCard';
import { ShowcasePhotos, ShowcasePicture } from './GuestShowcaseMedia';
import { type GuestImageRef, type GuestImagePair, type guestApi, guestError } from './guest-api';

export interface PhotoReportSummary {
  id: string;
  title: string;
  eventDate: string;
  photoCount: number;
  published: boolean;
  cover?: GuestImageRef;
}

interface GuestReportsPage { items: PhotoReportSummary[]; hasMore: boolean }
interface GuestAlbum { report: PhotoReportSummary; photos: GuestImagePair[] }

export default function PhotoReports({ root, clubId, credential, page, reportId, request, enabled, open, back, registerViewer }: {
  root: string;
  clubId: string;
  credential: string;
  page: 'home' | 'r';
  reportId?: string;
  request: ReturnType<typeof guestApi>;
  enabled: boolean;
  open: (route: string) => void;
  back: () => void;
  registerViewer: (close?: () => void) => void;
}) {
  const [recent, setRecent] = useState<GuestReportsPage>();
  const [all, setAll] = useState<GuestReportsPage>();
  const [album, setAlbum] = useState<GuestAlbum>();
  const [failure, setFailure] = useState<{ path: string; message: string }>();
  const [attempt, retry] = useState(0);
  const prefix = root + '/photo-reports';
  const path = page === 'home' ? prefix + '?recent=1' : reportId ? prefix + '/' + reportId : prefix;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const failed = (error: unknown) => {
      if (!controller.signal.aborted) {
        if (reportId) setAlbum(undefined);
        else if (page === 'r') setAll(undefined);
        else setRecent(undefined);
        setFailure({ path, message: guestError(error) });
      }
    };
    if (reportId) {
      void request<GuestAlbum>(path, { signal: controller.signal }).then((data) => {
        if (!controller.signal.aborted && data.report.id === reportId) {
          setAlbum(data);
          setFailure(undefined);
        }
      }, failed);
    } else {
      void request<GuestReportsPage>(path, { signal: controller.signal }).then((data) => {
        if (!controller.signal.aborted) {
          (page === 'r' ? setAll : setRecent)(data);
          setFailure(undefined);
        }
      }, failed);
    }
    return () => controller.abort();
  }, [attempt, enabled, page, path, reportId, request]);

  const entries = page === 'home' ? recent : all;
  if (page === 'home' && !entries?.items.length) return null;
  const image = (scopeId: string, ref: GuestImageRef) => ({
    ...ref, src: ref.url, access: { clubId, scopeId, credential, photoReport: true },
  });
  const activeAlbum = album?.report.id === reportId ? album : undefined;
  return <section className="gs-reports" aria-label="Фотоотчёты">
    {page === 'r' && <button type="button" className="gc-back" onClick={back}>Назад</button>}
    {page === 'home' && <h2>Фотоотчёты</h2>}
    {failure?.path === path && page === 'r' ? <>
      <p role="alert">{failure.message}</p>
      <button className="gc-link" onClick={() => retry((value) => value + 1)}>Повторить</button>
    </> : reportId ? activeAlbum ? <>
      <h2>{activeAlbum.report.title}</h2>
      <p className="gc-muted">Дата вечеринки · <time dateTime={activeAlbum.report.eventDate}>{photoReportDate(activeAlbum.report.eventDate)}</time></p>
      <ShowcasePhotos key={reportId} title="Фотографии вечеринки" registerViewer={registerViewer} photos={activeAlbum.photos.map((photo) => ({
        preview: image(reportId, photo.preview), full: image(reportId, photo.full),
      }))} />
    </> : <p role="status">Загружаем альбом…</p> : entries ? entries.items.length ? entries.items.map((report) =>
      <GuestPhotoReportCard key={report.id} {...report}
        cover={report.cover && <ShowcasePicture image={image(report.id, report.cover)} className="gs-report-cover" lazy />}
        open={() => open('r/' + report.id)} />) : <p>Пока нет опубликованных фотоотчётов.</p> :
      <p role="status">Загружаем фотоотчёты…</p>}
    {page === 'home' && <button type="button" className="gc-link" onClick={() => open('r')}>Все фотоотчёты</button>}
  </section>;
}
