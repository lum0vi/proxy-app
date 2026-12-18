import { RefreshCw } from 'lucide-react';
import { BalanceConnection, type AccountPool } from './BalanceConnection';
import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { usePreferences } from '../lib/preferences';
import { money } from '../lib/store';
import { useRemote } from '../lib/useRemote';

interface Balance {
  provider: string;
  sourceId: string | null;
  adapter: string | null;
  poolSlugs: string[];
  availableUsd: string | null;
  balanceUsd: string | null;
  lowThresholdUsd: string;
  checkedAt: string | null;
  lastError: string | null;
  enabled: boolean;
  lowBalance: boolean;
  stale: boolean;
  notificationStatus: 'PENDING' | 'SENT' | 'CANCELLED' | null;
  notificationError: string | null;
}

export function ProviderBalances({ pools }: { pools?: AccountPool[] }) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const remote = useRemote(() => api<{
    monitoring: { ceEnabled: boolean; smtpConfigured: boolean; intervalMs: number; lowThresholdUsd: string };
    balances: Balance[];
  }>('/api/admin/provider-balances'), []);
  const { reload } = remote;
  useEffect(() => {
    const timer = window.setInterval(() => void reload(), 60_000);
    return () => window.clearInterval(timer);
  }, [reload]);
  const settings = remote.data?.monitoring;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function manage(balance: Balance, disconnect = false) {
    if (disconnect && !window.confirm((ru ? 'Отключить проверку общего остатка для ' : 'Disconnect balance checks for ') + balance.poolSlugs.join(', ') + '?')) return;
    setBusy(true);
    setError('');
    try {
      await api('/api/admin/provider-balances/' + balance.sourceId + (disconnect ? '' : '/refresh'), { method: disconnect ? 'DELETE' : 'POST' });
      await reload();
    } catch (cause) {
      setError(cause instanceof ApiError && cause.code === 'BALANCE_COOLDOWN'
        ? (ru ? 'Между проверками должно пройти 15 секунд.' : 'Wait 15 seconds between checks.')
        : cause instanceof Error ? cause.message : String(cause));
    } finally { setBusy(false); }
  }
  return <section className="panel">
    <div className="panel-head"><h2>{ru ? 'Балансы провайдеров' : 'Provider account balances'}</h2>
      <button className="button ghost small" disabled={remote.loading} onClick={() => void reload()}><RefreshCw size={15}/>{ru ? 'Обновить' : 'Refresh'}</button>
    </div>
    {remote.error && <div className="form-error" role="alert">{remote.error}</div>}
    {settings && <p className="form-hint">{settings.ceEnabled || remote.data?.balances.some(b => b.sourceId)
      ? (ru ? `Проверка каждые ${settings.intervalMs / 60_000} мин. Письмо при остатке ${money(settings.lowThresholdUsd, locale, 'USD')} или меньше.`
        : `Checked every ${settings.intervalMs / 60_000} minutes. Email at ${money(settings.lowThresholdUsd, locale, 'USD')} or below.`)
      : (ru ? 'Мониторинг CE выключен. Укажите доступ к аккаунту в .env.ce и включите CE_BALANCE_MONITOR_ENABLED или CE_AUTO_PROVISION_KEYS.'
        : 'CE monitoring is off. Set account credentials in .env.ce and enable CE_BALANCE_MONITOR_ENABLED or CE_AUTO_PROVISION_KEYS.')}</p>}
    {settings && (settings.ceEnabled || remote.data?.balances.some(b => b.sourceId)) && !settings.smtpConfigured && <div className="form-error" role="alert">{ru
      ? 'SMTP не настроен. Предупреждение появится здесь, а письмо останется в очереди. Настройте SMTP и ADMIN_ALERT_EMAIL.'
      : 'SMTP is not configured. Warnings appear here and emails remain queued. Configure SMTP and ADMIN_ALERT_EMAIL.'}</div>}
    <div className="table-scroll"><table><thead><tr>
      {[ru ? 'Провайдер' : 'Provider', ru ? 'Остаток, USD' : 'Balance, USD', ru ? 'Доступно с учётом резервов' : 'Available after holds', ru ? 'Состояние' : 'Status',
        ru ? 'Последняя проверка' : 'Last checked', ru ? 'Уведомление' : 'Notification'].map(label => <th key={label}>{label}</th>)}
    </tr></thead><tbody>{remote.data?.balances.map(balance => {
      const unknown = balance.stale || Boolean(balance.lastError);
      const status = !balance.enabled ? (ru ? 'Выключен' : 'Disabled') : unknown ? (ru ? 'Нет свежих данных' : 'No recent data')
        : balance.lowBalance ? (ru ? 'Пополните аккаунт' : 'Top up account') : (ru ? 'Достаточно средств' : 'Balance OK');
      const notification = balance.notificationStatus === 'SENT' ? (ru ? 'Отправлено' : 'Sent')
        : balance.notificationStatus === 'PENDING' ? (ru ? 'В очереди' : 'Queued') : '—';
      return <tr key={balance.provider}>
        <td>{balance.provider === 'topapi' ? 'TopAPI' : balance.adapter ?? balance.provider}{balance.poolSlugs?.map(slug => <div key={slug}><small>{slug}</small></div>)}
          {pools && balance.sourceId && <div className="card-actions">
            <button type="button" className="button ghost small" disabled={busy} onClick={() => void manage(balance)}>{ru ? 'Проверить' : 'Check'}</button>
            {balance.provider !== 'topapi' && <button type="button" className="button ghost small" disabled={busy} onClick={() => void manage(balance, true)}>{ru ? 'Отключить' : 'Disconnect'}</button>}
          </div>}
        </td><td>{balance.balanceUsd === null ? '—' : money(balance.balanceUsd, locale, 'USD')}</td>
        <td>{balance.availableUsd == null ? '—' : money(balance.availableUsd, locale, 'USD', 4)}</td>
        <td><span className={`status-pill ${!balance.enabled ? 'disabled' : unknown || balance.lowBalance ? 'degraded' : 'active'}`}><i/>{status}</span>
          {balance.lastError && <div><small className="catalog-status">{balance.lastError}</small></div>}</td>
        <td>{balance.checkedAt ? new Date(balance.checkedAt).toLocaleString(locale) : '—'}</td>
        <td>{notification}{balance.notificationError && <div><small className="catalog-status">{balance.notificationError}</small></div>}</td>
      </tr>;
    })}</tbody></table></div>
    {settings?.ceEnabled && !remote.data?.balances.length && <p>{ru ? 'Ожидаем первую проверку worker.' : 'Waiting for the worker’s first check.'}</p>}
    {error && <div className="form-error" role="alert">{error}</div>}
    {pools && remote.data && <BalanceConnection pools={pools} linked={remote.data.balances.flatMap(b => b.poolSlugs)} reload={reload}/>}
  </section>;
}
