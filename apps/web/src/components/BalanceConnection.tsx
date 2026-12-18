import { useState, type FormEvent } from 'react';
import { PlugZap } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { ModelPool } from '../lib/credential-models';
import { usePreferences } from '../lib/preferences';

export type AccountPool = ModelPool & { slug: string };

export function BalanceConnection({ pools, linked, reload }: {
  pools: AccountPool[]; linked: string[]; reload: () => Promise<void>;
}) {
  const ru = usePreferences().locale === 'ru';
  const [host, setHost] = useState('');
  const [adapter, setAdapter] = useState('sub2api');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const eligible = pools.flatMap(p => {
    if (linked.includes(p.slug) || !URL.canParse(p.baseUrl)) return [];
    const url = new URL(p.baseUrl);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.origin === 'https://codex-everywhere.com') return [];
    return [{ ...p, origin: url.origin }];
  });
  const origins = [...new Set(eligible.map(p => p.origin))];
  const origin = origins.includes(host) ? host : '';
  const choices = eligible.filter(p => p.origin === origin);
  const json = adapter === 'json';
  const quota = adapter === 'newapi';

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const poolIds = data.getAll('pool');
    if (!poolIds.length) return setError(ru ? 'Выберите хотя бы один пул.' : 'Select at least one pool.');
    setPending(true);
    setError('');
    const body = JSON.stringify({ origin, adapter, poolIds, token: data.get('token'),
      ...(json && { endpoint: data.get('endpoint'), fieldPath: data.get('fieldPath'), authType: data.get('authType') }),
      ...(quota && { remoteUserId: data.get('remoteUserId') }),
      ...((quota || json) && { unitsPerUsd: data.get('unitsPerUsd') }) });
    (form.elements.namedItem('token') as HTMLInputElement).value = '';
    try {
      await api('/api/admin/provider-balances', { method: 'POST', body });
      setHost('');
      await reload();
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : 'REQUEST_ERROR';
      setError((ru ? 'Не удалось подключить баланс. Проверьте адрес, права токена и формат ответа.' :
        'Connection failed. Check the URL, token permissions and response format.') + ' (' + code + ')');
    } finally { setPending(false); }
  }
  return <details className="account-tool">
    <summary><PlugZap size={18}/>{ru ? 'Подключить API баланса' : 'Connect a balance API'}</summary>
    {!origins.length ? <p className="form-hint">{ru
      ? 'Добавьте ниже провайдера с публичным HTTPS-адресом. Для CE действует отдельная синхронизация.'
      : 'Add a provider with a public HTTPS URL below. CE has its own integration.'}</p> :
    <form onSubmit={connect} autoComplete="off">
      <fieldset disabled={pending}>
        <label className="field"><span>{ru ? 'Куда отправлять токен' : 'Token destination'}</span>
          <select required value={origin} onChange={event => {
            const value = event.target.value;
            setHost(value); setError('');
            setAdapter(value === 'https://openrouter.ai' ? 'openrouter' : value === 'https://api.deepseek.com' ? 'deepseek' : 'sub2api');
          }}>
            <option value="">{ru ? 'Выберите адрес провайдера' : 'Select provider URL'}</option>
            {origins.map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
        {origin && <div key={origin} className="account-fields">
          <label className="field"><span>API</span>
            <select value={adapter} onChange={e => setAdapter(e.target.value)}>
              {origin === 'https://openrouter.ai' && <option value="openrouter">OpenRouter</option>}
              {origin === 'https://api.deepseek.com' && <option value="deepseek">DeepSeek · USD</option>}
              <option value="sub2api">Sub2API</option><option value="newapi">New API</option>
              <option value="json">{ru ? 'Другой API · GET JSON' : 'Custom API · GET JSON'}</option>
            </select>
          </label>
          {quota && <label className="field"><span>New-Api-User ID</span><input name="remoteUserId" required pattern="[1-9][0-9]{0,18}"/></label>}
          {json && <>
            <label className="field"><span>GET</span><input name="endpoint" placeholder="/v1/balance" required/></label>
            <label className="field"><span>{ru ? 'Поле остатка' : 'Balance field'}</span><input name="fieldPath" placeholder="data.balance" required/></label>
            <label className="field"><span>{ru ? 'Авторизация' : 'Authorization'}</span><select name="authType"><option value="bearer">Bearer</option><option value="x-api-key">X-API-Key</option></select></label>
          </>}
          {(quota || json) && <label key={adapter} className="field"><span>{ru ? 'Единиц провайдера за 1 USD' : 'Units per USD'}</span>
            <input name="unitsPerUsd" type="number" step="any" min="0.00000001" defaultValue={json ? '1' : ''} required/></label>}
          <div className="account-pools">
            <p>{ru ? 'Отметьте все пулы, которые расходуют один счёт.' : 'Select all pools sharing this account.'}</p>
            {choices.map(p => <label key={p.id}><input type="checkbox" name="pool" value={p.id} defaultChecked={choices.length === 1}/>{p.name} · {p.slug}</label>)}
          </div>
          <label className="field"><span>{ru ? 'Токен для чтения баланса' : 'Balance read token'}</span>
            <input name="token" key={adapter} type="password" autoComplete="new-password" minLength={8} maxLength={4096} required/>
          </label>
          <button className="button small">{pending ? (ru ? 'Проверяем…' : 'Checking…') : (ru ? 'Проверить и подключить' : 'Verify and connect')}</button>
        </div>}
      </fieldset>
      {error && <p role="alert" className="form-error">{error}</p>}
    </form>}
  </details>;
}
