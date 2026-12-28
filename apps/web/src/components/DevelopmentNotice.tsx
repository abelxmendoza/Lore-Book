/**
 * First-open LoreBook window: a one-line alpha note plus the latest few
 * product updates. Reappears whenever a newer product update ships.
 */
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Sparkles, X } from 'lucide-react';

import { config } from '../config/env';
import { isDemoRuntimeActive } from '../lib/demoRuntime';
import { CONNECT_PATH } from '../lib/mcpConnect';
import {
  formatWhatsNewDate,
  hasSeenPreviousWhatsNew,
  isWhatsNewSuppressed,
  markWhatsNewSeen,
  unseenWhatsNew,
  WHATS_NEW,
  WHATS_NEW_SEEN_KEY,
} from '../data/whatsNew';
import { Button } from './ui/button';
import './DevelopmentNotice.css';

type NoticeState = {
  open: boolean;
  returning: boolean;
  unseenIds: Set<string>;
};

/**
 * Public pages a first-time visitor lands on. The welcome window must never
 * cover these: the landing design is the first impression, and release notes
 * mean nothing before someone has an account. The notice is not marked seen
 * here, so it still greets the visitor once they enter the app.
 */
export const NOTICE_FREE_PUBLIC_PATHS = new Set([
  '/',
  '/features',
  '/lore',
  '/about',
  '/investors',
  '/pricing',
  '/login',
  '/auth/callback',
  '/terms',
  '/privacy',
  '/privacy-policy',
]);

function readNoticeState(): NoticeState {
  if (!config.dev.showDevNotice || typeof localStorage === 'undefined') {
    return { open: false, returning: false, unseenIds: new Set() };
  }
  return {
    open: !isWhatsNewSuppressed(localStorage),
    returning: hasSeenPreviousWhatsNew(localStorage),
    unseenIds: new Set(unseenWhatsNew(localStorage.getItem(WHATS_NEW_SEEN_KEY)).map((entry) => entry.id)),
  };
}

export function DevelopmentNotice() {
  const { pathname } = useLocation();
  const [{ open, returning, unseenIds }, setState] = useState(readNoticeState);

  const handleDismiss = () => {
    markWhatsNewSeen(localStorage);
    setState((current) => ({ ...current, open: false }));
  };

  // Route gate, evaluated on every navigation: keep the window off public
  // landing pages, an AI's approval screen, and the public demo. Visitors
  // came to look around, not to read release notes. Because `open` is not
  // consumed here, entering the app still shows the welcome once.
  const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (
    !config.dev.showDevNotice ||
    !open ||
    NOTICE_FREE_PUBLIC_PATHS.has(normalizedPath) ||
    normalizedPath === CONNECT_PATH ||
    isDemoRuntimeActive()
  ) {
    return null;
  }

  const title = returning ? "What's new in LoreBook" : 'Welcome to LoreBook';
  const lede =
    'LoreBook is in early alpha. Things will change and sometimes break — tell us what you hit, good or bad, and it shapes what ships next.';

  return (
    <div
      className="whats-new-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dev-notice-title"
      aria-describedby="dev-notice-description"
    >
      <div className="whats-new-panel">
        <button
          type="button"
          className="whats-new-close"
          onClick={handleDismiss}
          aria-label="Dismiss development notice"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="whats-new-body">
          <div className="whats-new-kicker whats-new-kicker--alpha">
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            Alpha
          </div>

          <h2 id="dev-notice-title" className="whats-new-title">
            {title}
          </h2>
          <p id="dev-notice-description" className="whats-new-lede">
            {lede}
          </p>

          <p className="whats-new-section-label">
            {returning ? 'New since your last visit' : 'Latest updates'}
          </p>
          <ul className="whats-new-list">
            {WHATS_NEW.map((entry) => {
              const fresh = unseenIds.has(entry.id);
              return (
                <li
                  key={entry.id}
                  className={fresh ? 'whats-new-card whats-new-card--fresh' : 'whats-new-card'}
                >
                  <div className="whats-new-card-top">
                    <span className="whats-new-date">{formatWhatsNewDate(entry.date)}</span>
                    {fresh && returning ? <span className="whats-new-badge">NEW</span> : null}
                  </div>
                  <h3>{entry.title}</h3>
                  <p>{entry.summary}</p>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="whats-new-footer">
          <Button onClick={handleDismiss} aria-label="Got it, continue to app">
            Got it
          </Button>
        </div>
      </div>
    </div>
  );
}
