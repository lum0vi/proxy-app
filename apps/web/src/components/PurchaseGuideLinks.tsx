import { ArrowRight, KeyRound, TerminalSquare, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePreferences } from '../lib/preferences';

export const guideCards = [
  { slug: 'api-keys', icon: KeyRound, ru: ['Как купить API-ключ', 'Покупка, способы оплаты, несколько ключей и пополнение.'], en: ['How to buy an API key', 'Checkout, payment methods, multiple keys and top-ups.'] },
  { slug: 'tokens', icon: Wallet, ru: ['Токены и стоимость', 'Как считать расход и выбирать модель под свой бюджет.'], en: ['Tokens and pricing', 'Estimate usage and choose a model within your budget.'] },
  { slug: 'codex-api', icon: TerminalSquare, ru: ['API для Codex', 'Что нужно для подключения и работы с кодом.'], en: ['Codex API', 'What you need to connect and start coding.'] },
] as const;

export function PurchaseGuideLinks() {
  const { locale } = usePreferences();
  return <section className="store-section" aria-labelledby="guides-title">
    <div className="store-section-heading"><div><h2 id="guides-title">{locale === 'ru' ? 'Перед покупкой' : 'Before you buy'}</h2><p>{locale === 'ru' ? 'Разберитесь с ключами, ценами и подключением.' : 'Understand keys, pricing and setup.'}</p></div></div>
    <div className="purchase-guide-cards">{guideCards.map(({ slug, icon: Icon, ...copy }) => <Link className="purchase-guide-card" to={`/${slug}`} key={slug}>
      <Icon size={24} aria-hidden="true"/><h3>{copy[locale][0]}</h3><p>{copy[locale][1]}</p><ArrowRight size={20} aria-hidden="true"/>
    </Link>)}</div>
  </section>;
}
