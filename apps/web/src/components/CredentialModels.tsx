import { Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { filterChoices, modelChoices, type ModelPool, type ModelSelection } from '../lib/credential-models';
import { usePreferences } from '../lib/preferences';

interface Props {
  pools: ModelPool[];
  rates: Parameters<typeof modelChoices>[1];
  value: ModelSelection;
  onChange: (selection: ModelSelection) => void;
  editing?: boolean;
  confirmed?: string[];
  loading: boolean;
  error: string | null;
  disabled: boolean;
}

export function CredentialModels({ pools, rates, value, onChange, editing, confirmed, loading, error, disabled }: Props) {
  const { t, locale } = usePreferences();
  const ru = locale === 'ru';
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('');
  const { poolId, allowedModels } = value;
  const restricted = allowedModels !== null;
  const currentPool = pools.find(pool => pool.id === poolId);
  const choices = useMemo(() => restricted ? modelChoices(pools, rates, poolId) : [], [pools, rates, poolId, restricted]);
  const families = [...new Set(choices.map(choice => choice.family))];
  const filtered = filterChoices(choices, query, families.includes(family) ? family : '');
  const picked = new Set(allowedModels);

  function reset(nextPool: string, limit: boolean) {
    setQuery('');
    setFamily('');
    onChange({ poolId: nextPool, allowedModels: limit ? [] : null });
  }

  function toggle(id: string, channel: string) {
    // Choosing the first model also fixes the destination for this secret.
    if (poolId && channel !== poolId) return;
    if (picked.has(id)) picked.delete(id);
    else picked.add(id);
    onChange({ poolId: channel, allowedModels: [...picked] });
  }

  return <fieldset className="credential-models admin-wide-field" disabled={disabled}>
    <label className="admin-checkbox model-scope-toggle">
      <input type="checkbox" checked={restricted} onChange={event => reset(poolId, event.target.checked)}/>
      {ru ? 'Подписка на конкретные модели' : 'Limit this key to specific models'}
    </label>
    {!editing && <label className="field"><span>{t('provider')}</span>
      <select name="poolId" required value={poolId || (restricted ? '' : pools[0]?.id ?? '')}
        onChange={event => reset(event.target.value, restricted)}>
        {restricted && <option value="">{ru ? 'Все каналы · выберите модель ниже' : 'All channels · choose a model below'}</option>}
        {pools.map(pool => <option key={pool.id} value={pool.id}>{pool.name}</option>)}
      </select>
    </label>}
    {restricted && <div className="model-scope-panel">
      <p className="model-scope-help">{!poolId
        ? (ru ? 'Выберите модель. Первый выбор определит канал для этого токена.' : 'The first model you select sets the provider channel for this token.')
        : (ru ? 'Ключ будет обслуживать только отмеченные модели, которые подтвердит провайдер.' : 'Only selected models confirmed by the provider can use this key.')}</p>
      {currentPool && !editing && <code className="model-scope-host">{currentPool.baseUrl}</code>}
      <label className="model-scope-search">
        <Search size={16} aria-hidden="true"/>
        <input type="search" value={query} autoComplete="off" maxLength={200}
          aria-label={ru ? 'Поиск по семейству или модели' : 'Search by family or model'}
          placeholder={ru ? 'Семейство или модель' : 'Family or model'}
          onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
          onChange={event => setQuery(event.target.value)}/>
      </label>
      {families.length > 1 && <div className="model-scope-filters" role="group" aria-label={ru ? 'Семейства' : 'Families'}>
        {['', ...families].map(name => <button key={name} type="button" aria-pressed={name === family}
          onClick={() => setFamily(name)}>{name || (ru ? 'Все' : 'All')}</button>)}
      </div>}
      <div className="model-scope-list" role="group" aria-label={ru ? 'Модели' : 'Models'}>
        {loading ? <p>{t('loading')}</p> : error ? <p role="alert">{error}</p> : !choices.length
          ? <p>{ru ? 'Нет моделей с активной ценой. Добавьте тариф для этого канала.' : 'No priced models. Add a rate for this channel first.'}</p>
          : !filtered.length ? <p>{ru ? 'По этому запросу моделей нет.' : 'No matching models.'}</p>
          : filtered.map(({ pool, model, family: group }) => <label key={pool.id + '/' + model}>
            <input type="checkbox" checked={picked.has(model)} onChange={() => toggle(model, pool.id)}
              disabled={!picked.has(model) && picked.size >= 1000}/>
            <span><b>{model}</b>{!poolId && <small>{pool.name}</small>}</span>
            <small>{confirmed && !confirmed.includes(model) ? (ru ? 'Нет в каталоге' : 'Unconfirmed') : group}</small>
          </label>)}
      </div>
      <div className="model-scope-count">
        <span aria-live="polite">{ru ? 'Выбрано' : 'Selected'} · {picked.size}</span>
        {picked.size > 0 && <button type="button" onClick={() => reset(poolId, true)}>{ru ? 'Очистить' : 'Clear'}</button>}
      </div>
      {picked.size > 0 ? <div className="model-scope-tags">
        {allowedModels.map(id => <button key={id} type="button" onClick={() => toggle(id, poolId)}
          aria-label={ru ? `Убрать ${id}` : `Remove ${id}`}>{id}<X size={13} aria-hidden="true"/></button>)}
      </div> : <p className="model-scope-help">{ru ? 'Отметьте хотя бы одну модель.' : 'Select at least one model.'}</p>}
    </div>}
  </fieldset>;
}
