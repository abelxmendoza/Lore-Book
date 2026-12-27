/**
 * First-open LoreBook window: a one-line alpha note plus the latest few
 * product updates. Reappears whenever a newer product update ships.
 */
import { useState } from 'react';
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

function readNoticeState(): NoticeState {
  // Keep the update window from covering an AI's approval screen, and out of
  // the public demo: visitors came to look around, not to read release notes.
  const approving = typeof window !== 'undefined' && window.location.pathname === CONNECT_PATH;
  if (!config.dev.showDevNotice || approving || isDemoRuntimeActive() || typeof localStorage === 'undefined') {
    return { open: false, returning: false, unseenIds: new Set() };
  }
  return {
    open: !isWhatsNewSuppressed(localStorage),
    returning: hasSeenPreviousWhatsNew(localStorage),
    unseenIds: new Set(unseenWhatsNew(localStorage.getItem(WHATS_NEW_SEEN_KEY)).map((entry) => entry.id)),
  };
}

export function DevelopmentNotice() {
  const [{ open, returning, unseenIds }, setState] = useState(readNoticeState);

  const handleDismiss = () => {
    markWhatsNewSeen(localStorage);
    setState((current) => ({ ...current, open: false }));
  };

  if (!config.dev.showDevNotice || !open) return null;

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
