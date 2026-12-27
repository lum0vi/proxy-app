import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Check, ChevronDown, Search, X } from 'lucide-react';
import { usePreferences } from '../lib/preferences';
import { available, type CatalogItem as Entry, familyLabel, familyOf, isMedia, modelName, modelTask, setupUrl } from '../lib/model-pricing';
import { FamilyMark } from './FamilyMark';
import { CopyButton } from './CodeBlock';
import { capabilityTilt } from './capabilityTilt';
import './model-pricing.css';

type Price = (value: string | number) => string;
const id = (item: Entry) => item.protocol + '/' + item.model;
const protocols = {
  ANTHROPIC: 'Anthropic Messages', GEMINI: 'Gemini API', OPENAI: 'Responses API',
  OPENAI_CHAT: 'Chat Completions', IMAGES: 'Images API', VIDEOS: 'Videos API',
};

function prices(item: Entry, ru: boolean, price: Price) {
  if (!('available' in item)) return [];
  if (item.protocol === 'IMAGES') return [[ru ? 'За изображение' : 'Per image', price(item.perRequest)]];
  if (item.protocol === 'VIDEOS') return [[ru ? 'За секунду' : 'Per second', price(item.perSecond)]];
  return [
    [ru ? 'Входные токены' : 'Input tokens', price(item.inputPerMillion)],
    [ru ? 'Выходные токены' : 'Output tokens', price(item.outputPerMillion)],
  ];
}

function ModelDetails({ item, price, canCopy = true }: { item: Entry; price: Price; canCopy?: boolean }) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const lines = prices(item, ru, price);
  const capabilities = [protocols[item.protocol]];
  if ('available' in item && !isMedia(item)) {
    capabilities.push(ru ? 'Потоковый ответ' : 'Streaming');
    if (Number(item.cachedInputPerMillion) < Number(item.inputPerMillion)) capabilities.push(ru ? 'Кэширование входа' : 'Input caching');
    lines.push([ru ? 'Чтение кэша' : 'Cache reads', price(item.cachedInputPerMillion)]);
    if (item.protocol === 'ANTHROPIC') {
      lines.push([ru ? 'Запись в кэш на 5 минут' : 'Cache write, 5 min', price(Number(item.inputPerMillion) * 1.25)],
        [ru ? 'Запись в кэш на 1 час' : 'Cache write, 1 hour', price(Number(item.inputPerMillion) * 2)]);
    }
    if (item.longContextThreshold) {
      const threshold = new Intl.NumberFormat(locale).format(item.longContextThreshold);
      const input = Number(item.longContextMultiplier);
      const output = Number(item.longOutputMultiplier ?? input);
      lines.push([ru ? 'Контекст свыше ' + threshold + ' токенов' : 'Context over ' + threshold + ' tokens',
        input === output ? '×' + input : (ru ? 'Вход ×' : 'Input ×') + input + (ru ? ' · ответ ×' : ' · output ×') + output]);
    }
    if (Number(item.peakMultiplier) > 1) lines.push([ru ? 'В часы пик' : 'Peak hours', '×' + Number(item.peakMultiplier)]);
  }
  for (const [option, values] of Object.entries(item.mediaOptions ?? {})) {
    if (values.length) capabilities.push(option + ' · ' + values.join(', '));
  }
  return <div className="tariff-details">
    <strong>{ru ? 'Идентификатор модели' : 'Model ID'}</strong>
    <div className="tariff-id"><code>{item.model}</code>{canCopy && <CopyButton value={item.model} iconOnly/>}</div>
    <strong>{ru ? 'Возможности модели' : 'Features'}</strong>
    <div className="tariff-features">{capabilities.map(feature => <span key={feature}><Check size={16}/>{feature}</span>)}</div>
    {!!lines.length && <>
      <strong>{ru ? 'Тарификация' : 'Pricing'}{!isMedia(item) && (ru ? ' за 1 млн токенов' : ' per 1M tokens')}</strong>
      <dl>{lines.map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{amount}</dd></div>)}</dl>
    </>}
    {available(item) && <Link to={setupUrl(item)}><BookOpen size={16}/>{ru ? 'Инструкция по подключению' : 'Setup guide'}<ArrowRight size={16}/></Link>}
  </div>;
}

export function ModelRates({ items, table, price, spotlight = false }: { items: Entry[]; table: boolean; price: Price; spotlight?: boolean }) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const [open, setOpen] = useState('');
  function toggle(item: Entry) { setOpen(open === id(item) ? '' : id(item)); }
  const media = items.every(isMedia);
  if (table) return <div className="tariff-table"><table>
    <thead><tr>
      <th>{ru ? 'Модель' : 'Model'}</th>
      {media ? <th colSpan={2}>{ru ? 'Цена' : 'Price'}</th>
        : <><th>{ru ? 'Вход / 1М' : 'Input / 1M'}</th><th>{ru ? 'Выход / 1М' : 'Output / 1M'}</th></>}
    </tr></thead>
    <tbody>{items.map(item => {
      const rows = prices(item, ru, price);
      const expanded = open === id(item);
      return <Fragment key={id(item)}>
        <tr><td><button className="tariff-model-name" type="button" onClick={() => toggle(item)} aria-expanded={expanded}>
          <ChevronDown size={15}/><span>{modelName(item.model)}<code>{item.model}</code></span></button>
          {!('available' in item) ? <small>{ru ? 'Тариф не задан' : 'Rate pending'}</small> : !item.available && <small>{ru ? 'Недоступна' : 'Unavailable'}</small>}
        </td>
          {isMedia(item) ? <td colSpan={2}>{rows[0]?.join(' · ') ?? '—'}</td>
            : <><td>{rows[0]?.[1] ?? '—'}</td><td>{rows[1]?.[1] ?? '—'}</td></>}
        </tr>
        {expanded && <tr><td colSpan={3}><ModelDetails item={item} price={price} canCopy={false}/></td></tr>}
      </Fragment>;
    })}</tbody>
  </table></div>;

  return <div className="tariff-list">{items.map(item => {
    const expanded = open === id(item);
    const family = familyOf(item);
    return <article key={id(item)} data-family={family} className={spotlight ? 'tariff-card spotlight' : 'tariff-card'} ref={spotlight ? capabilityTilt : undefined}>
      <div className="tariff-heading">
        <div><h3>{modelName(item.model)}</h3><span>{modelTask(item, ru) ?? (family + ' · ' + protocols[item.protocol])}</span></div>
        {available(item) ? <span className="rate-badge">{ru ? 'Доступна' : 'Available'}</span>
          : <span>{ru ? 'Недоступна' : 'Unavailable'}</span>}
      </div>
      {!expanded ? <div className="tariff-prices">
        {'available' in item ? prices(item, ru, price).map(([label, amount]) => <div key={label}>
          {label}<strong>{amount}</strong>{!isMedia(item) && <span>{ru ? 'за 1 млн токенов' : 'per 1M tokens'}</span>}
        </div>) : <span>{ru ? 'Тариф пока не опубликован' : 'Rate pending'}</span>}
      </div> : <ModelDetails item={item} price={price}/>}
      <div className="tariff-actions">
        <button type="button" aria-expanded={expanded} onClick={() => toggle(item)}>
          {expanded ? (ru ? 'Свернуть' : 'Show less') : (ru ? 'Подробнее о модели' : 'Model details')} <ChevronDown size={16}/>
        </button>
        {available(item) && <Link className="button small ghost" to={setupUrl(item)}>{ru ? 'Подключить' : 'Connect'} <ArrowRight size={15}/></Link>}
      </div>
    </article>;
  })}</div>;
}


export function ModelGroups({ groups, table, price, standaloneFamily = false }: {
  groups: { name: string; items: Entry[] }[]; table: boolean; price: Price; standaloneFamily?: boolean;
}) {
  const { locale } = usePreferences();
  return <div className="tariff-groups">{groups.map(({ name, items }) =>
    <section key={name} data-family={name}>
      {!standaloneFamily && <h3 className="tariff-group-name">
        <FamilyMark family={name}/>{familyLabel(name, locale === 'ru')}<span>{items.length}</span>
      </h3>}
      <ModelRates items={items} table={table} price={price} spotlight={standaloneFamily}/>
    </section>
  )}</div>;
}

export function ModelSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const ru = usePreferences().locale === 'ru';
  return <div className="tariff-search">
    <Search size={18}/>
    <input type="search" aria-label={ru ? 'Поиск модели' : 'Search models'} placeholder={ru ? 'Поиск по названию модели…' : 'Search by model name…'}
      value={value} onChange={event => onChange(event.target.value)}/>
    {value && <button type="button" aria-label={ru ? 'Очистить' : 'Clear'} onClick={() => onChange('')}><X size={15}/></button>}
  </div>;
}

export function CurrencySwitch({ useRub, enabled, onChange }: {
  useRub: boolean; enabled: boolean; onChange: (value: boolean) => void;
}) {
  return <div className="tariff-switch">
    <button type="button" aria-pressed={!useRub} onClick={() => onChange(false)}>USD</button>
    <button type="button" aria-pressed={useRub} disabled={!enabled} onClick={() => onChange(true)}>RUB</button>
  </div>;
}
