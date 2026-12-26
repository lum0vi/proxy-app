import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Check, CircleDollarSign, Info, KeyRound, LockKeyhole, Plus, RefreshCw, RotateCcw, Search, Store, Trash2, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePreferences } from '../lib/preferences';
import { money, type PriceRates } from '../lib/store';
import { useRemote } from '../lib/useRemote';
import { describeSetting, sections, settingError, settingsList, type Parameter, type Section, type ServerParameter, type Settings } from '../lib/admin-settings';
import './admin-settings.css';

const path = '/api/admin/settings';
type Create = Pick<Parameter, 'name' | 'kind' | 'description' | 'value'>;
type Extra = { create?: Create; remove?: string };

function NewParameter({ busy, close, save, error }: {
  busy: boolean; close(): void; save(row: Create): void; error: string;
}) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Create['kind']>('text');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const value = String(data.get('value'));
    save({ name, kind, value: kind === 'number' ? value.replace(',', '.') : value, description: String(data.get('description')) });
  }
  return <dialog className="settings-dialog" ref={dialog} onCancel={event => { event.preventDefault(); if (!busy) close(); }} aria-labelledby="create-setting">
    <form onSubmit={submit}>
      <div className="panel-head"><h2 id="create-setting">{ru ? 'Новый параметр' : 'New parameter'}</h2>
        <button type="button" className="icon-button" disabled={busy} onClick={close} aria-label={ru ? 'Закрыть' : 'Close'}><X size={17}/></button>
      </div>
      <p>{ru ? 'Значение сохранится в базе. Чтобы оно влияло на работу сервиса, подключите его в коде. Секреты храните в .env.' : 'The value is stored in the database. Using it in the application requires code. Keep secrets in .env.'}</p>
      <label className="field"><span>{ru ? 'Имя' : 'Name'}</span>
        <input required value={name} onChange={e => setName(e.target.value.toUpperCase())} placeholder="SUPPORT_HOURS" pattern="[A-Z][A-Z0-9_]{0,63}" maxLength={64} autoComplete="off"/>
      </label>
      <small>{ru ? 'Для обновления при запуске укажите в .env' : 'To override at startup use'} <code>KSAPI_PARAM_{name || 'SUPPORT_HOURS'}</code></small>
      <label className="field"><span>{ru ? 'Тип' : 'Type'}</span><select value={kind} onChange={e => setKind(e.target.value as Create['kind'])}>
        <option value="text">{ru ? 'Текст' : 'Text'}</option><option value="number">{ru ? 'Число' : 'Number'}</option>
        <option value="boolean">{ru ? 'Переключатель' : 'Boolean'}</option>
      </select></label>
      <label className="field"><span>{ru ? 'Значение' : 'Value'}</span>
        {kind === 'boolean' ? <select name="value"><option value="true">{ru ? 'Включено' : 'On'}</option><option value="false">{ru ? 'Выключено' : 'Off'}</option></select>
          : <input name="value" key={kind} required={kind === 'number'} inputMode={kind === 'number' ? 'decimal' : 'text'} maxLength={2048}/>}
      </label>
      <label className="field"><span>{ru ? 'Описание' : 'Description'}</span><input name="description" maxLength={240}/></label>
      {error && <div role="alert" className="form-error">{error}</div>}
      <button className="button wide" disabled={busy}><Plus size={16}/>{ru ? 'Добавить параметр' : 'Add parameter'}</button>
    </form>
  </dialog>;
}

function Editor({ row, value, rate, fixed, set }: {
  row: Parameter; value: string; rate: string | undefined; fixed: boolean; set(value: string, manual?: boolean): void;
}) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const { title } = describeSetting(row, locale);
  if (row.kind === 'boolean') return <button type="button" role="switch" aria-checked={value === 'true'} aria-label={title}
    className="setting-switch" onClick={() => set(value === 'true' ? 'false' : 'true')}>
    {value === 'true' ? (ru ? 'Включено' : 'On') : (ru ? 'Выключено' : 'Off')}<span/>
  </button>;
  if (row.name === 'PROXY_ALLOWED_PATHS') return <textarea className="setting-input" rows={5} aria-label={title} value={value}
    maxLength={2048} onChange={e => set(e.target.value)}/>;
  const usd = row.name === 'USD_RUB_RATE';
  return <div className="setting-editor">
    {usd && <div className="segmented">
      <button type="button" aria-pressed={!fixed} className={!fixed ? 'active' : ''} onClick={() => set('', false)}>{ru ? 'ЦБ РФ' : 'CBR'}</button>
      <button type="button" aria-pressed={fixed} className={fixed ? 'active' : ''} onClick={() => {
        if (!fixed) set(rate ? rate.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : '', true);
      }}>{ru ? 'Вручную' : 'Manual'}</button>
    </div>}
    {(!usd || fixed) && <input className="setting-input" aria-label={title} value={value}
      placeholder={row.name === 'UPSTREAM_KEY_SLOT_LIMIT' ? (ru ? 'По пулу' : 'Pool default') : usd ? '₽ / USD' : ''}
      inputMode={row.kind === 'number' ? 'decimal' : 'text'} maxLength={2048} autoComplete="off"
      onChange={e => set(row.kind === 'number' ? e.target.value.replace(',', '.') : e.target.value)}/>}
  </div>;
}

function ServerRow({ row }: { row: ServerParameter }) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const source = row.source === 'env' ? '.env' : row.source === 'worker' ? '.env.ce'
    : row.source === 'default' ? (ru ? 'По умолчанию' : 'Default') : row.source;
  const status = row.configured === null ? (ru ? 'Нет свежих данных' : 'No recent report')
    : row.configured ? (ru ? 'Задано · скрыто' : 'Configured · hidden') : (ru ? 'Не задано' : 'Unset');
  return <div className="settings-server-row">
    <div className="setting-label">
      <b>{describeSetting(row, locale).title}</b>
      <div><code>{row.name}</code>{source && <span>{source}</span>}</div>
    </div>
    <span data-masked={row.value === null}>
      {row.value === null && row.configured && <LockKeyhole size={13}/>}{row.value ?? status}
    </span>
  </div>;
}

export default function AdminSettings() {
  const { locale, t } = usePreferences();
  const ru = locale === 'ru';
  const [data, setData] = useState<Settings>();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [manualRate, setManualRate] = useState(false);
  const [section, setSection] = useState<Section>('all');
  const panel = useRef<HTMLElement>(null);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [reloadId, setReloadId] = useState(0);
  const [stale, setStale] = useState(false);
  const rates = useRemote(() => api<{ rates: PriceRates | null }>('/api/price-rates'), [data?.revision]);
  const health = useRemote(() => api<{ upstream: { sellable: number; active: number; unlimited: boolean } }>('/health/ready'), [data?.revision]);
  const rate = rates.data?.rates;
  const capacity = health.data?.upstream;
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    api<Settings>(path, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setData(result); setDraft({}); setManualRate(false); setError(''); setSaved(false); setStale(false); }
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [reloadId]);
  const items = data?.items ?? [];
  const emptyRate = manualRate && !draft.USD_RUB_RATE?.trim();
  const changed = items.filter(row => draft[row.name] !== undefined && (draft[row.name] !== row.value || (row.name === 'USD_RUB_RATE' && emptyRate)));
  const dirty = changed.length > 0;
  useEffect(() => {
    if (!dirty) return;
    const prompt = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', prompt);
    return () => window.removeEventListener('beforeunload', prompt);
  }, [dirty]);
  function filter(next: Section, text = '') {
    if (panel.current && panel.current.getBoundingClientRect().top < 70) panel.current.scrollIntoView({ block: 'start', behavior: 'instant' });
    setSaved(false);
    setSection(next);
    setSearch(text);
  }
  const update = (key: string, value: string, manual = true) => {
    if (key === 'USD_RUB_RATE') setManualRate(manual);
    setDraft(old => ({ ...old, [key]: value })); setSaved(false);
    if (!stale) setError('');
  };
  function reload() {
    if (dirty && !confirm(ru ? 'Сбросить несохранённые изменения и загрузить значения с сервера?' : 'Discard edits and reload settings?')) return;
    setReloadId(id => id + 1);
    void rates.reload(); void health.reload();
  }
  async function save(extra: Extra = {}) {
    if (!data || busy || emptyRate) return;
    setBusy(true); setError(''); setSaved(false);
    try {
      const result = await api<Settings>(path, { method: 'PATCH', body: JSON.stringify({
        revision: data.revision, changes: changed.map(({ name }) => ({ name, value: draft[name] })), ...extra,
      }) });
      setData(result); setDraft({}); setManualRate(false); setCreating(false);
      if (extra.create) filter('custom');
      setSaved(true);
    } catch (e) {
      const cause = e instanceof ApiError ? e : null;
      const conflict = cause?.code === 'STALE_SETTINGS';
      if (conflict) { setCreating(false); setStale(true); }
      setError(settingError(cause?.code ?? '', locale, cause?.details));
    } finally { setBusy(false); }
  }
  const query = search.trim();
  const list = useMemo(() => data && settingsList(data, section, search, locale), [data, section, search, locale]);
  const slots = items.find(row => row.name === 'UPSTREAM_KEY_SLOT_LIMIT')?.value;
  const sales = items.find(row => row.name === 'SALES_ENABLED')?.value === 'true';
  const multiplier = items.find(row => row.name === 'PRICE_MARKUP')?.value;
  const add = ru ? 'Добавить параметр' : 'Add parameter';
  const newButton = <button className="button" disabled={busy || dirty || !data || stale}
    onClick={() => { setError(''); setSaved(false); setCreating(true); }}><Plus size={17}/>{add}</button>;
  return <div className="admin-settings">
    <div className="page-title"><div><span>Ksapi / Admin</span><h1>{t('parameters')}</h1></div>
      <div className="settings-actions">
        <button className="icon-button" disabled={busy} onClick={reload} aria-label={t('refresh')} title={t('refresh')}><RefreshCw className={busy ? 'spin' : ''} size={17}/></button>
        {newButton}
      </div>
    </div>
    {!data && !error && <div className="loading">{t('loading')}</div>}
    {data && list && <>
      <div className="settings-summary">
        <button type="button" onClick={() => filter('pricing')}><CircleDollarSign/><span>{ru ? 'Курс USD / RUB' : 'USD / RUB'}</span>
          <strong>{rate ? money(rate.usdToRub, locale, 'RUB', 8) : rates.loading ? '…' : '—'}</strong>
          <small>{rate?.source === 'configured' ? (ru ? 'Установлен вручную' : 'Manual rate') : rate
            ? (ru ? 'ЦБ РФ · ' : 'CBR · ')+new Date(rate.checkedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
            : rates.loading ? t('loading') : (ru ? 'Курс недоступен' : 'Rate unavailable')}</small>
        </button>
        <button type="button" onClick={() => filter('routing')}><KeyRound/><span>{ru ? 'Свободные места' : 'Available slots'}</span>
          <strong>{capacity?.unlimited ? '∞' : capacity?.sellable ?? '—'}</strong>
          <small>{slots === '0' ? (ru ? 'Без ограничения мест' : 'Unlimited slots') : slots ? (ru ? 'Лимит на ключ · ' : 'Slots per key · ')+slots : (ru ? 'По лимитам пулов' : 'Per pool limits')}</small>
        </button>
        <button type="button" onClick={() => filter('pricing')}><Store/><span>{ru ? 'Продажи' : 'Sales'}</span>
          <strong>{sales ? (ru ? 'Включены' : 'Enabled') : (ru ? 'Отключены' : 'Disabled')}</strong>
          <small>{ru ? 'Коэффициент цен' : 'Price multiplier'} · ×{multiplier}</small>
        </button>
      </div>
      <div className="settings-note"><Info size={16}/><span>{ru
        ? 'При запуске API значения из .env заменяют одноимённые настройки. Остальные параметры сохраняются в базе.'
        : 'On API startup, explicit .env values override the corresponding settings. Other values stay in the database.'}</span></div>
      <section className="panel settings-panel" ref={panel}>
        <div className="settings-toolbar">
          <div className="settings-filter">
            <label><Search size={17}/><input aria-label={ru ? 'Поиск параметров' : 'Search parameters'} type="search" value={search}
              onChange={e => filter(section, e.target.value)} placeholder={ru ? 'Поиск по названию или переменной' : 'Find a name or variable'}/></label>
            <select aria-label={ru ? 'Категория' : 'Category'} value={query ? 'search' : section} onChange={e => filter(e.target.value as Section)}>
              {query && <option value="search" disabled>{ru ? 'Все категории' : 'All categories'}</option>}
              {Object.entries(sections).map(([id, title]) => <option value={id} key={id}>{title[ru ? 0 : 1]}</option>)}
            </select>
            <span className="settings-count" role="status">{ru ? 'Показано' : 'Showing'} {list.count} {ru ? 'из' : 'of'} {items.length + data.environment.length}</span>
          </div>
          <div className="settings-categories">{Object.entries(sections).map(([id, title]) =>
            <button type="button" key={id} aria-pressed={!query && section === id} onClick={() => filter(id as Section)}>
              {title[ru ? 0 : 1]}{changed.some(row => row.group === id) && <i/>}
            </button>)}</div>
        </div>
        {!list.count && <div className="settings-empty">
          {query ? (ru ? 'Параметров по этому запросу нет.' : 'No matching settings.') :
            <><p>{ru ? 'Добавьте собственный текстовый, числовой или логический параметр.' : 'Add a custom text, numeric or boolean setting.'}</p>{newButton}</>}
        </div>}
        {list.editable.map(group => <fieldset disabled={busy} key={group.id} aria-label={group.title}>
          <h2 className="settings-heading">{group.title} <span>{group.rows.length}</span></h2>
          {group.rows.map(row => {
            const { title, hint } = describeSetting(row, locale);
            const value = draft[row.name] ?? row.value;
            const modified = value !== row.value || (row.name === 'USD_RUB_RATE' && emptyRate);
            const custom = row.group === 'custom';
            const source = row.source === 'env' ? '.env' : row.source === 'admin' ? (ru ? 'Админка' : 'Admin') : (ru ? 'По умолчанию' : 'Default');
            return <div className="setting-row" key={row.name} data-changed={modified}>
              <div className="setting-label">
                <b>{title}</b>
                <div><code>{row.envName}</code><span title={new Date(row.updatedAt).toLocaleString(locale)}>{source}</span></div>
                {hint && <p>{hint}</p>}
                {row.envDefined && (modified || row.source === 'admin') && <small>{ru ? 'При перезапуске заменится из .env' : 'Overridden by .env on restart'}</small>}
              </div>
              <Editor row={row} value={value} rate={rate?.usdToRub} fixed={manualRate || !!value} set={(v, manual) => update(row.name, v, manual)}/>
              <div className="setting-action">
                {modified ? <button className="icon-button" title={ru ? 'Отменить правку' : 'Undo edit'} aria-label={ru ? 'Отменить правку' : 'Undo edit'}
                  onClick={() => update(row.name, row.value, false)}><RotateCcw size={15}/></button>
                  : custom && <button className="icon-button danger" disabled={dirty || stale} title={ru ? 'Удалить' : 'Delete'} aria-label={ru ? 'Удалить' : 'Delete'}
                    onClick={() => { if (confirm((ru ? 'Удалить параметр ' : 'Delete parameter ')+row.name+'?')) void save({ remove: row.name }); }}><Trash2 size={16}/></button>}
              </div>
            </div>;
          })}
        </fieldset>)}
        {!!list.server.length && <div className="settings-environment">
          <p><LockKeyhole size={15}/>{ru ? 'Эти параметры меняются только на сервере. Секретные значения скрыты.' : 'These parameters can only be changed on the server. Secrets are hidden.'}</p>
          {list.server.map(group => <section key={group.id}>
            <h2 className="settings-heading">{group.title} <span>{group.rows.length}</span>
              <small><LockKeyhole size={13}/>{ru ? 'Только чтение' : 'Read only'}</small>
            </h2>
            {group.rows.map(row => <ServerRow key={row.name} row={row}/>)}
          </section>)}
        </div>}
      </section>
      {creating && <NewParameter busy={busy} error={error} close={() => { setCreating(false); setError(''); }} save={create => void save({ create })}/>}
    </>}
    {!creating && (dirty || error || saved) && <div className="settings-save">
      {emptyRate ? <span role="alert">{ru ? 'Укажите курс доллара или выберите ЦБ РФ.' : 'Enter a rate or choose CBR.'}</span>
        : error ? <span role="alert">{error}</span> : saved ? <span role="status"><Check size={17}/>{ru ? 'Параметры сохранены' : 'Settings saved'}</span>
        : <span>{ru ? 'Изменено' : 'Changed'} · {changed.length}</span>}
      <div className="settings-actions">
        {stale || !data ? <button className="button small ghost" onClick={reload}>{t('refresh')}</button>
          : dirty ? <><button className="button small ghost" disabled={busy} onClick={() => { setDraft({}); setManualRate(false); setError(''); }}>{ru ? 'Отменить' : 'Discard'}</button>
            <button className="button small" onClick={() => void save()} disabled={busy || emptyRate}>{busy ? t('loading') : t('save')}</button></>
          : <button className="icon-button" aria-label={ru ? 'Закрыть' : 'Close'} onClick={() => { setSaved(false); setError(''); }}><X size={16}/></button>}
      </div>
    </div>}
  </div>;
}
