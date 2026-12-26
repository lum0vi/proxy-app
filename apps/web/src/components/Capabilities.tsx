import { ArrowRight, Bot, BriefcaseBusiness, SquareTerminal } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePreferences } from '../lib/preferences';
import { ChatIcon } from './ChatIcon';

export function Capabilities() {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const cards = [
    { icon: BriefcaseBusiness, title: ru ? 'AI для бизнеса' : 'AI for business',
      text: ru ? 'Интегрируйте искусственный интеллект в свои продукты и бизнес-процессы через единый API.' : 'Integrate AI into your products and business processes through a single API.' },
    { icon: Bot, title: ru ? 'AI-агенты' : 'AI agents',
      text: ru ? 'Создайте агента, который разбирает обращения, находит нужные данные и готовит ответы.' : 'Build an agent that sorts requests, finds relevant data, and drafts replies.' },
    { icon: SquareTerminal, title: ru ? 'AI-программирование' : 'AI-assisted coding',
      text: ru ? 'Пишите и проверяйте код в Codex, Claude Code или OpenCode с одним API-ключом.' : 'Write and review code in Codex, Claude Code, or OpenCode with one API key.' },
  ];
  return <section className="store-section" id="compare" aria-labelledby="capabilities-title">
    <header className="store-section-heading"><div>
      <h2 id="capabilities-title">{ru ? 'AI для каждого' : 'AI for everyone'}</h2>
      <span className="capabilities-subtitle">{ru ? 'Возможности KsApi' : 'KsApi capabilities'}</span>
      <p>{ru ? 'От повседневных задач до сложных технологических проектов.' : 'From everyday tasks to complex engineering projects.'}</p>
    </div></header>
    <div className="capabilities-grid">
      {cards.map(({ icon: Icon, title, text }) => <article className="capability" key={title}>
        <span className="capability-icon"><Icon size={22}/></span>
        <h3>{title}</h3><p>{text}</p>
      </article>)}
      <Link className="capability capability-chat" to="/dashboard/chat?from=%2F" aria-labelledby="everyday-ai-title everyday-ai-action">
        <span className="capability-icon"><ChatIcon size={22}/></span>
        <h3 id="everyday-ai-title">{ru ? 'AI на каждый день' : 'Everyday AI'}</h3>
        <p>{ru ? 'Разберите сложную тему, придумайте идею или составьте план на неделю вместе с AI-чатом.' : 'Explore a tricky topic, brainstorm ideas, or plan your week in AI Chat.'}</p>
        <span className="capability-action" id="everyday-ai-action">{ru ? 'Перейти в AI-чат' : 'Open AI Chat'} <ArrowRight size={16}/></span>
      </Link>
    </div>
  </section>;
}
