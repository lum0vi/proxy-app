import { Bot, ChartNoAxesColumn, Check, FileText, Search, UserRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { usePreferences } from '../lib/preferences';
import { visibleMotion } from '../lib/visibleMotion';
import { ChatGptIcon, ClaudeIcon, GeminiIcon } from './ModelIcons';

function Scene({ children }: { children: ReactNode }) {
  return <div className="cap-scene" aria-hidden="true" ref={visibleMotion}>
    <div className="cap-art">{children}</div>
  </div>;
}

// Each pair carries a request to KsApi and then on to a different provider.
const routes = [
  ['M37 39 V44 Q37 55 49 55 H86 Q97 55 97 69', 'M120 111 V141'],
  ['M120 39 V69', 'M143 111 Q143 125 154 125 H191 Q203 125 203 136 V141'],
  ['M203 39 V44 Q203 55 191 55 H154 Q143 55 143 69', 'M97 111 Q97 125 86 125 H49 Q37 125 37 136 V141'],
];

export function ApiFlow() {
  return <div className="cap-scene cap-flow" aria-hidden="true" ref={visibleMotion}>
    <svg className="cap-routes" viewBox="0 0 240 180" preserveAspectRatio="none" fill="none">
      {routes.flat().map((d, i) => <g key={d}>
        <path d={d}/>
        <path className="cap-pulse" d={d} pathLength={100} style={{ animationDelay: i * 1.2 + 's' }}/>
      </g>)}
    </svg>
    <div className="cap-endpoints">
      <span>CRM</span><span>ERP</span><span>App</span>
    </div>
    <div className="cap-hub">KsApi</div>
    <div className="cap-endpoints cap-models">
      <span><ChatGptIcon size={16}/>GPT</span>
      <span><ClaudeIcon size={16}/>Claude</span>
      <span><GeminiIcon size={16}/>Gemini</span>
    </div>
  </div>;
}

export function AgentSteps() {
  const ru = usePreferences().locale === 'ru';
  const steps = [
    { Icon: Search, label: ru ? 'Поиск данных' : 'Find data' },
    { Icon: ChartNoAxesColumn, label: ru ? 'Анализ' : 'Analyze results' },
    { Icon: FileText, label: ru ? 'Подготовка ответа' : 'Draft reply' },
  ];
  return <Scene>
    <div className="cap-agent"><Bot/>AI Agent</div>
    <div className="cap-tasks">
      {steps.map(({ Icon, label }) => <div className="cap-task" key={label}>
        <Icon/>{label}
        <span className="cap-status"><Check/></span>
      </div>)}
    </div>
  </Scene>;
}

export function CodeEditor() {
  return <Scene>
    <div className="cap-editor">
      <div className="cap-editor-bar"><i/><i/><i/>index.ts</div>
      <code>
        <span><b>const</b> ai = <b>new</b> <em>OpenAI</em>({'{'}</span>
        <span>{'  '}baseURL: <span className="cap-string">'https://ksapi.ru/v1'</span></span>
        <span>{'}'});</span>
        <span className="cap-comment">// Generate a reply</span>
        <span className="cap-type"><b>const</b> reply = <b>await</b> ai.responses</span>
        <span className="cap-type">{'  '}.<em>create</em>({'{'} model, input {'}'});</span>
      </code>
    </div>
  </Scene>;
}

export function DailyChat() {
  const ru = usePreferences().locale === 'ru';
  return <Scene>
    <div className="cap-question"><UserRound/>{ru ? 'Как запустить проект?' : 'How do I launch a project?'}</div>
    <div className="cap-reply">
      <span><Bot/></span>
      <div>
        <strong>{ru ? 'Начнём с трёх шагов' : 'Start with three steps'}</strong>
        <div className="cap-answer">{ru ? 'Опишите идею' : 'Outline your idea'}</div>
        <div className="cap-answer">{ru ? 'Соберите прототип' : 'Build a prototype'}</div>
        <div className="cap-answer">{ru ? 'Проверьте спрос' : 'Test demand'}</div>
      </div>
      <div className="cap-typing"><i/><i/><i/></div>
    </div>
  </Scene>;
}
