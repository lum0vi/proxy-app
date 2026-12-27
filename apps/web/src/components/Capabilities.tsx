import { ArrowRight, Layers } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePreferences } from '../lib/preferences';
import { AgentSteps, ApiFlow, CodeEditor, DailyChat } from './CapabilityScenes';
import { capabilityTilt } from './capabilityTilt';
import './capabilities.css';

export function Capabilities() {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const cards = [
    { scene: ApiFlow, title: ru ? 'AI для бизнеса' : 'AI for business',
      text: ru ? 'Интегрируйте AI в свои продукты и бизнес-процессы.' : 'Integrate AI into your products and business processes.' },
    { scene: AgentSteps, title: ru ? 'AI-агенты' : 'AI agents',
      text: ru ? 'Создавайте ИИ агентов для автоматизации задач.' : 'Build AI agents to automate tasks.' },
    { scene: CodeEditor, title: ru ? 'AI-программирование' : 'AI-assisted coding',
      text: ru ? 'Пишите код быстрее с ведущими AI-моделями.' : 'Write code faster with leading AI models.' },
  ];
  return <section className="store-section capabilities" id="compare" aria-labelledby="capabilities-title">
    <header className="store-section-heading centered"><div>
      <span className="capabilities-subtitle"><Layers size={15} aria-hidden="true"/>{ru ? 'Возможности KsApi' : 'KsApi capabilities'}</span>
      <h2 id="capabilities-title">{ru ? 'AI для каждого' : 'AI for everyone'}</h2>
      <p>{ru ? 'От повседневных задач до сложных технологических проектов.' : 'From everyday tasks to complex engineering projects.'}</p>
    </div></header>
    <div className="capabilities-grid">
      {cards.map(({ scene: Scene, title, text }) => <article ref={capabilityTilt} className={Scene === ApiFlow ? 'capability spotlight capability-business' : 'capability spotlight'} key={title}>
        <div className="capability-copy">
          <h3>{title}</h3><p>{text}</p>
        </div>
        <Scene/>
      </article>)}
      <Link ref={capabilityTilt} className="capability spotlight capability-chat" to="/dashboard/chat?from=%2F" aria-labelledby="everyday-ai-title everyday-ai-action">
        <div className="capability-copy">
          <h3 id="everyday-ai-title">{ru ? 'AI на каждый день' : 'Everyday AI'}</h3>
          <p>{ru ? 'Учитесь и создавайте вместе с AI.' : 'Learn and create with AI.'}</p>
          <span className="capability-action" id="everyday-ai-action">{ru ? 'Перейти в AI-чат' : 'Open AI Chat'} <ArrowRight size={16}/></span>
        </div>
        <DailyChat/>
      </Link>
    </div>
  </section>;
}
