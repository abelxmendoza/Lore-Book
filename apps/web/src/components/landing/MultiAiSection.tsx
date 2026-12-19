// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Plug } from 'lucide-react';

import { saveAuthReturnPath } from '../../lib/authReturnPath';
import { useAuth } from '../../lib/supabase';
import { Button } from '../ui/button';

const AI_PARTNERS = [
  { name: 'Claude', maker: 'Anthropic', domain: 'claude.ai' },
  { name: 'ChatGPT', maker: 'OpenAI', domain: 'chatgpt.com' },
  { name: 'Muse', maker: 'Meta', domain: 'muse.ai' },
];

const STEPS = [
  { title: 'Copy one address', body: 'LoreBook gives you a single link to paste into your AI.' },
  { title: 'Approve it', body: 'Sign in and see exactly what that AI can read or write.' },
  { title: 'Keep talking', body: 'It knows your story, and new moments land in the same record.' },
];

const AiLogo = ({ name, domain }: { name: string; domain: string }) => {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="w-12 h-12 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
        <span className="text-lg font-bold text-white">{name.charAt(0)}</span>
      </div>
    );
  }

  return (
    <div className="w-12 h-12 rounded-xl bg-white flex items-center justify-center shrink-0 overflow-hidden">
      <img
        src={`https://www.google.com/s2/favicons?domain=${domain}&sz=128`}
        alt={`${name} logo`}
        width={32}
        height={32}
        loading="lazy"
        className="w-8 h-8 object-contain"
        onError={() => setFailed(true)}
      />
    </div>
  );
};

export const MultiAiSection = () => {
  const navigate = useNavigate();
  const { user } = useAuth();

  const connect = () => {
    if (user) {
      navigate('/account?tab=integrations');
      return;
    }
    saveAuthReturnPath('/account', '?tab=integrations');
    navigate('/login');
  };

  return (
    <section className="py-12 sm:py-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto">
        <div className="text-center mb-8 sm:mb-10">
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-bold text-white mb-3 sm:mb-4">
            Bring the AI <span className="text-primary">you already use</span>
          </h2>
          <p className="text-base sm:text-lg text-white/70 max-w-2xl mx-auto">
            Connect it to LoreBook once. It can search your whole life story by meaning before it
            answers — and, if you turn on auto-filing, add notable life events to your record as
            they come up, without asking each time. One record, every AI you use.
          </p>
        </div>

        <ul className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {AI_PARTNERS.map((ai) => (
            <li
              key={ai.name}
              className="flex flex-col sm:flex-row items-center gap-3 rounded-xl border border-white/10 bg-black/40 p-4 text-center sm:text-left"
            >
              <AiLogo name={ai.name} domain={ai.domain} />
              <div>
                <h3 className="font-semibold text-white leading-tight">{ai.name}</h3>
                <p className="text-xs text-white/50">{ai.maker}</p>
              </div>
            </li>
          ))}
          <li className="flex flex-col sm:flex-row items-center gap-3 rounded-xl border border-white/10 bg-black/40 p-4 text-center sm:text-left">
            <div className="w-12 h-12 rounded-xl bg-primary/15 flex items-center justify-center shrink-0">
              <Plug className="h-6 w-6 text-primary" aria-hidden="true" />
            </div>
            <div>
              <h3 className="font-semibold text-white leading-tight">Others</h3>
              <p className="text-xs text-white/50">Any AI that supports MCP</p>
            </div>
          </li>
        </ul>

        <ol className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-10">
          {STEPS.map((step, i) => (
            <li key={step.title}>
              <h3 className="text-white font-semibold mb-1">
                <span className="text-primary">{i + 1}.</span> {step.title}
              </h3>
              <p className="text-white/65 text-sm leading-relaxed">{step.body}</p>
            </li>
          ))}
        </ol>

        <div className="text-center mt-10">
          <Button type="button" size="lg" onClick={connect}>
            Connect your AI
            <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
          </Button>
          <p className="text-sm text-white/55 mt-3">You can disconnect any AI whenever you want.</p>
        </div>

        <p className="text-center text-[11px] text-white/40 max-w-2xl mx-auto mt-8">
          Logos belong to their owners. LoreBook is not affiliated with or endorsed by them.
        </p>
      </div>
    </section>
  );
};
