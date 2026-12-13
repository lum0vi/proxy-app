import { useState } from 'react';
import { usePreferences } from '../lib/preferences';
import { money, type BalanceLimits } from '../lib/store';
import { rubPrice } from '../lib/balance';
import './BalanceSliders.css';

interface Props {
  limits: BalanceLimits;
  usd: string;
  rate?: string;
  disabled?: boolean;
  onChange: (usd: string) => void;
}

export function BalanceSliders({ limits, usd, rate, disabled, onChange }: Props) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const [draft, setDraft] = useState<string | null>(null);
  const min = Number(limits.min), max = Number(limits.max);
  const progress = 100 * (Number(usd) - min) / (max - min || 1);
  function select(value: number) {
    onChange(Math.min(max, Math.max(min, value)).toFixed(2));
  }
  function slider(rubles: boolean) {
    const label = rubles ? (ru ? 'Стоимость в рублях' : 'Price in rubles') : (ru ? 'Баланс ключа' : 'Key balance');
    const format = (amount: string) => rubles ? (rate ? money(rubPrice(amount, rate), locale, 'RUB') : '—') : money(amount, locale);
    const amount = (value: string) => rubles && rate ? rubPrice(value, rate) : Number(value);
    return <div className="balance-row">
      <div className="balance-label"><span>{label}</span>
        {rubles ? <strong>{format(usd)}</strong> : <label className="balance-entry">
          <input type="text" inputMode="decimal" aria-label={ru ? 'Точный баланс в USD' : 'Exact USD balance'}
            disabled={disabled} value={draft ?? usd} onFocus={event => event.target.select()}
            onChange={event => {
              const value = event.target.value.replace(',', '.');
              if (!/^\d{0,7}(?:\.\d{0,2})?$/.test(value)) return;
              setDraft(value);
              if (Number.isFinite(parseFloat(value))) select(Number(value));
            }} onBlur={() => setDraft(null)} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}/>
          USD</label>}
      </div>
      <input type="range" className="balance-range" aria-label={label} aria-valuetext={format(usd)}
        disabled={disabled || (rubles && !rate)} min={amount(limits.min)} max={amount(limits.max)} step={limits.step} value={amount(usd)}
        style={{ backgroundSize: progress + '% 6px, 100% 6px' }}
        onKeyDown={event => {
          if (!rubles || !event.key.startsWith('Arrow')) return;
          event.preventDefault();
          const direction = ['ArrowUp', 'ArrowRight'].includes(event.key) ? 1 : -1;
          select(Number(usd) + direction * Number(limits.step));
        }}
        onChange={event => select(event.target.valueAsNumber / (rubles && rate ? Number(rate) : 1))}/>
      <div className="balance-bounds"><span>{format(limits.min)}</span><span>{format(limits.max)}</span></div>
    </div>;
  }
  return <div className="balance-sliders">{slider(false)}{slider(true)}</div>;
}
