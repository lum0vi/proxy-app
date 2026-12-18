import { lazy, useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight, BarChart3, Check, Compass, KeyRound, Monitor, MousePointerClick,
  SlidersHorizontal, Sparkles, TerminalSquare, Trophy,
} from 'lucide-react';
import { nextStep, tourSteps, type Tour, type TourStep } from '../lib/dashboard-tour';
import { usePreferences } from '../lib/preferences';
import { useTourSpotlight } from './useTourSpotlight';
import './dashboard-tour.css';

const ClientSetup = lazy(() => import('./ClientSetup').then(module => ({ default: module.ClientSetup })));

function lesson(step: TourStep, ru: boolean) {
  const t = (a: string, b: string) => ru ? a : b;
  switch (step) {
    case 'welcome': return {
      icon: Compass, title: t('Знакомство с KsApi', 'Welcome to KsApi'),
      body: t('Выберем баланс и потренируемся подключать ключ. В туре нет платежей и платных запросов.',
        'Try choosing a balance and setting up a key. The tour makes no payments or paid requests.'),
      hint: t('Нажмите «Купить ключ»', 'Click “Buy a key”'),
    };
    case 'balance': return {
      icon: SlidersHorizontal, title: t('Попробуйте выбрать сумму', 'Try setting a balance'),
      body: t('Передвиньте ползунок. Сверху вы увидите баланс ключа в долларах, а ниже — сколько заплатите в рублях.',
        'Move the slider to see the key balance in USD and the price in rubles below it.'),
    };
    case 'keys': return {
      icon: KeyRound, title: t('Где появится ключ?', 'Where is my key?'),
      body: t('После оплаты по СБП ключ появится в этом разделе. У каждого ключа свой баланс. Сейчас откроем учебный пример.',
        'After your SBP payment, your key appears here with its own balance. Let’s open a practice key.'),
      hint: t('Откройте «API-ключи»', 'Open “API keys”'),
    };
    case 'connect': return {
      icon: TerminalSquare, title: t('Подключите учебный ключ', 'Set up the practice key'),
      body: t('У каждого ключа есть инструкция для доступных моделей. В этом примере вам не придётся копировать секретный ключ.',
        'Each key has a setup guide for its available models. You don’t need to copy any secrets for this example.'),
      hint: t('Нажмите «Подключить»', 'Click “Connect”'),
    };
    case 'client': return {
      icon: Sparkles, title: t('Где будете работать?', 'Pick an app'),
      body: t('У каждого приложения свои настройки. Выберите любое, чтобы посмотреть, как меняется инструкция.',
        'Each app has its own settings. Select one to see how the instructions change.'),
      hint: t('Выберите приложение', 'Choose an app'),
    };
    case 'system': return {
      icon: Monitor, title: t('Какая у вас система?', 'Which operating system?'),
      body: t('Команды и пути к файлам зависят от системы. Выберите свою или попробуйте другой вариант.',
        'Commands and file paths depend on your operating system. Pick yours or try another.'),
      hint: t('Нажмите на название системы', 'Select an operating system'),
    };
    case 'usageHistory': return {
      icon: BarChart3, title: t('Как следить за балансом?', 'Track your balance'),
      body: t('Инструкция обновилась. После первого запроса здесь можно проверить модель и стоимость, а также пополнить ключ без смены настроек.',
        'Your guide has updated. After your first request, check its model and cost here, or top up without changing your setup.'),
      hint: t('Откройте «Расход»', 'Open “Usage”'),
    };
    case 'done': return {
      icon: Trophy, title: t('Тур пройден!', 'Tour complete!'),
      body: t('Тренировка прошла без оплаты. Когда купите свой ключ, нажмите «Подключить» или вставьте его в AI Chat прямо на сайте.',
        'Nothing was charged during this practice run. Once you buy a key, click “Connect” or paste it into AI Chat on this site.'),
    };
  }
}

// Never pass an example identifier to a real key action or a catalog endpoint.
export function TourKey({ tour }: { tour: Tour }) {
  const { t, locale } = usePreferences();
  const navigate = useNavigate();
  const ru = locale === 'ru';
  const next = nextStep(tour);
  function choose(step: 'client' | 'system') {
    if (step === tour.step && next) navigate(next.path, { replace: true, state: next.state });
  }
  return <>
    <div className="page-title"><div><span>KsApi / Demo</span><h1>{t('keys')}</h1></div></div>
    {tour.step === 'connect' ? <div data-tour-target="connect" className="tour-example panel">
      <KeyRound size={22}/>
      <div><strong>{ru ? 'Учебный ключ' : 'Practice key'}</strong>
        <small>{ru ? 'Только для тура · без списаний' : 'Tour only · no charges'}</small></div>
      <Link to="/dashboard/keys" className="button small" replace state={next?.state}>
        <TerminalSquare size={16}/>{t('connectKey')}
      </Link>
    </div> : <ClientSetup onChoose={choose}/>}
  </>;
}

export function DashboardTour({ tour }: { tour: Tour }) {
  const { locale, t } = usePreferences();
  const navigate = useNavigate();
  const ru = locale === 'ru';
  const id = useId();
  const { card, ring, target, adjusted } = useTourSpotlight(tour.step, id);
  const number = tourSteps.findIndex(item => item.id === tour.step) + 1;
  const total = tourSteps.length - 1;
  const done = tour.step === 'done';
  const next = nextStep(tour);
  const { title, body, icon: Icon, hint } = lesson(tour.step, ru);
  const unavailable = tour.step === 'balance' && target && !target.querySelector('input[type=range]');

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') navigate(tour.returnTo, { replace: true });
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [navigate, tour.returnTo]);

  return createPortal(<div className="tour-layer">
    <div className="tour-ring" ref={ring} hidden={!target} aria-hidden="true"/>
    {!target && <div className="tour-dimmer" aria-hidden="true"/>}
    <section ref={card} className="tour-card" role="dialog" tabIndex={-1}
      aria-label={ru ? 'Тур по кабинету' : 'Dashboard tour'} aria-describedby={id}>
      <div className="tour-head">
        <span className="tour-icon"><Icon size={20} aria-hidden="true"/></span>
        <strong>{done ? (ru ? 'Все шаги пройдены' : 'All steps complete')
          : ru ? `Шаг ${number} из ${total}` : `Step ${number} of ${total}`}</strong>
        {!done && <Link replace to={tour.returnTo} className="tour-skip">{ru ? 'Пропустить тур' : 'Skip tour'}</Link>}
      </div>
      <div className="tour-progress" aria-hidden="true">
        {tourSteps.slice(0, total).map(({ id }, index) => <i key={id} className={index < number ? 'filled' : ''}/>)}
      </div>
      <div id={id} aria-live="polite">
        {!target && !done ? <p>{t('loading')}</p> : <>
          <h2>{unavailable ? (ru ? 'Баланс ключа' : 'Key balance') : title}</h2>
          <p>{unavailable ? (ru ? 'При покупке вы выбираете баланс в долларах и видите стоимость в рублях до оплаты.'
            : 'When buying a key, you choose its balance in USD and see the price in rubles before paying.') : body}</p>
          {hint && <div className="tour-hint"><MousePointerClick size={18}/>{hint}</div>}
        </>}
      </div>
      {tour.step === 'balance' && next && <div className="tour-actions">
        {adjusted && <span className="tour-hint" role="status"><Check size={17}/>{ru ? 'Сумма выбрана' : 'Balance set'}</span>}
        <Link className="button small" replace to={next.path} state={next.state}>
          {!target ? (ru ? 'Пропустить шаг' : 'Skip step') : adjusted || unavailable ? (ru ? 'Дальше' : 'Next')
            : (ru ? 'Оставить как есть' : 'Keep as is')}<ArrowRight size={16}/>
        </Link>
      </div>}
      {done && <>
        <small>{ru ? 'Повторить тур можно в разделе «Обзор».' : 'Replay the tour from Overview.'}</small>
        <div className="tour-actions">
          {tour.returnTo === '/dashboard' && <Link className="button ghost small" replace to="/dashboard/buy">{t('buyKey')}</Link>}
          <Link className="button small" replace to={tour.returnTo}>
            {tour.returnTo === '/dashboard' ? (ru ? 'В кабинет' : 'Dashboard') : (ru ? 'Продолжить' : 'Continue')}<ArrowRight size={16}/>
          </Link>
        </div>
      </>}
    </section>
  </div>, document.body);
}
