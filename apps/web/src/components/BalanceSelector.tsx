import { useId, type CSSProperties } from 'react';
import { Wallet } from 'lucide-react';
import { usePreferences } from '../lib/preferences';
import { money } from '../lib/store';
import { rubCents, validBalance, type BalanceBounds } from '../lib/balance';

export function BalanceSelector({ value, onChange, bounds, disabled = false }: {
  value: string; onChange: (value: string) => void; bounds: BalanceBounds; disabled?: boolean;
}) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const id = useId();
  const minimum = Number(bounds.min), maximum = Number(bounds.max);
  const valid = validBalance(value, bounds);
  const amount = Math.min(maximum, Math.max(minimum, (rubCents(value) ?? minimum * 100) / 100));
  const progress = maximum === minimum ? 100 : (amount - minimum) / (maximum - minimum) * 100;
  const presets = [...new Set([minimum, 500, 1000, 3000, 5000, 10000].filter(n => n >= minimum && n <= maximum))];
  return <section className="balance-selector" aria-labelledby={`${id}-title`}>
    <span className="balance-selector-icon"><Wallet size={23} aria-hidden="true"/></span>
    <h3 id={`${id}-title`}>{ru ? 'Сколько положим на ключ?' : 'How much would you like on your key?'}</h3>
    <p>{ru ? 'Вы выбираете сумму. Средства расходуются только на ваши запросы.' : 'You choose the amount. Your balance pays for the requests you make.'}</p>
    <label className="balance-input-label" htmlFor={`${id}-amount`}>{ru ? 'Баланс ключа, ₽' : 'Key balance, RUB'}</label>
    <div className={`balance-amount-input${valid ? '' : ' invalid'}`}>
      <input id={`${id}-amount`} type="text" inputMode="decimal" value={value} disabled={disabled}
        onChange={event => onChange(event.target.value)} aria-invalid={!valid} aria-describedby={`${id}-help`} maxLength={11}/>
      <span aria-hidden="true">₽</span>
    </div>
    <input className="balance-range" type="range" aria-label={ru ? 'Выбрать баланс ключа в рублях' : 'Choose key balance in RUB'}
      min={minimum} max={maximum} step="0.01" value={amount} disabled={disabled || minimum === maximum}
      aria-valuetext={money(amount, locale)} style={{ '--balance-progress': `${progress}%` } as CSSProperties}
      onChange={event => onChange(event.target.value)}/>
    <div className="balance-range-labels"><span>{money(minimum, locale)}</span><span>{money(maximum, locale)}</span></div>
    <div className="balance-presets" aria-label={ru ? 'Быстрый выбор суммы' : 'Quick amounts'}>{presets.map(preset => <button key={preset} type="button"
      disabled={disabled} aria-pressed={valid && amount === preset} onClick={() => onChange(preset.toFixed(2))}>{money(preset, locale, 'RUB', 0)}</button>)}</div>
    <p id={`${id}-help`} className={valid ? 'form-hint' : 'form-error'}>{valid
      ? (ru ? 'Можно передвинуть ползунок или ввести точную сумму — вплоть до копейки.' : 'Move the slider or enter an exact amount, down to a kopeck.')
      : (ru ? `Введите сумму от ${money(minimum, locale)} до ${money(maximum, locale)} с точностью до двух знаков.`
        : `Enter ${money(minimum, locale)}–${money(maximum, locale)}, with up to two decimal places.`)}</p>
  </section>;
}
