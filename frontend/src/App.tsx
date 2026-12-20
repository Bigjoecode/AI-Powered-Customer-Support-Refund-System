import { useEffect, useState } from 'react';
import { api, type AiMode } from './api';
import { CustomerView } from './CustomerView';
import { SupportView } from './SupportView';
import { Logo } from './ui';

const AI_LABEL: Record<AiMode, string> = { openai: 'AI: OpenAI', claude: 'AI: Claude', offline: 'AI: offline keyword mode' };

const currentView = () => (window.location.hash === '#/support' ? 'support' : 'customer');

export function App() {
  const [view, setView] = useState(currentView);
  const [aiMode, setAiMode] = useState<AiMode | null>(null);

  useEffect(() => {
    const update = () => setView(currentView());
    window.addEventListener('hashchange', update);
    api.health().then((h) => setAiMode(h.aiMode)).catch(() => {});
    return () => window.removeEventListener('hashchange', update);
  }, []);

  return (
    <>
      <header className="topbar">
        <a href="#/" className="home"><Logo /></a>
        <nav className="segmented" aria-label="Views">
          <a href="#/" aria-current={view === 'customer' ? 'page' : undefined}>Customer</a>
          <a href="#/support" aria-current={view === 'support' ? 'page' : undefined}>Support</a>
        </nav>
        {aiMode && (
          <span className={`ai-mode ${aiMode}`} title={aiMode === 'offline' ? 'Set OPENAI_API_KEY or ANTHROPIC_API_KEY to use an AI model' : undefined}>
            {AI_LABEL[aiMode]}
          </span>
        )}
      </header>
      <main>{view === 'customer' ? <CustomerView /> : <SupportView />}</main>
    </>
  );
}
