import { Gift, X } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { usePreferences } from '../lib/preferences';
import { money } from '../lib/store';
import { useRemote } from '../lib/useRemote';
import { CopyButton } from './CodeBlock';

interface Grant {
  apiKey: string;
  key: { id: string; label: string; creditsTotal: string; expiresAt: string; concurrencyLimit: number };
}

export function AdminTrialKeyForm({ userId, onCreated }: { userId: string; onCreated(): Promise<void> }) {
  const { locale } = usePreferences(), ru = locale === 'ru';
  const products = useRemote(() => api<{ products: { id: string; name: string; providerName: string; active: boolean }[] }>('/api/admin/products'));
  const active = products.data?.products.filter(product => product.active) ?? [];
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [grant, setGrant] = useState<Grant | null>(null);
  const [showSecret, setShowSecret] = useState(true);
  const submitting = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = new FormData(event.currentTarget);
    submitting.current = true; setBusy(true); setError('');
    try {
      const result = await api<Grant>(`/api/admin/users/${userId}/trial-keys`, { method: 'POST', body: JSON.stringify({
        requestId, productId: form.get('productId'), label: String(form.get('label')).trim(), credits: String(form.get('credits')),
        durationDays: Number(form.get('durationDays')), concurrencyLimit: Number(form.get('concurrencyLimit')),
      }) });
      setGrant(result); setShowSecret(true);
      await onCreated();
    } catch (cause) {
      const messages: Record<string, string> = {
        NO_UPSTREAM_CAPACITY: ru ? 'Нет свободного ключа провайдера с достаточным остатком. Проверьте раздел «Провайдеры».' : 'No provider key has sufficient balance and free capacity. Check Providers.',
        USER_INACTIVE: ru ? 'Сначала разблокируйте пользователя.' : 'Activate the user first.',
        PRODUCT_DISABLED: ru ? 'Товар или его провайдер отключён. Выберите другой товар.' : 'This product or its provider is disabled. Choose another product.',
        IDEMPOTENCY_CONFLICT: ru ? 'Эта операция уже выполнена с другими параметрами. Обновите список ключей.' : 'This operation was already completed with different parameters. Refresh the key list.',
      };
      setError(cause instanceof ApiError && messages[cause.code] ? messages[cause.code]!
        : cause instanceof Error ? cause.message : String(cause));
    } finally { submitting.current = false; setBusy(false); }
  }

  return <section className="panel trial-key-panel">
    <div className="panel-head"><h2><Gift size={20}/> {ru ? 'Бесплатный пробный ключ' : 'Free trial key'}</h2></div>
    <p className="form-hint">{ru ? 'Один ключ открывает все доступные модели KSAPI, включая Claude. Расход оплачивается с вашего счёта у провайдера. После исчерпания лимита или окончания срока доступ прекратится. Пополнение пробного ключа недоступно.' : 'One key covers all available KSAPI models, including Claude. Usage is billed to your provider account. Access stops when the allowance runs out or the key expires. Trial keys cannot be topped up.'}</p>
    {grant ? <div role="status">
      <p>{ru ? 'Ключ создан и добавлен в кабинет пользователя.' : 'The key was created and added to the user’s dashboard.'} <b>{grant.key.label}</b></p>
      <p>{money(grant.key.creditsTotal, locale)} · {ru ? 'до' : 'until'} {new Date(grant.key.expiresAt).toLocaleString(locale)}</p>
      {showSecret && <div className="secret-banner"><div><code>{grant.apiKey}</code></div><CopyButton value={grant.apiKey}/>
        <button type="button" className="icon-button" aria-label={ru ? 'Скрыть ключ' : 'Hide key'} onClick={() => setShowSecret(false)}><X size={18}/></button></div>}
      <button type="button" className="button ghost" disabled={busy} onClick={() => { setGrant(null); setRequestId(crypto.randomUUID()); setError(''); }}>{ru ? 'Выдать ещё один ключ' : 'Issue another key'}</button>
    </div> : products.loading ? <p>{ru ? 'Загрузка товаров…' : 'Loading products…'}</p>
      : products.error ? <p className="form-error" role="alert">{products.error} <button type="button" className="text-button" onClick={() => void products.reload()}>{ru ? 'Повторить' : 'Retry'}</button></p>
      : active.length === 0 ? <p>{ru ? 'Сначала добавьте активный товар в разделе «Товары».' : 'First add an active product in Products.'}</p>
      : <form onSubmit={event => void submit(event)} onChange={() => { setRequestId(crypto.randomUUID()); setError(''); }}>
        <fieldset className="trial-key-fields" disabled={busy}>
          <label className="field"><span>{ru ? 'Название ключа' : 'Key label'}</span><input name="label" required minLength={2} maxLength={100} defaultValue={ru ? 'Пробный ключ' : 'Trial key'}/></label>
          <label className="field"><span>{ru ? 'Товар для выдачи' : 'Product for issuance'}</span><select name="productId" required defaultValue={active[0]?.id}>
            {active.map(product => <option key={product.id} value={product.id}>{product.name} · {product.providerName}</option>)}
          </select></label>
          <label className="field"><span>{ru ? 'Лимит расхода, USD' : 'Usage allowance, USD'}</span><input name="credits" type="number" min="0.01" max="1000" step="0.01" defaultValue="1" required/></label>
          <label className="field"><span>{ru ? 'Срок, дней' : 'Validity, days'}</span><input name="durationDays" type="number" min="1" max="365" step="1" defaultValue="7" required/></label>
          <label className="field"><span>{ru ? 'Запросов одновременно' : 'Concurrent requests'}</span><input name="concurrencyLimit" type="number" min="1" max="1000" step="1" defaultValue="1" required/></label>
        </fieldset>
        <button className="button" type="submit" disabled={busy}>{busy ? (ru ? 'Создаём…' : 'Creating…') : (ru ? 'Создать бесплатный ключ' : 'Create free key')}</button>
      </form>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
