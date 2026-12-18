import { useState } from 'react';
import { ArrowRight, Route } from 'lucide-react';
import { useRemote } from '../lib/useRemote';
import { api, ApiError } from '../lib/api';
import type { CustomerKey } from '../lib/store';
import { usePreferences } from '../lib/preferences';

export function ModelFallbacks({ apiKey }: { apiKey: CustomerKey }) {
  const ru = usePreferences().locale === 'ru';
  const [rules, setRules] = useState(apiKey.modelFallbacks ?? []);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const supported = apiKey.modelOptions.filter(m => !['IMAGES', 'VIDEOS'].includes(m.protocol));
  const sources = [...new Set(supported.map(m => m.model))];
  const choices = useRemote(async () => {
    if (!from) return null;
    const data = await api<{ models: string[] }>(`/api/keys/${apiKey.id}/fallback?from=${encodeURIComponent(from)}`);
    return { from, models: data.models };
  }, [from, apiKey.id]);
  const targets = choices.data?.from === from && !choices.error ? choices.data.models : [];
  async function save(source: string, target: string | null) {
    setBusy(true);
    setError('');
    try {
      const result = await api<{ modelFallbacks: typeof rules }>(`/api/keys/${apiKey.id}/fallback`, {
        method: 'PATCH', body: JSON.stringify({ from: source, to: target }),
      });
      setRules(result.modelFallbacks);
      setFrom(''); setTo('');
    } catch (cause) {
      setError(cause instanceof ApiError && cause.code === 'INVALID_FALLBACK'
        ? (ru ? 'Нужна доступная модель с тем же протоколом и ставками не выше исходных.' : 'Select an available model with the same protocol and no higher rates.')
        : cause instanceof Error ? cause.message : String(cause));
    } finally { setBusy(false); }
  }
  return <details className="account-tool panel">
    <summary><Route size={18}/>{ru ? 'Резервная модель' : 'Fallback model'} · {rules.length || (ru ? 'выключено' : 'off')}</summary>
    <p className="form-hint">{ru
      ? 'Сначала Ksapi ищет ту же модель у другого провайдера. Если свободных маршрутов нет, разрешите отправить запрос выбранной модели. Она может ответить иначе. В списке только совместимые модели со ставками не выше исходных. Итог зависит от числа токенов. После начала ответа переключения нет.'
      : 'Ksapi first looks for the same model elsewhere. If all routes are busy or unavailable, you can allow the model below to receive the request. Only compatible models with equal or lower rates are listed. Answers and token counts may differ. No switching after a response starts.'}</p>
    <div aria-live="polite">
      {rules.map(rule => <div className="account-rule" key={rule.from}>
        <code>{rule.from}</code><ArrowRight size={16}/><code>{rule.to}</code>
        <button className="button small ghost" disabled={busy} onClick={() => void save(rule.from, null)}>{ru ? 'Удалить' : 'Remove'}</button>
      </div>)}
    </div>
    {sources.length > 1 && apiKey.status === 'ACTIVE' ?
      <form className="account-fields" onSubmit={e => { e.preventDefault(); void save(from, to); }}>
        <label className="field"><span>{ru ? 'Основная модель' : 'Requested model'}</span>
          <select required disabled={busy} value={from} onChange={e => { setFrom(e.target.value); setTo(''); }}>
            <option value="">{ru ? 'Выберите модель' : 'Select model'}</option>
            {sources.map(model => <option key={model}>{model}</option>)}
          </select>
        </label>
        <label className="field"><span>{ru ? 'Замена при недоступности' : 'Fallback when unavailable'}</span>
          <select required disabled={busy || !targets.length} value={to} onChange={e => setTo(e.target.value)}>
            <option value="">{from && choices.loading ? (ru ? 'Проверяем ставки…' : 'Checking rates…') : from && !targets.length ? (ru ? 'Нет совместимых моделей' : 'No compatible models') : (ru ? 'Выберите замену' : 'Select fallback')}</option>
            {targets.map(model => <option key={model}>{model}</option>)}
          </select>
        </label>
        <button className="button small" disabled={!to || busy}>{ru ? 'Разрешить замену' : 'Allow fallback'}</button>
      </form> : <p className="form-hint">{ru ? 'Для замены нужны две доступные текстовые модели.' : 'Two available text models are needed.'}</p>}
    {choices.error && <div className="form-error" role="alert">{choices.error} <button type="button" className="button ghost small" onClick={() => void choices.reload()}>{ru ? 'Повторить' : 'Retry'}</button></div>}
    {error && <div role="alert" className="form-error">{error}</div>}
  </details>;
}
