import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, CircleCheck, KeyRound, Send, TerminalSquare, UserRound } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { usePreferences } from '../lib/preferences';
import type { CustomerKey, CustomerKeySummary } from '../lib/store';
import { acceptsClient } from '../lib/setup-guide';
import { api } from '../lib/api';
import { useRemote } from '../lib/useRemote';

const destinations = [
  ['chat', 'AI Chat'], ['codex', 'Codex'], ['claude', 'Claude Code'], ['opencode', 'OpenCode'], ['curl', 'curl'], ['node', 'Node.js'],
] as const;

export function GettingStarted({ keys, pendingId }: { keys?: CustomerKeySummary[]; pendingId?: string }) {
  const { user } = useAuth();
  const ru = usePreferences().locale === 'ru';
  const t = (a: string, b: string) => ru ? a : b;
  const [selected, select] = useState<number>();
  const [keyId, chooseKey] = useState('');
  const [chosenClient, chooseClient] = useState('chat');
  const [expanded, expand] = useState<boolean>();
  const { data } = useRemote(async () => {
    if (!user || keys) return null;
    const result = await api<{ keys: CustomerKeySummary[] }>('/api/keys/summary');
    return { ...result, owner: user.id };
  }, [user?.id, !!keys]);
  const list = keys ?? (data && data.owner === user?.id ? data.keys : []);
  const active = list.filter(k => k.status === 'ACTIVE' && Number(k.creditsUsed) < Number(k.creditsTotal)
    && (!k.expiresAt || Date.parse(k.expiresAt) > Date.now()));
  const key = active.find(k => k.id === keyId) ?? active[0];
  const topUp = !key && list.find(k => k.status === 'EXHAUSTED' && k.topUpProductIds.length > 0);
  const started = Boolean(key?.lastUsedAt && Number(key.creditsUsed) > 0);
  const stage = !user ? 0 : !key ? 1 : started ? 4 : 2;
  const index = selected ?? Math.min(stage, 3);
  const open = expanded ?? !(keys && started);
  const setup = key ? `/dashboard/keys/${key.id}/setup` : '/setup';
  const showClients = index === 2 && open && Boolean(key);
  const catalog = useRemote(async () => {
    if (!showClients || !key) return null;
    const result = await api<{ key: CustomerKey }>(`/api/keys/${key.id}/catalog`);
    return result.key;
  }, [showClients, key?.id]);
  const options = showClients && catalog.data?.id === key?.id ? catalog.data?.modelOptions : undefined;
  const clients = destinations.filter(([id]) => !options || options.some(m =>
    id === 'chat' ? m.protocol !== 'IMAGES' && m.protocol !== 'VIDEOS' : acceptsClient(id, m.protocol)));
  const client = clients.some(([id]) => id === chosenClient) ? chosenClient : clients[0]?.[0];
  const chat = client === 'chat';
  const usage = key ? '/dashboard/usage?key=' + key.id : '/dashboard/usage';
  const steps = [
    { icon: UserRound, label: t('Аккаунт', 'Account'), title: user ? t('Вы уже вошли', 'You’re signed in') : t('Создайте аккаунт', 'Create your account'),
      description: user ? t('В кабинете хранятся ваши ключи, заказы и история расхода.', 'Manage keys, orders and usage in your dashboard.')
        : t('Укажите почту, придумайте пароль и подтвердите адрес кодом из письма. В кабинете вы сможете продолжить с этого шага.', 'Enter your email, choose a password and verify your address with the emailed code. Resume here in your dashboard.'),
      href: user ? '/dashboard' : '/register', action: user ? t('В кабинет', 'Dashboard') : t('Зарегистрироваться', 'Sign up') },
    { icon: KeyRound, label: t('API-ключ', 'API key'), title: key ? t('Ключ готов', 'Your key is ready') : pendingId ? t('Проверьте заказ', 'Check your order') : topUp ? t('Пополните ключ', 'Top up your key') : t('Выберите баланс', 'Choose your balance'),
      description: key ? t('Откройте «API-ключи» и скопируйте нужный ключ. Храните его как пароль. Каждый ключ можно настроить отдельно.', 'Open API Keys and copy the key you need. Treat it as a password. Each key has separate settings.')
        : pendingId ? t('Проверьте статус оплаты. Если вы уже оплатили заказ, дождитесь зачисления.', 'Check the payment status. If you have already paid, wait for the credit.')
        : topUp ? t('Выберите нужный ключ в разделе «Расход». После пополнения настройки сохранятся.', 'Choose the key in Usage. Its settings stay the same after a top-up.')
        : t('Укажите сумму, проверьте цену в рублях и оплатите заказ по СБП. После подтверждения оплаты ключ появится в кабинете.', 'Set your balance, check the price in rubles and pay via SBP. The key appears in your dashboard once payment is confirmed.'),
      href: key ? '/dashboard/keys' : pendingId ? '/dashboard/orders/' + pendingId : topUp ? '/dashboard/usage?key=' + topUp.id : user ? '/dashboard/buy' : '/#pricing',
      action: key ? t('Мои ключи', 'My keys') : pendingId ? t('Мой заказ', 'My order') : topUp ? t('К пополнению', 'Top up') : t('Выбрать сумму', 'Choose balance') },
    { icon: TerminalSquare, label: t('Подключение', 'Connect'), title: t('Где будете работать?', 'Where will you use it?'),
      description: !client ? t('Для этого ключа сейчас нет моделей. Проверьте каталог в кабинете.', 'No models are currently available for this key. Check your catalog.')
        : chat ? t('Скопируйте ключ из кабинета, добавьте его в настройках AI Chat и выберите доступную модель.', 'Copy your key from the dashboard, add it in AI Chat settings and select a model.')
        : t('Выберите систему и модель в инструкции, затем следуйте шагам для клиента. Если клиент недоступен для этого ключа, выберите другой.', 'Choose your OS and model in the setup guide. If this client is not available for your key, choose another.'),
      href: !client ? setup : chat ? '/dashboard/chat' : setup + '#setup-' + client + '-1', action: !client ? t('Проверить модели', 'Check models') : chat ? t('Открыть AI Chat', 'Open AI Chat') : t('К инструкции', 'View setup') },
    { icon: Send, label: t('Первый запрос', 'First request'), title: started ? t('Есть расход по ключу', 'Usage recorded') : t('Проверьте подключение', 'Test your connection'),
      description: started ? t('В разделе «Расход» проверьте модель, статус ответа и списание. Здесь же можно пополнить ключ без смены настроек.', 'Check the model, response status and charge in Usage. You can also top up without changing your settings.')
        : t('Отправьте короткое сообщение, например «Ответь одним словом: привет». Запрос платный. После ответа откройте «Расход» и проверьте статус и стоимость.', 'Send a short message like “Reply with the word hello”. This is a paid request. Check the status and cost in Usage after the reply.'),
      href: usage, action: t('Проверить расход', 'Check usage') },
  ];
  const step = steps[index]!;
  return <section className={keys ? 'journey panel' : 'journey store-section'} id="how" aria-labelledby="how-title">
    <div className="journey-head">
      <h2 id="how-title">{keys ? t('Быстрый старт', 'Quick start') : t('От регистрации до первого ответа', 'From sign-up to your first reply')}</h2>
      {keys ? <button className="button small ghost" onClick={() => expand(!open)} aria-expanded={open}>
        {started && <CircleCheck size={16}/>}{open ? t('Свернуть', 'Collapse') : t('Показать шаги', 'Show steps')}<ChevronDown size={16}/>
      </button> : <Link to="/setup">{t('Инструкции для ПК', 'Desktop guides')} <ArrowRight size={16}/></Link>}
    </div>
    {open && <div className="journey-box">
      <div className="journey-steps">{steps.map(({ label, icon: Icon }, i) =>
        <button key={i} onClick={() => select(i)} aria-current={index === i ? 'step' : undefined}>
          <span>{stage > i ? <Check size={17}/> : <Icon size={17}/>}</span>{label}
        </button>)}</div>
      <div className="journey-content">
        <div aria-live="polite">
          <div className="journey-copy" key={index}>
            <small>{t('ШАГ', 'STEP')} 0{index + 1} / 04</small>
            <h3>{step.title}</h3>
            <p>{step.description}</p>
          </div>
          {active.length > 1 && index >= 1 && <label className="field"><span>{t('Ключ', 'Key')}</span>
            <select value={key?.id} onChange={e => chooseKey(e.target.value)}>{active.map(k => <option key={k.id} value={k.id}>{k.label} · {k.keyHint}</option>)}</select></label>}
          {index === 2 && <div className="journey-clients">{clients.map(([id, name]) =>
            <button key={id} aria-pressed={client === id} onClick={() => chooseClient(id)}>{name}</button>)}</div>}
        </div>
        <div className="journey-actions">
          <Link className="button" to={step.href}>{step.action}<ArrowRight size={16}/></Link>
          <div>
            <button disabled={index === 0} onClick={() => select(index - 1)} aria-label={t('Предыдущий шаг', 'Previous step')}><ArrowLeft size={17}/></button>
            {index < 3 && <button onClick={() => select(index + 1)}>{t('Далее', 'Next')}<ChevronRight size={16}/></button>}
          </div>
        </div>
      </div>
    </div>}
  </section>;
}
