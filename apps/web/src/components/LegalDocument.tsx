import { Children } from 'react';
import { Link } from 'react-router-dom';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import offer from '../content/offer.md?raw';
import consent from '../content/consent.md?raw';
import terms from '../content/terms.md?raw';
import privacyDraft from '../../../../docs/PRIVACY_POLICY_RU.md?raw';
import './legal-document.css';

const privacy = '# Политика конфиденциальности и обработки персональных данных Ksapi\n\n'
  + '> Проект от 10 декабря 2026 года. Реквизиты, сроки хранения и сведения о получателях ещё уточняются. Поля «ЗАПОЛНИТЬ» не являются утверждёнными условиями.\n\n'
  + '## 1.' + privacyDraft.split('\n## 1.')[1];
const documents = { offer, terms, consent, privacy };
const headingId = (heading: string) => 'legal-' + heading.toLowerCase().replace(/[^a-zа-яё0-9]+/g, '-').replace(/-$/, '');

export default function LegalDocument({ document }: { document: keyof typeof documents }) {
  const content = documents[document];
  const headings = [...content.matchAll(/^## (.+)$/gm)].map(match => match[1]!);
  return <main className="shell-width legal-page" lang="ru">
    <nav className="legal-breadcrumb" aria-label="Навигация по документам">
      <Link to="/">Ksapi</Link><span aria-hidden="true">/</span><span>Правовые документы</span>
    </nav>
    <div className="legal-layout">
      <article className="legal-content">
        <Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
          h2: ({ children }) => <h2 id={headingId(Children.toArray(children).join(''))}>{children}</h2>,
          a: ({ href, children }) => <a href={href} {...(href?.startsWith('https://') && !href.startsWith('https://ksapi.ru/') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>,
          table: ({ children }) => <div className="legal-table-scroll" tabIndex={0} role="region" aria-label="Таблица документа"><table>{children}</table></div>,
        }}>{content}</Markdown>
      </article>
      <aside className="legal-contents">
        <h2>В документе</h2>
        <nav aria-label="Оглавление">{headings.map(heading => <a key={heading} href={`#${headingId(heading)}`}>{heading}</a>)}</nav>
        <div className="legal-related"><Link to="/offer">Публичная оферта</Link><Link to="/terms">Пользовательское соглашение</Link><Link to="/consent">Согласие на обработку данных</Link><Link to="/privacy">Политика конфиденциальности</Link></div>
      </aside>
    </div>
  </main>;
}
