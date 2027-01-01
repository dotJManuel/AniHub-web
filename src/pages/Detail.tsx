import { useEffect, useMemo, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import BreakEditor from '../components/BreakEditor';
import CalEditor from '../components/CalEditor';
import { SubHeader } from '../components/Header';
import { IconArrowUpRight, IconClose, IconEdit, IconPause, IconPlay, IconPlus } from '../components/Icons';
import PaceEditor from '../components/PaceEditor';
import StatPanel, { type StatCell } from '../components/StatPanel';
import { siteName } from '../components/Tile';
import Tip from '../components/Tip';
import { useAuthStatus, useLang, useMediaStatus, usePref, useT, useToast, type TFn } from '../hooks';
import { breakDraft, onBreak, resumed, setBreaks, withBreak } from '../lib/breaks';
import { applyManual, dayKey } from '../lib/calendar';
import { entryOfDetail, manualRows } from '../lib/detailCal';
import { useManualDates } from '../lib/useManualDates';
import { cleanSynopsis, fmtDateTime, fmtNum, fmtPartialDate, initials, longCountdown, slugify, weekdayTime } from '../lib/format';
import * as service from '../lib/service';
import type { AirBreak, CalEntry, Detail as DetailT, EntryInput, Link as LinkT, ManualCal, MediaType, PacePlan, ServiceId, ServiceList, Status } from '../types';

const statusOptions = (t: TFn, type: MediaType): [Status, string][] => [
  ['WATCHING', type === 'anime' ? t('st.watching') : t('st.reading')],
  ['COMPLETED', t('st.completed')],
  ['PAUSED', t('st.paused')],
  ['DROPPED', t('st.dropped')],
  ['PLANNING', t('st.planning')],
];

function hueOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

export default function Detail() {
  const t = useT();
  const params = useParams();
  const svc = params.service as ServiceId;
  const type = params.type as MediaType;
  const id = Number(params.id);
  // Si se abrió desde el calendario, "volver" regresa a él con el mismo mes y día.
  const from = (useLocation().state as { from?: string } | null)?.from;
  const fromCalendar = from && from.startsWith('/calendar') ? from : null;

  const detail = useQuery({
    queryKey: ['detail', svc, type, id],
    queryFn: () => service.getDetail(svc, type, id),
  });
  // Jikan es lento y con rate-limit: se muestra el detalle ya y esto llega después.
  const extras = useQuery({
    queryKey: ['extras', svc, type, id],
    queryFn: () => service.getExtras(svc, type, id),
    enabled: svc === 'mal',
  });
  const merged: DetailT | null = detail.data
    ? {
        ...detail.data,
        characters: extras.data?.characters ?? detail.data.characters,
        streaming: extras.data?.streaming ?? detail.data.streaming,
        externalLinks: extras.data?.externalLinks ?? detail.data.externalLinks,
      }
    : null;

  return (
    <>
      <SubHeader backTo={fromCalendar || '/'} backLabel={fromCalendar ? t('back.calendar') : t('back.list')} path={`~/${type}/${merged ? slugify(merged.title) : '…'}`}>
        {/* Cada sitio es independiente: el detalle muestra y guarda solo en el sitio desde el que se abrió. */}
        <span className="pill" title={t('sourceTitle')}>{siteName(svc)}</span>
      </SubHeader>
      <main className="container detail">
        {detail.isPending && <div className="empty">{t('detail.loading')}</div>}
        {detail.isError && (
          <div className="banner err">
            <p>{(detail.error as Error).message}</p>
          </div>
        )}
        {merged && (
          <DetailBody
            key={`${svc}-${type}-${id}`}
            d={merged}
            loadingExtras={svc === 'mal' && extras.isPending}
          />
        )}
      </main>
    </>
  );
}

function DetailBody({ d, loadingExtras }: { d: DetailT; loadingExtras: boolean }) {
  const t = useT();
  const mediaStatus = useMediaStatus();
  const { lang } = useLang();
  const toast = useToast();
  const queryClient = useQueryClient();
  const isAnime = d.type === 'anime';

  // --- Vista previa de la portada (clic fuera o Esc para cerrar) ---
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setZoom(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom]);

  // --- Pausa de la emisión: se guarda en la cuenta de este sitio ---
  const connected = useAuthStatus()[d.provider];
  const airing = isAnime && d.release === 'releasing';
  const dates = useManualDates(d.provider, connected && isAnime);
  const breaks = dates.manual[d.id]?.breaks;
  const rest = airing ? onBreak(d.next, breaks) : null;
  const [pausing, setPausing] = useState(false);
  const saveBreaks = (list: AirBreak[], msg: 'brk.paused' | 'brk.resumed') => {
    dates.save(d.id, setBreaks(dates.manual[d.id], list));
    setPausing(false);
    toast(t(msg, { title: d.title }));
  };
  // Si el calendario ya está cargado, de ahí sale desde cuándo está parado.
  const calEntry = queryClient.getQueryData<CalEntry[]>(['calendar', d.provider])?.find((e) => e.id === d.id);

  // --- Fechas (o ritmo, si ya terminó de emitirse): los mismos ajustes que en el calendario ---
  const manual = dates.manual[d.id];
  const datable = connected ? entryOfDetail(d) : null;
  const isPace = datable?.kind === 'pace';
  const myDates = datable ? manualRows(t, lang, datable, manual, fmtPartialDate) : [];
  const [dating, setDating] = useState(false);
  const [, setPaceOn] = usePref('calPace', '1');
  const saveDates = (m: ManualCal | null) => {
    dates.save(d.id, setBreaks(m || undefined, breaks || []));
    setDating(false);
  };
  const savePace = (plan: PacePlan | null) => {
    const { plan: old, ...others } = manual || {};
    dates.save(d.id, plan ? { ...others, plan } : Object.keys(others).length ? others : null);
    if (!old) setPaceOn('1'); // que se vea en el calendario lo recién añadido
    setDating(false);
  };

  // --- Panel "Mi lista" ---
  const initial = useMemo<EntryInput>(
    () => ({
      status: d.my.status || 'PLANNING',
      score: d.my.score || 0,
      progress: d.my.progress || 0,
      startDate: d.my.startDate || '',
      finishDate: d.my.finishDate || '',
    }),
    [d.my],
  );
  // En móvil el panel va justo bajo la portada y arranca plegado (con un resumen); en escritorio siempre está abierto.
  const isMobile = () => window.matchMedia('(max-width: 640px)').matches;
  const [open, setOpen] = useState(() => !isMobile());
  const [entry, setEntry] = useState<EntryInput>(initial);
  const [saved, setSaved] = useState<EntryInput>(initial);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const patch = (p: Partial<EntryInput>) => {
    setFailed(false);
    setEntry((e) => ({ ...e, ...p }));
  };
  const dirty = JSON.stringify(entry) !== JSON.stringify(saved);
  const total = d.episodes || 0;
  const clampProgress = (n: number) => Math.max(0, total ? Math.min(total, n) : n);

  // Guarda solo en el sitio desde el que se abrió el detalle.
  const save = async () => {
    setSaving(true);
    try {
      await service.setEntry(d.provider, d.type, d.id, entry);
    } catch (e) {
      setSaving(false);
      setFailed(true);
      toast(t('mylist.failedOn', { site: siteName(d.provider), msg: (e as Error).message }), true);
      return;
    }
    setSaving(false);
    queryClient.setQueryData<ServiceList>(['list', d.provider], (old) =>
      old
        ? {
            ...old,
            [d.type]: old[d.type].map((x) =>
              x.id === d.id ? { ...x, progress: entry.progress, score: entry.score } : x,
            ),
          }
        : old,
    );
    queryClient.invalidateQueries({ queryKey: ['detail', d.provider, d.type, d.id] });
    queryClient.invalidateQueries({ queryKey: ['list', d.provider] });
    queryClient.invalidateQueries({ queryKey: ['search', d.provider] });
    // El calendario solo muestra lo que estás viendo o tienes planeado: si pasa a Terminado, deja de salir.
    queryClient.invalidateQueries({ queryKey: ['calendar', d.provider] });
    setSaved(entry);
    if (isMobile()) setOpen(false);
    toast(t('mylist.savedTo', { site: siteName(d.provider) }));
  };

  // ¿Ya está en tu lista de este sitio? (los resultados del buscador pueden no estarlo)
  const onList = d.my.status !== null;

  const statusName =
    entry.status === 'REPEATING'
      ? isAnime ? t('st.repeating') : t('st.rereading')
      : statusOptions(t, d.type).find(([v]) => v === entry.status)?.[1] ?? '';
  const summary =
    !onList && !dirty
      ? t('mylist.notInList')
      : [
          statusName,
          `${isAnime ? 'EP' : 'CH'} ${entry.progress}${total ? ` / ${total}` : ''}`,
          entry.score > 0 ? `★ ${entry.score}` : '',
        ]
          .filter(Boolean)
          .join(' · ');

  const syncLabel = saving
    ? t('mylist.saving')
    : failed
      ? t('mylist.error')
      : dirty
        ? t('mylist.unsaved')
        : onList
          ? t('mylist.synced')
          : t('mylist.notInListState');
  const syncCls = failed ? ' err' : dirty || saving ? ' dirty' : '';

  // --- Datos derivados (los textos de las APIs se muestran tal cual llegan) ---
  const behind = d.airingEp != null ? Math.max(0, d.airingEp - (d.my.progress || 0)) : null;
  const syn = cleanSynopsis(d.description);
  const altTitles = [d.titles.english, d.titles.romaji, d.titles.native].filter(
    (x, i, a) => x && x !== d.title && a.indexOf(x) === i,
  );

  const cells: StatCell[] = [];
  if (d.score) cells.push({ k: 'SCORE', v: `${d.score}/${d.scoreMax}` });
  if (d.rank) cells.push({ k: 'RANKED', v: `#${fmtNum(d.rank)}` });
  if (d.popularity) cells.push({ k: 'POPULARITY', v: `#${fmtNum(d.popularity)}` });
  if (d.members != null) cells.push({ k: d.membersLabel.toUpperCase(), v: fmtNum(d.members) });
  cells.push({ k: isAnime ? 'EPISODES' : 'CHAPTERS', v: d.episodes != null ? fmtNum(d.episodes) : '—' });
  if (!isAnime && d.volumes) cells.push({ k: 'VOLUMES', v: fmtNum(d.volumes) });
  if (d.airingEp != null) cells.push({ k: 'AIRED', v: fmtNum(d.airingEp) });
  if (behind != null) cells.push({ k: 'BEHIND', v: fmtNum(behind) });
  if (d.provider === 'mal' && d.source) cells.push({ k: 'SOURCE', v: d.source.charAt(0).toUpperCase() + d.source.slice(1) });

  // Información de emisión: estreno (lo que aún no sale), inicio/fin, horario, duración, origen y clasificación.
  const info: [string, string][] = [];
  if (d.status === 'NOT_YET_RELEASED') {
    if (d.premiereAt) {
      const when = `${fmtDateTime(d.premiereAt, lang)}${d.premiereExact ? '' : ' ' + t('info.approx')}`;
      const left = d.premiereAt > Date.now() / 1000 ? ` · ${t('info.in', { time: longCountdown({ episode: 1, at: d.premiereAt }) })}` : '';
      info.push([t('info.premiere'), when + left]);
    } else {
      info.push([t('info.premiere'), d.startDate ? fmtPartialDate(d.startDate, lang) : d.season || t('info.tba')]);
    }
  } else {
    if (d.startDate) info.push([t('info.started'), fmtPartialDate(d.startDate, lang)]);
    if (d.endDate) info.push([t('info.ended'), fmtPartialDate(d.endDate, lang)]);
  }
  if (rest) {
    info.push([t('brk.date'), rest.to ? fmtPartialDate(rest.to, lang) : t('brk.tba')]);
    if (rest.ep) info.push([t('cal.nextEp'), `EP ${rest.ep}`]);
  }
  if (isAnime && d.broadcastAt && !rest) info.push([t('info.broadcast'), t('info.broadcastVal', weekdayTime(d.broadcastAt, lang))]);
  if (isAnime && d.duration) info.push([t('info.duration'), t('info.durationVal', { n: d.duration })]);
  if (d.source) info.push([t('info.source'), d.source.charAt(0).toUpperCase() + d.source.slice(1)]);
  if (d.rating) info.push([t('info.rating'), d.rating]);

  const studio = d.studios[0];
  const h = hueOf(d.title);

  return (
    <>
      {zoom && d.image && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label={d.title} onClick={() => setZoom(false)}>
          <img src={d.image} alt={d.title} onClick={(e) => e.stopPropagation()} />
          <button className="lightbox-close" aria-label={t('detail.close')} onClick={() => setZoom(false)}>
            <IconClose />
          </button>
        </div>
      )}

      {pausing && (
        <BreakEditor
          title={d.title}
          site={siteName(d.provider)}
          episodes={d.episodes}
          value={breakDraft(rest, calEntry && applyManual(calEntry, dates.manual[d.id]).breaks)}
          saved={!!rest?.mine}
          onSave={(b) => saveBreaks(withBreak(breaks, rest?.mine, b), b ? 'brk.paused' : 'brk.resumed')}
          onClose={() => setPausing(false)}
        />
      )}

      {dating && datable && !isPace && <CalEditor entry={{ ...datable, aired: calEntry?.aired }} value={manual} onSave={saveDates} onClose={() => setDating(false)} />}
      {dating && datable && isPace && (
        <PaceEditor entry={datable} value={manual?.plan} options={[]} today={dayKey(new Date())} onSave={(_, plan) => savePace(plan)} onClose={() => setDating(false)} />
      )}

      <section className="hero">
        {d.image ? (
          <button className="hero-cover zoomable" onClick={() => setZoom(true)} title={t('detail.viewFull')} aria-label={t('detail.viewFull')}>
            <img src={d.image} alt={d.title} />
          </button>
        ) : (
          <div
            className="hero-cover"
            style={{ background: `linear-gradient(160deg, oklch(0.52 0.13 ${h}), oklch(0.26 0.08 ${h}))` }}
          />
        )}
        <div className="hero-info">
          <div className="hero-head">
            <div className="row-wrap">
              {rest ? (
                <span className="pill rest">
                  <IconPause size={11} />
                  {t('brk.status')}
                </span>
              ) : (
                <span className={`pill${d.release === 'releasing' ? ' live' : ''}`}>● {mediaStatus(d.status)}</span>
              )}
              {d.format && <span className="pill">{d.format}</span>}
              {d.season && <span className="pill">{d.season}</span>}
              {studio && <span className="pill">{studio}</span>}
            </div>
            <h1>{d.title}</h1>
            {altTitles.length > 0 && <p className="alt-title">{altTitles.join(' · ')}</p>}
          </div>
          <StatPanel cells={cells} />
          <div className="row-wrap gap10">
            <a className="btn" href={d.siteUrl} target="_blank" rel="noopener noreferrer">
              <IconArrowUpRight size={15} />
              {t('detail.openOn', { site: siteName(d.provider) })}
            </a>
            {airing && connected && (
              <>
                {rest?.mine && (
                  <button type="button" className="btn" disabled={!dates.ready} onClick={() => saveBreaks(resumed(breaks, rest.mine!), 'brk.resumed')}>
                    <IconPlay />
                    {t('brk.resume')}
                  </button>
                )}
                <button type="button" className="btn" disabled={!dates.ready} onClick={() => setPausing(true)}>
                  {rest ? <IconEdit size={15} /> : <IconPause size={15} />}
                  {t(rest ? 'brk.edit' : 'brk.title')}
                </button>
                {!rest?.mine && <Tip text={t(rest ? 'tip.auto' : 'tip.pause', { site: siteName(d.provider) })} />}
              </>
            )}
            {d.streaming.map((l) => (
              <a key={l.url} className="btn" href={l.url} target="_blank" rel="noopener noreferrer">
                <IconPlay />
                {l.site}
              </a>
            ))}
          </div>
        </div>
      </section>

      <section className="dbody">
        <div className="dmain">
          {d.genres.length > 0 && (
            <div className="dsec">
              <span className="lbl">// {t('detail.genres')}</span>
              <div className="row-wrap">
                {d.genres.map((g) => (
                  <span key={g} className="pill">{g}</span>
                ))}
              </div>
            </div>
          )}
          {info.length > 0 && (
            <div className="dsec">
              <span className="lbl">// {t('detail.info')}</span>
              <dl className="info-list">
                {info.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {datable && (
            <div className="dsec">
              <div className="tip-head">
                <span className="lbl">// {t(isPace ? 'pace.title' : 'detail.dates')}</span>
                <Tip text={isPace ? t('tip.pace') : t('tip.dates', { site: siteName(d.provider) })} />
              </div>
              {myDates.length > 0 ? (
                <dl className="info-list">
                  {myDates.map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="dnote">{isPace ? t('pace.noneYet') : t('detail.noDates', { site: siteName(d.provider) })}</p>
              )}
              <div className="row-wrap">
                <button type="button" className="btn sm" disabled={!dates.ready} onClick={() => setDating(true)}>
                  {isPace && !manual?.plan ? <IconPlus size={14} /> : <IconEdit size={14} />}
                  {t(!isPace ? 'cal.edit' : manual?.plan ? 'pace.edit' : 'pace.addThis')}
                </button>
              </div>
            </div>
          )}
          {syn.text && (
            <div className="dsec">
              <span className="lbl">// {t('detail.synopsis')}</span>
              <p className="synopsis">{syn.text}</p>
              {syn.source && <span className="src-line">{t('detail.sourceLine', { x: syn.source })}</span>}
            </div>
          )}
          {d.characters.length > 0 && (
            <div className="dsec lg">
              <span className="lbl">// {t('detail.characters')}</span>
              <div className="chars">
                {d.characters.map((c, i) => (
                  <div className="char" key={`${c.name}-${i}`}>
                    <span className="av" style={{ background: `oklch(0.45 0.1 ${hueOf(c.name)})` }}>
                      {initials(c.name)}
                      {c.image && <img src={c.image} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = 'none')} />}
                    </span>
                    <span className="cn">
                      <b title={c.name}>{c.name}</b>
                      {c.role && <span>{c.role}</span>}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {loadingExtras && <span className="src-line">{t('detail.loadingExtras')}</span>}
          {d.externalLinks.length > 0 && (
            <div className="dsec">
              <span className="lbl">// {t('detail.links')}</span>
              <div className="row-wrap">
                {d.externalLinks.map((l: LinkT) => (
                  <a key={l.url} className="pill" href={l.url} target="_blank" rel="noopener noreferrer">
                    {l.site}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>

        {open && <div className="sheet-backdrop hide-d" onClick={() => setOpen(false)} />}
        <aside className={`mylist${open ? '' : ' collapsed'}`} aria-label={t('mylist.title')}>
          <div className="mylist-head">
            <h2>{t('mylist.title')}</h2>
            <span className={`sync-state${syncCls}`} role="status">{syncLabel}</span>
            <button
              className="btn sm hide-d mylist-toggle"
              aria-expanded={open}
              aria-controls="mylist-body"
              onClick={() => setOpen((v) => !v)}
            >
              {open ? t('detail.close') : onList ? t('mylist.edit') : t('mylist.add')}
            </button>
          </div>
          <p className="mylist-sum mono hide-d">{summary}</p>

          <div className="mylist-body" id="mylist-body">

          <div className="fgroup">
            <span className="lbl">{t('mylist.status')}</span>
            <div className="st-row">
              {statusOptions(t, d.type).map(([v, label]) => (
                <button key={v} className={`st${entry.status === v ? ' on' : ''}`} aria-pressed={entry.status === v} onClick={() => patch({ status: v })}>
                  {label}
                </button>
              ))}
              {entry.status === 'REPEATING' && (
                <button className="st on" aria-pressed="true">
                  {isAnime ? t('st.repeating') : t('st.rereading')}
                </button>
              )}
            </div>
          </div>

          <div className="fgroup">
            <label className="lbl" htmlFor="prog">{isAnime ? t('mylist.progressEp') : t('mylist.progressCh')}</label>
            <div className="prog-ctl">
              <button className="mini" onClick={() => patch({ progress: clampProgress(entry.progress - 1) })} aria-label={t('card.minus')}>−</button>
              <input
                id="prog"
                className="field"
                style={{ textAlign: 'center' }}
                type="number"
                inputMode="numeric"
                min={0}
                value={entry.progress}
                onChange={(e) => patch({ progress: clampProgress(Number(e.target.value) || 0) })}
              />
              <button className="mini plus" onClick={() => patch({ progress: clampProgress(entry.progress + 1) })} aria-label={t('card.plus')}>+</button>
            </div>
            {d.next && isAnime && !rest && (
              <span className="hint">{t('mylist.next', { ep: d.next.episode, time: longCountdown(d.next) })}</span>
            )}
          </div>

          <div className="fgroup">
            <label className="lbl" htmlFor="score">{t('mylist.score', { max: d.my.scoreMax })}</label>
            <input
              id="score"
              className="field"
              type="number"
              inputMode="numeric"
              min={0}
              max={d.my.scoreMax}
              value={entry.score}
              onChange={(e) => patch({ score: Math.max(0, Math.min(d.my.scoreMax, Number(e.target.value) || 0)) })}
            />
          </div>

          <div className="two">
            <div className="fgroup">
              <label className="lbl" htmlFor="sd">{t('mylist.start')}</label>
              <input id="sd" className="field" type="date" value={entry.startDate} onChange={(e) => patch({ startDate: e.target.value })} />
            </div>
            <div className="fgroup">
              <label className="lbl" htmlFor="fd">{t('mylist.end')}</label>
              <input id="fd" className="field" type="date" value={entry.finishDate} onChange={(e) => patch({ finishDate: e.target.value })} />
            </div>
          </div>

          <button className="save" onClick={save} disabled={saving}>
            {saving ? t('mylist.savingBtn') : onList ? t('mylist.saveChanges') : t('mylist.addToList')}
          </button>
          </div>
        </aside>
      </section>
    </>
  );
}
