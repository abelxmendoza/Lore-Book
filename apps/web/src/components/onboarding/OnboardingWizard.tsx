import { ChevronRight, ChevronLeft, CheckCircle2, Sparkles, BookOpen, MessageSquare, Calendar, Search, Users, Zap, Loader2, Heart, FileArchive, BellRing, Copy, PlugZap, UploadCloud } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { updateChatGPTExportReminder } from '../../api/chatGPTExportReminder';
import { config } from '../../config/env';
import { useLoreKeeper } from '../../hooks/useLoreKeeper';
import { fetchJson } from '../../lib/api';
import { LINKEDIN_AGENT_PROMPT, LINKEDIN_EXPORT_URL, LINKEDIN_GOLDEN_PATH_STEPS } from '../../lib/linkedinGoldenPath';
import { Button } from '../ui/button';
import { Wisp, WispEmoji } from '../Wisp';
import { Textarea } from '../ui/textarea';
import { FirstMemoryStep } from './FirstMemoryStep';
import { MagicMinuteStep } from './MagicMinuteStep';
import './OnboardingWizard.css';

type Step = {
  id: string;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  content: React.ReactNode;
};

interface OnboardingWizardProps {
  onComplete?: () => void;
}

type PersonaType = 'journaler' | 'developer' | 'writer' | 'explorer';

export const OnboardingWizard = ({ onComplete }: OnboardingWizardProps) => {
  const [currentStep, setCurrentStep] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(new Set());
  const [userDescription, setUserDescription] = useState('');
  const [personalizedResponse, setPersonalizedResponse] = useState<string | null>(null);
  const [detectedPersonas, setDetectedPersonas] = useState<PersonaType[]>([]);
  const [detectingPersonas, setDetectingPersonas] = useState(false);
  const [firstMemory, setFirstMemory] = useState('');
  const [magicText, setMagicText] = useState('');
  const savedMagicRef = useRef<string | null>(null);
  const [firstMemoryTags, setFirstMemoryTags] = useState<string[]>([]);
  const [firstMemoryLocation, setFirstMemoryLocation] = useState<string>('');
  const [firstMemoryPeople, setFirstMemoryPeople] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [exportSaving, setExportSaving] = useState(false);
  const [chatGPTExportChoice, setChatGPTExportChoice] = useState<'requested' | 'later' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testPromptCopied, setTestPromptCopied] = useState(false);
  const [linkedinPromptCopied, setLinkedinPromptCopied] = useState(false);
  const savedFirstMemoryRef = useRef<string | null>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  // Pointer-driven 3D tilt (CSS variables only; disabled for reduced motion
  // and touch pointers so it never fights scrolling).
  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    const y = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    sceneRef.current?.style.setProperty('--tilt-x', x.toFixed(3));
    sceneRef.current?.style.setProperty('--tilt-y', y.toFixed(3));
    sceneRef.current?.querySelector('.onboarding-card')?.setAttribute('data-tilting', 'true');
  };
  const resetTilt = () => {
    sceneRef.current?.style.setProperty('--tilt-x', '0');
    sceneRef.current?.style.setProperty('--tilt-y', '0');
    sceneRef.current?.querySelector('.onboarding-card')?.removeAttribute('data-tilting');
  };
  const { createEntry } = useLoreKeeper();

  const chooseChatGPTExport = async (choice: 'requested' | 'later') => {
    setError(null);
    setChatGPTExportChoice(choice);
    if (choice !== 'requested') return;
    try {
      setExportSaving(true);
      await updateChatGPTExportReminder('requested', 3);
    } catch (cause) {
      console.warn('Failed to schedule ChatGPT export reminder:', cause);
      setError('We could not save the reminder yet. You can still finish onboarding and import later from Account.');
    } finally {
      setExportSaving(false);
    }
  };

  const copyLinkedinPrompt = async () => {
    try {
      await navigator.clipboard.writeText(LINKEDIN_AGENT_PROMPT);
      setLinkedinPromptCopied(true);
    } catch {
      setError('Copy did not work here — open Import Lore and copy the LinkedIn agent prompt there.');
    }
  };

  const baseSteps: Step[] = [
    {
      id: 'welcome',
      title: 'Welcome to LoreBook',
      description: 'Meet Wisp, your lorekeeper — your soul in the machine',
      icon: Sparkles,
      content: (
        <div className="space-y-6">
          <div className="text-center space-y-4">
            <div className="onboarding-float mx-auto w-28 h-28 rounded-full border border-amber-300/25 bg-amber-400/10 flex items-center justify-center shadow-[0_18px_50px_rgba(245,197,66,0.25)]">
              <Wisp className="h-20 w-20" />
            </div>
            <h2 className="text-3xl font-bold bg-gradient-to-r from-purple-400 to-pink-400 bg-clip-text text-transparent">
              Your story, kept by Wisp <WispEmoji />
            </h2>
            <p className="text-lg text-white/70 max-w-2xl mx-auto">
              LoreBook collects the life you have already lived — chats, email,
              playlists, places, socials — and weaves it into one story every
              AI you connect can actually know.
            </p>
            <p className="text-sm text-primary/80 max-w-xl mx-auto mt-2">
              60 seconds to magic first: paste anything or write your first
              journal entry and see your eras, chapters, and biography. Then
              start your export, connect an AI while it brews, and drop the file in. Every step is skippable, and
              nothing is imported without your preview and approval.
            </p>
          </div>
          <div className="grid md:grid-cols-3 gap-4 mt-8">
            {[
              { icon: FileArchive, title: 'Collect your lore', desc: 'Drop in ChatGPT, Gmail, Spotify, Maps — even multi-GB files, handled locally' },
              { icon: MessageSquare, title: 'Connect your AIs', desc: 'Muse, ChatGPT, Gemini and more read the same lore, with an audit log' },
              { icon: Calendar, title: 'Eras & timeline', desc: 'Your playlists and places become chapters of your life story' },
            ].map((feature, idx) => (
              <div key={idx} className="onboarding-lift rounded-xl border border-border/60 bg-white/5 p-6 text-center">
                <feature.icon className="h-8 w-8 text-primary mx-auto mb-3" />
                <h3 className="font-semibold text-white mb-2">{feature.title}</h3>
                <p className="text-sm text-white/60">{feature.desc}</p>
              </div>
            ))}
          </div>
        </div>
      ),
    },
    {
      id: 'why-here',
      title: 'Why Lore Book?',
      description: 'Tell us what brings you here',
      icon: Heart,
      content: (
        <div className="space-y-6">
          <div className="text-center space-y-4">
            <p className="text-white/70 text-lg">
              What brings you to Lore Book? What are you hoping to capture, discover, or create?
            </p>
            <p className="text-white/50 text-sm">
              Optional — share as much or as little as you like. You can skip and add this later.
            </p>
          </div>
          <Textarea
            value={userDescription}
            onChange={(e) => setUserDescription(e.target.value)}
            placeholder="I'm here because... I want to track my journey as a developer, capture memories with my family, explore patterns in my life, write my story..."
            className="min-h-[160px] bg-black/40 border-border/60 text-white placeholder:text-white/40 resize-none"
            disabled={detectingPersonas}
          />
          {detectingPersonas && (
            <div className="flex items-center justify-center gap-2 text-primary/70">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span className="text-sm">Creating your personalized experience...</span>
            </div>
          )}
        </div>
      ),
    },
    {
      id: 'chatgpt-export',
      title: '1. Start your export first',
      description: 'Exports can take hours or days — start the clock now',
      icon: FileArchive,
      content: (
        <div className="space-y-6">
          <div className="text-center">
            <p className="text-lg text-white/75">
              Start this first. ChatGPT and Gmail exports are the slowest part, so get them brewing now and connect your AI while you wait.
            </p>
            <p className="mx-auto mt-2 max-w-2xl text-sm text-white/45">
              Pick one to start: ChatGPT if you live there, Gmail if your inbox is your history, or LinkedIn for a fast career-history lane. When the ZIP arrives, drop it on Import Lore — even the whole multi-GB file. It is read locally in your browser, you preview what it found, and nothing is added without your approval.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-3 text-sm">
            <a className="rounded-full border border-primary/50 px-4 py-2 text-primary hover:bg-primary/10" href="https://chatgpt.com/#settings/DataControls" target="_blank" rel="noreferrer">Request ChatGPT export</a>
            <a className="rounded-full border border-white/20 px-4 py-2 text-white/80 hover:bg-white/10" href="https://takeout.google.com/" target="_blank" rel="noreferrer">Start Gmail Takeout</a>
            <a className="rounded-full border border-blue-400/50 px-4 py-2 text-blue-300 hover:bg-blue-400/10" href={LINKEDIN_EXPORT_URL} target="_blank" rel="noreferrer">Request LinkedIn export</a>
          </div>
          <div className="rounded-xl border border-blue-400/25 bg-blue-400/[0.05] p-5 text-left">
            <p className="font-medium text-white">LinkedIn golden path — your career history, automated around the export</p>
            <p className="mt-1 text-sm text-white/50">LinkedIn has no consumer API for this, so you request the export yourself (no password ever typed into LoreBook, no scraping). Everything after is guided: drop the .zip as-is, preview dated career stories, approve what becomes lore.</p>
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-white/70">
              {LINKEDIN_GOLDEN_PATH_STEPS.map((step) => (
                <li key={step.id}><span className="text-white/90">{step.title}.</span> {step.detail}</li>
              ))}
            </ol>
            <button type="button" onClick={() => void copyLinkedinPrompt()} className="mt-3 inline-flex items-center gap-2 rounded-full border border-blue-400/40 px-4 py-2 text-sm text-blue-200 hover:bg-blue-400/10">
              <Copy className="h-4 w-4" /> {linkedinPromptCopied ? 'Copied — paste it to your AI' : 'Copy LinkedIn agent prompt'}
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={exportSaving}
              onClick={() => void chooseChatGPTExport('requested')}
              className={`rounded-xl border p-5 text-left transition-colors ${
                chatGPTExportChoice === 'requested'
                  ? 'border-primary bg-primary/15'
                  : 'border-white/12 bg-white/[0.03] hover:border-primary/50'
              }`}
            >
              <BellRing className="mb-3 h-6 w-6 text-primary" />
              <span className="block font-medium text-white">I requested my export</span>
              <span className="mt-1 block text-sm text-white/45">
                Remind me in three days, then let me snooze it again if needed.
              </span>
            </button>
            <button
              type="button"
              onClick={() => void chooseChatGPTExport('later')}
              className={`rounded-xl border p-5 text-left transition-colors ${
                chatGPTExportChoice === 'later'
                  ? 'border-primary bg-primary/15'
                  : 'border-white/12 bg-white/[0.03] hover:border-primary/50'
              }`}
            >
              <FileArchive className="mb-3 h-6 w-6 text-white/60" />
              <span className="block font-medium text-white">I’ll do this later</span>
              <span className="mt-1 block text-sm text-white/45">
                No reminder. Import Lore is always one click away when you are ready.
              </span>
            </button>
          </div>
          {chatGPTExportChoice === 'requested' && !exportSaving && (
            <p className="text-center text-sm text-emerald-300">
              Reminder saved. Next: connect your AI while it brews.
            </p>
          )}
        </div>
      ),
    },
    {
      id: 'features',
      title: 'Key Features Tour',
      description: 'Discover what makes Lore Book special',
      icon: Zap,
      content: (
        <div className="space-y-6">
          <p className="text-sm text-primary/80 text-center max-w-xl mx-auto">
            A quick look at where things live. You will land in Chat when
            setup is done — nothing here takes you away from onboarding.
          </p>
          <div className="grid gap-4">
            {[
              {
                icon: MessageSquare,
                title: 'Chat with Your Memories',
                desc: 'Ask questions about your past and get AI-powered insights',
              },
              {
                icon: Calendar,
                title: 'Omni Timeline',
                desc: 'See your entire life story in chronological order',
              },
              {
                icon: Search,
                title: 'Memory Explorer',
                desc: 'Search and discover connections across your memories',
              },
              {
                icon: Users,
                title: 'Character Tracking',
                desc: 'Keep track of people and relationships in your story',
              },
            ].map((feature, idx) => (
              <div
                key={idx}
                className="onboarding-lift rounded-xl border border-border/60 bg-white/5 p-6 hover:bg-primary/10 hover:border-primary/50"
              >
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 rounded-lg bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center flex-shrink-0">
                    <feature.icon className="h-6 w-6 text-white" />
                  </div>
                  <div className="flex-1">
                    <h3 className="font-semibold text-white mb-2">{feature.title}</h3>
                    <p className="text-sm text-white/60">{feature.desc}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ),
    },
    {
      id: 'first-memory',
      title: 'Create Your First Memory',
      description: 'Let\'s start building your memory graph',
      icon: BookOpen,
      content: (
        <FirstMemoryStep
          memory={firstMemory}
          setMemory={setFirstMemory}
          tags={firstMemoryTags}
          setTags={setFirstMemoryTags}
          location={firstMemoryLocation}
          setLocation={setFirstMemoryLocation}
          people={firstMemoryPeople}
          setPeople={setFirstMemoryPeople}
        />
      ),
    },
    {
      id: 'personas-detected',
      title: 'Your Journey Awaits',
      description: 'We\'ve personalized your Lore Book experience',
      icon: Sparkles,
      content: (
        <div className="space-y-6">
          {personalizedResponse && (
            <div className="rounded-xl border border-primary/40 bg-gradient-to-br from-primary/20 to-purple-900/20 p-6 space-y-3 mb-6">
              <div className="flex items-center gap-2 text-primary mb-2">
                <Sparkles className="h-5 w-5" />
                <h3 className="font-semibold text-white">Your Lore Book Journey</h3>
              </div>
              <p className="text-white/90 leading-relaxed whitespace-pre-wrap text-lg">{personalizedResponse}</p>
            </div>
          )}
          <div className="text-center space-y-2 mb-6">
            <p className="text-white/70">
              Based on what you shared, we've identified these journey types that match your style:
            </p>
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            {[
              {
                id: 'journaler' as PersonaType,
                title: 'The Journaler',
                desc: 'Capture daily thoughts and memories',
                icon: BookOpen,
                color: 'from-blue-500 to-cyan-500',
              },
              {
                id: 'developer' as PersonaType,
                title: 'The Developer',
                desc: 'Build things and track projects',
                icon: Zap,
                color: 'from-purple-500 to-pink-500',
              },
              {
                id: 'writer' as PersonaType,
                title: 'The Writer',
                desc: 'Create stories and find inspiration',
                icon: MessageSquare,
                color: 'from-orange-500 to-red-500',
              },
              {
                id: 'explorer' as PersonaType,
                title: 'The Explorer',
                desc: 'Discover patterns in your life',
                icon: Search,
                color: 'from-green-500 to-emerald-500',
              },
            ].map((persona) => {
              const isDetected = detectedPersonas.includes(persona.id);
              
              return (
                <div
                  key={persona.id}
                  className={`onboarding-lift rounded-xl border-2 p-6 ${
                    isDetected
                      ? 'border-primary bg-primary/20 shadow-lg shadow-primary/20'
                      : 'border-border/30 bg-white/5 opacity-40'
                  }`}
                >
                  <div className={`w-12 h-12 rounded-lg bg-gradient-to-br ${persona.color} flex items-center justify-center mb-4`}>
                    <persona.icon className="h-6 w-6 text-white" />
                  </div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="font-semibold text-white">{persona.title}</h3>
                    {isDetected && (
                      <CheckCircle2 className="h-5 w-5 text-primary" />
                    )}
                  </div>
                  <p className="text-sm text-white/60">{persona.desc}</p>
                </div>
              );
            })}
          </div>
          {detectedPersonas.length > 0 && (
            <p className="text-center text-sm text-white/50 mt-4">
              All detected personas will be active in your Lore Book experience
            </p>
          )}
        </div>
      ),
    },
    {
      id: 'complete',
      title: 'You\'re All Set!',
      description: 'Welcome to your Lore Book',
      icon: CheckCircle2,
      content: (
        <div className="space-y-6 text-center">
          <div className="onboarding-float mx-auto w-32 h-32 rounded-full bg-gradient-to-br from-green-500 to-emerald-500 flex items-center justify-center shadow-[0_18px_50px_rgba(16,185,129,0.4)]">
            <CheckCircle2 className="h-16 w-16 text-white" />
          </div>
          <div>
            <h2 className="text-3xl font-bold text-white mb-4">Ready to Begin Your Journey</h2>
            <p className="text-lg text-white/70 max-w-2xl mx-auto">
              Your Lore Book is set up and ready. Start capturing memories, explore your timeline, or chat with your AI companion.
            </p>
          </div>
          <div className="grid md:grid-cols-3 gap-4 mt-8">
            <Button
              variant="outline"
              className="h-auto py-6 flex flex-col items-center gap-2"
              onClick={() => void handleComplete('/chat')}
            >
              <MessageSquare className="h-6 w-6" />
              <span>Start Chatting</span>
            </Button>
            <Button
              variant="outline"
              className="h-auto py-6 flex flex-col items-center gap-2"
              onClick={() => void handleComplete('/timeline')}
            >
              <Calendar className="h-6 w-6" />
              <span>View Timeline</span>
            </Button>
            <Button
              variant="outline"
              className="h-auto py-6 flex flex-col items-center gap-2"
              onClick={() => void handleComplete('/timeline?view=search')}
            >
              <Search className="h-6 w-6" />
              <span>Explore Memories</span>
            </Button>
          </div>
        </div>
      ),
    },
  ];

  const readyTestPrompt = 'What chapters of my life do you know? Use my LoreBook lore, name the eras you can see, and tell me one thing you learned about me.';
  const copyReadyTestPrompt = async () => {
    try {
      await navigator.clipboard.writeText(readyTestPrompt);
      setTestPromptCopied(true);
    } catch {
      setTestPromptCopied(false);
      setError('Copy did not work here — select the prompt text and copy it manually.');
    }
  };

  const magicStep: Step = {
      id: 'magic-minute',
      title: '60 seconds to magic',
      description: 'First journal entry / story → instant eras, chapters, biography',
      icon: Sparkles,
      content: <MagicMinuteStep value={magicText} setValue={setMagicText} />,
  };

  const goldenSteps: Step[] = [
    {
      id: 'connect-while-waiting',
      title: '2. Connect an AI while you wait',
      description: 'Do not stare at an export progress bar',
      icon: PlugZap,
      content: (
        <div className="space-y-6">
          <p className="text-center text-lg text-white/75">
            While your export brews, connect the AI you actually use. Claude is usually the fastest first connection; ChatGPT, Gemini, and other MCP-capable AIs work too.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              ['Claude', 'Recommended first — connector flow, then approve LoreBook.'],
              ['ChatGPT', 'Use the connector / developer-mode path your plan allows.'],
              ['Gemini & agents', 'CLI or agent prompt — copy, paste, approve, verify.'],
            ].map(([name, desc]) => (
              <div key={name} className="onboarding-lift rounded-xl border border-border/60 bg-white/5 p-5">
                <h3 className="font-semibold text-white">{name}</h3>
                <p className="mt-1 text-sm text-white/55">{desc}</p>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap justify-center gap-3">
            <Button onClick={() => void handleComplete('/account?tab=connected')}>Connect an AI now</Button>
            <p className="w-full text-center text-sm text-white/45">That finishes setup and opens Connected AIs. Or press Next and connect later — your export reminder still stands.</p>
          </div>
        </div>
      ),
    },
    {
      id: 'import-when-ready',
      title: '3. Drop the file when it lands',
      description: 'Scanning → preview → importing → weaving → ready',
      icon: UploadCloud,
      content: (
        <div className="space-y-6">
          <div className="flex justify-center"><Wisp mood="weaving" className="h-20 w-20" /></div>
          <p className="text-center text-lg text-white/75">
            Already have the ZIP? Drop the whole thing on Import Lore — do not unzip, split, or shrink it. Big is normal.
          </p>
          <ol className="mx-auto grid max-w-3xl gap-2 text-sm text-white/65 sm:grid-cols-5">
            {['Scanning locally', 'Preview', 'Importing', 'Wisp weaving', 'Ready for AI'].map((label, i) => (
              <li key={label} className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-center"><span className="text-primary">{i + 1}.</span> {label}</li>
            ))}
          </ol>
          <p className="mx-auto max-w-2xl text-center text-sm text-white/45">
            Imported is not the same as ready: give Wisp a few minutes to weave, then run the test prompt on the next step. Review is optional and batched — high-confidence lore flows in, contradictions wait for your call.
          </p>
          <div className="flex justify-center">
            <Button onClick={() => void handleComplete('/discovery/import-lore')}>Open Import Lore</Button>
          </div>
        </div>
      ),
    },
    {
      id: 'ready-test',
      title: 'Ready? Prove it',
      description: 'One question that shows the magic — or shows what is missing',
      icon: CheckCircle2,
      content: (
        <div className="space-y-6 text-center">
          <div className="flex justify-center"><Wisp mood="ready" className="h-20 w-20" /></div>
          <p className="text-lg text-white/75">Ask your connected AI this exact question:</p>
          <blockquote className="mx-auto max-w-2xl rounded-xl border border-primary/40 bg-primary/10 p-5 text-left text-white/90">{readyTestPrompt}</blockquote>
          <div className="flex flex-wrap justify-center gap-3">
            <Button onClick={() => void copyReadyTestPrompt()} className="flex items-center gap-2">
              <Copy className="h-4 w-4" /> {testPromptCopied ? 'Copied — paste it to your AI' : 'Copy test prompt'}
            </Button>
            <Button variant="outline" onClick={() => void handleComplete('/account?tab=connected')}>Check connected AIs & audit log</Button>
          </div>
          <p className="mx-auto max-w-2xl text-sm text-white/45">
            If it names your chapters, you are done. If it cannot see lore yet, check the audit log in Connected AIs: no read means the connection or weaving is not finished — not that your story is gone.
          </p>
        </div>
      ),
    },
  ];

  // Golden path first (export -> connect while waiting -> import -> ready
  // test), then the optional personalization steps. baseSteps order:
  // welcome, why-here, chatgpt-export, features, first-memory, personas, complete.
  const steps: Step[] = [
    baseSteps[0],
    magicStep,
    baseSteps[2],
    ...goldenSteps,
    baseSteps[1],
    baseSteps[3],
    baseSteps[4],
    baseSteps[5],
    baseSteps[6],
  ];


  const handleNext = async () => {
    const activeStepId = steps[currentStep]?.id;
    // Handle user description step - generate personalized response and detect personas
    if (activeStepId === 'why-here' && userDescription.trim()) {
      try {
        setSaving(true);
        setDetectingPersonas(true);
        setError(null);
        
        // Generate personalized response and detect personas
        try {
          const result = await fetchJson<{
            personalizedResponse: string;
            personas: PersonaType[];
            confidence: Record<string, number>;
            reasoning: string;
          }>('/api/onboarding/analyze-user', {
            method: 'POST',
            body: JSON.stringify({ description: userDescription.trim() }),
          });
          
          setPersonalizedResponse(result.personalizedResponse || '');
          setDetectedPersonas(result.personas || ['journaler']);
          
          if (config.env.isDevelopment) {
            console.log('User analyzed:', result);
          }
        } catch (err: any) {
          console.warn('Failed to analyze user, using defaults:', err);
          setPersonalizedResponse('Welcome to Lore Book! We\'re excited to help you on your journey.');
          setDetectedPersonas(['journaler']); // Default fallback
        } finally {
          setDetectingPersonas(false);
        }
      } catch (err: any) {
        console.error('Failed to analyze user:', err);
        setError('Failed to generate personalized response. You can continue anyway.');
      } finally {
        setSaving(false);
      }
    }

    if (activeStepId === 'magic-minute' && magicText.trim() && savedMagicRef.current !== magicText.trim()) {
      try { setSaving(true); setError(null);
        await createEntry(magicText.trim(), { tags: ['magic-minute', 'first-journal'] });
        savedMagicRef.current = magicText.trim();
      } catch { setError('Failed to save your first journal entry. You can continue anyway.'); }
      finally { setSaving(false); }
    }

    // Handle first memory step - create entry
    if (activeStepId === 'first-memory' && firstMemory.trim() && savedFirstMemoryRef.current !== firstMemory.trim()) {
      try {
        setSaving(true);
        setDetectingPersonas(true);
        setError(null);
        
        // First, detect personas from the memory content
        try {
          const detectionResult = await fetchJson<{
            personas: PersonaType[];
            confidence: Record<string, number>;
            reasoning: string;
          }>('/api/onboarding/detect-personas', {
            method: 'POST',
            body: JSON.stringify({ content: firstMemory.trim() }),
          });
          
          setDetectedPersonas(detectionResult.personas || ['journaler']);
          
          if (config.env.isDevelopment) {
            console.log('Detected personas:', detectionResult);
          }
        } catch (err: any) {
          console.warn('Failed to detect personas, using default:', err);
          setDetectedPersonas(['journaler']); // Default fallback
        } finally {
          setDetectingPersonas(false);
        }
        
        // Create the first memory entry
        await createEntry(firstMemory.trim(), {
          tags: firstMemoryTags,
          // Note: location and people would need to be handled via the entry creation API
        });
        
        savedFirstMemoryRef.current = firstMemory.trim();
        if (config.env.isDevelopment) {
          console.log('First memory created');
        }
      } catch (err: any) {
        console.error('Failed to create first memory:', err);
        setError('Failed to save your first memory. You can continue anyway.');
      } finally {
        setSaving(false);
      }
    }

    // Move to next step (personas will be shown on step 3 if detected)
    if (currentStep < steps.length - 1) {
      setCompletedSteps(new Set([...completedSteps, currentStep]));
      setCurrentStep(currentStep + 1);
    } else {
      await handleComplete();
    }
  };

  const handleBack = () => {
    if (currentStep > 0) {
      setCurrentStep(currentStep - 1);
    }
  };

  const handleComplete = async (destination = '/chat') => {
    try {
      setSaving(true);
      setError(null);
      
      // Mark onboarding as complete in backend with all detected personas
      try {
        await fetchJson('/api/onboarding/complete', {
          method: 'POST',
          body: JSON.stringify({
            personas: detectedPersonas.length > 0 ? detectedPersonas : ['journaler'],
            completedAt: new Date().toISOString(),
          }),
        });
      } catch (err) {
        // If backend fails, still mark in localStorage
        console.warn('Failed to mark onboarding complete in backend:', err);
      }
      
      // Mark onboarding as complete in localStorage
      localStorage.setItem('onboarding_completed', 'true');
      localStorage.setItem('onboardingComplete', 'true');
      
      setCompletedSteps(new Set([...Array(steps.length).keys()]));
      onComplete?.();
      
      navigate(destination);
    } catch (err: any) {
      console.error('Failed to complete onboarding:', err);
      setError('Failed to complete onboarding. Redirecting anyway...');
      // Still navigate even if there's an error
      setTimeout(() => {
        localStorage.setItem('onboarding_completed', 'true');
        navigate(destination);
      }, 2000);
    } finally {
      setSaving(false);
    }
  };

  const progress = ((currentStep + 1) / steps.length) * 100;
  const StepIcon = steps[currentStep].icon;

  return (
    <div
      ref={sceneRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={resetTilt}
      className="onboarding-scene relative min-h-screen overflow-hidden bg-gradient-to-br from-black via-purple-950 to-black flex items-center justify-center p-4"
    >
      <div aria-hidden="true" className="onboarding-orb left-[8%] top-[12%] h-64 w-64 bg-purple-600/30" style={{ '--orb-depth': '18px' } as React.CSSProperties} />
      <div aria-hidden="true" className="onboarding-orb bottom-[10%] right-[6%] h-72 w-72 bg-pink-600/20" style={{ '--orb-depth': '-14px' } as React.CSSProperties} />
      <div aria-hidden="true" className="onboarding-orb left-[45%] top-[65%] h-40 w-40 bg-indigo-500/20" style={{ '--orb-depth': '26px' } as React.CSSProperties} />
      <div className="relative w-full max-w-4xl">
        {/* Progress Bar */}
        <div className="mb-8">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm text-white/60">
              Step {currentStep + 1} of {steps.length}
            </span>
            <span className="text-sm text-white/60">{Math.round(progress)}%</span>
          </div>
          <div
            className="h-2 bg-white/10 rounded-full overflow-hidden"
            role="progressbar"
            aria-valuemin={1}
            aria-valuemax={steps.length}
            aria-valuenow={currentStep + 1}
            aria-label={`Onboarding step ${currentStep + 1} of ${steps.length}: ${steps[currentStep].title}`}
          >
            <div
              className="onboarding-progress-fill h-full bg-gradient-to-r from-purple-500 to-pink-500 transition-all duration-500 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        {/* Step Card */}
        <div className="onboarding-card rounded-2xl border border-border/60 bg-black/40 backdrop-blur-sm overflow-hidden">
          {/* Header */}
          <div className="bg-gradient-to-r from-purple-900/40 to-pink-900/40 p-4 sm:p-6 border-b border-border/60">
            <div className="flex items-center gap-3 sm:gap-4">
              <div className="w-12 h-12 sm:w-16 sm:h-16 shrink-0 rounded-xl bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center">
                <StepIcon className="h-6 w-6 sm:h-8 sm:w-8 text-white" />
              </div>
              <div className="flex-1 min-w-0">
                <h1 className="text-xl sm:text-2xl font-bold text-white mb-1">{steps[currentStep].title}</h1>
                <p className="text-sm sm:text-base text-white/70">{steps[currentStep].description}</p>
              </div>
            </div>
          </div>

          {/* Content */}
          <div className="p-4 sm:p-8 sm:min-h-[400px] flex items-center">
            <div key={steps[currentStep].id} className="onboarding-step-enter w-full">
              {error && (
                <div role="alert" className="mb-4 rounded-lg bg-red-500/20 border border-red-500/50 p-4 text-red-200 text-sm">
                  {error}
                </div>
              )}
              {steps[currentStep].content}
            </div>
          </div>

          {/* Footer */}
          <div className="bg-black/20 p-4 sm:p-6 border-t border-border/60 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                onClick={handleBack}
                disabled={currentStep === 0}
                className="flex items-center gap-2"
              >
                <ChevronLeft className="h-4 w-4" />
                Back
              </Button>
              {currentStep < steps.length - 1 && (
                <Button
                  variant="ghost"
                  onClick={() => void handleComplete('/chat')}
                  disabled={saving}
                  className="text-white/50 hover:text-white"
                >
                  Skip setup
                </Button>
              )}
            </div>

            <div className="hidden sm:flex gap-2">
              {steps.map((_, idx) => (
                <div
                  key={idx}
                  className={`w-2 h-2 rounded-full transition-all ${
                    idx === currentStep
                      ? 'bg-primary w-8'
                      : completedSteps.has(idx)
                      ? 'bg-primary/50'
                      : 'bg-white/20'
                  }`}
                />
              ))}
            </div>

            <Button
              onClick={handleNext}
              disabled={saving || detectingPersonas || exportSaving}
              className="flex items-center gap-2 bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving || detectingPersonas ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {detectingPersonas ? (
                    <>
                      <span className="hidden sm:inline">Creating your personalized experience...</span>
                      <span className="sm:hidden">Personalizing...</span>
                    </>
                  ) : (
                    'Saving...'
                  )}
                </>
              ) : (
                <>
                  {currentStep === steps.length - 1
                    ? 'Get Started'
                    : (steps[currentStep]?.id === 'why-here' && !userDescription.trim()) ||
                        (steps[currentStep]?.id === 'chatgpt-export' && !chatGPTExportChoice) ||
                        (steps[currentStep]?.id === 'first-memory' && !firstMemory.trim()) ||
                        (steps[currentStep]?.id === 'magic-minute' && !magicText.trim())
                      ? 'Skip this step'
                      : 'Next'}
                  <ChevronRight className="h-4 w-4" />
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
