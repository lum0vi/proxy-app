import { useState } from 'react';
import { usePreferences } from '../lib/preferences';
import { money, type BalanceLimits } from '../lib/store';
import { rubPrice, usdFromRub } from '../lib/balance';
import './BalanceSliders.css';

interface Props {
  limits: BalanceLimits;
  usd: string;
  rate?: string;
  disabled?: boolean;
  onChange: (usd: string) => void;
}

function AmountInput({ label, currency, amount, disabled, onEdit }: {
  label: string;
  currency: 'USD' | '₽';
  amount: string;
  disabled?: boolean;
  onEdit: (amount: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return <label className={currency === '₽' ? 'balance-entry rubles' : 'balance-entry'}>
    <input type="text" inputMode="decimal" aria-label={label} disabled={disabled}
      value={draft ?? amount} onFocus={event => event.currentTarget.select()}
      onChange={event => {
        const value = event.target.value.replace(/\s/g, '');
        if (!/^\d*(?:[.,]\d{0,2})?$/.test(value) || value.length > 16) return;
        setDraft(value);
        if (/\d/.test(value)) onEdit(value.replace(',', '.'));
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}/>
    {currency}
  </label>;
}

export function BalanceSliders({ limits, usd, rate, disabled, onChange }: Props) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const min = Number(limits.min), max = Number(limits.max);
  const progress = 100 * (Number(usd) - min) / (max - min || 1);
  const balanceLabel = ru ? 'Баланс ключа' : 'Key balance';
  const priceLabel = ru ? 'Стоимость в рублях' : 'Price in rubles';

  function select(value: number) {
    onChange(Math.min(max, Math.max(min, value)).toFixed(2));
  }

  return <div className="balance-sliders" data-tour-target="balance">
    <div className="balance-row">
      <div className="balance-label">
        <span>{balanceLabel}</span>
        <AmountInput label={ru ? 'Точный баланс в USD' : 'Exact USD balance'} currency="USD"
          amount={usd} disabled={disabled} onEdit={value => select(Number(value))}/>
      </div>
      <input type="range" className="balance-range" aria-label={balanceLabel} aria-valuetext={money(usd, locale)}
        disabled={disabled} min={limits.min} max={limits.max} step={limits.step} value={usd}
        style={{ backgroundSize: progress + '% 6px, 100% 6px' }}
        onChange={event => select(event.target.valueAsNumber)}/>
      <div className="balance-bounds"><span>{money(min, locale)}</span><span>{money(max, locale)}</span></div>
    </div>
    <div className="balance-label">
      <span>{priceLabel}</span>
      {rate && Number(rate) > 0
        ? <AmountInput label={priceLabel} currency="₽" disabled={disabled}
            amount={rubPrice(usd, rate).toFixed(2).replace('.', ru ? ',' : '.')} onEdit={value => select(usdFromRub(value, rate))}/>
        : <strong>—</strong>}
    </div>
  </div>;
}
