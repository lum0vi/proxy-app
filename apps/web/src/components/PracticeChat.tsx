import { ArrowLeft, GraduationCap, Paperclip, SquarePen } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { nextStep, practiceFamilies, practiceSelection, type Tour } from '../lib/dashboard-tour';
import { usePreferences } from '../lib/preferences';
import { ChatFamilyOptions, ChatKeyButton, ChatSendButton, ChatWelcome, families, ModelPicker } from './ChatControls';
import './practice-chat.css';

// Render the same controls without mounting the live workspace, accessing its
// storage or giving the practice form a way to send a request to a provider.
export default function PracticeChat({ tour }: { tour: Tour }) {
  const { t, locale } = usePreferences();
  const navigate = useNavigate();
  const ru = locale === 'ru';
  const { step } = tour;
  const connected = step !== 'chatKey';
  const composing = step === 'chatModel' || step === 'chatSend';
  const { family, models, model } = practiceSelection(tour);
  const Icon = families[family].icon;
  const newTitle = ru ? 'Новый диалог' : 'New conversation';
  const prompt = ru ? 'Как пополнить ключ без смены настроек?' : 'How do I top up without changing my setup?';

  function advance(choice: Pick<Tour, 'family' | 'model'> = {}) {
    const next = nextStep({ ...tour, ...choice });
    if (next) navigate(next.path, { replace: true, state: next.state });
  }

  return <main className="model-chat practice-chat">
    <header className="model-chat-header">
      <ArrowLeft size={20} aria-hidden="true"/>
      <h1>{t('modelChat')}</h1>
      <span className="practice-badge"><GraduationCap size={16}/>{ru ? 'Тренировка' : 'Practice'}</span>
      <div className="model-chat-header-actions">
        <ChatKeyButton connected={connected} onClick={() => { if (!connected) advance(); }}
          label={connected ? (ru ? 'Учебный ключ' : 'Practice key') : (ru ? 'Вставить ключ' : 'Paste key')}/>
      </div>
    </header>
    <div className="model-chat-layout" data-history-open="true">
      <aside className="model-chat-history" aria-hidden="true">
        <div className="model-chat-new"><SquarePen size={17}/>{newTitle}</div>
        <h2>{ru ? 'История диалогов' : 'Conversation history'}</h2>
      </aside>
      <div className="model-chat-pane" data-family={composing || step === 'done' ? family : undefined}>
        {step === 'chatFamily' ? <section className="model-chat-dialog practice-families" data-tour-target="chatFamily">
          <h2>{newTitle}</h2>
          <ChatFamilyOptions options={practiceFamilies.map(group => group.family)} choose={family => advance({ family })}/>
        </section> : step === 'done' ? <div data-tour-target="done" className="model-chat-messages practice-exchange">
          <article className="model-chat-message user">{prompt}</article>
          <article className="model-chat-message assistant">
            <div className="model-chat-message-meta"><Icon size={17}/>{ru ? 'Пример ответа' : 'Sample reply'} · {model}</div>
            {ru ? 'Откройте «Расход», выберите ключ и нажмите «Пополнить ключ». Настройки подключения сохранятся.'
              : 'Open Usage, select your key and click “Top up key”. Your connection settings stay the same.'}
          </article>
        </div> : <div className="model-chat-scroll">
          <ChatWelcome family={composing ? family : undefined} newTitle={newTitle}
            create={() => { if (step === 'chatNew') advance(); }}/>
        </div>}
        {composing && <div className="model-chat-composer-area">
          <form className="model-chat-composer" data-tour-target="chatSend" onSubmit={event => {
            event.preventDefault();
            if (step === 'chatSend') advance();
          }}>
            <textarea aria-label={ru ? 'Учебное сообщение' : 'Practice message'} value={prompt} rows={2} readOnly/>
            <div className="model-chat-composer-actions">
              <Paperclip className="practice-clip" size={19} aria-hidden="true"/>
              <ModelPicker label={ru ? 'Выберите модель' : 'Choose a model'} family={family}
                models={models.map(id => ({ id }))} value={step === 'chatSend' ? model : undefined}
                disabled={step !== 'chatModel'} select={model => advance({ model })}/>
              <ChatSendButton disabled={step !== 'chatSend'}/>
            </div>
          </form>
        </div>}
      </div>
    </div>
  </main>;
}
