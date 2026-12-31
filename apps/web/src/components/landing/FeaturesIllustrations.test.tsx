import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { FeatureScene, type FeatureSceneKind } from './FeaturesIllustrations';

const KINDS: FeatureSceneKind[] = [
  'hero', 'talk', 'extract', 'carry', 'history', 'romance', 'timeline',
  'knowledge', 'dating', 'eras', 'importers', 'biography', 'twin',
  'companions', 'characterWeb', 'integrations', 'events', 'privacy',
  'confirm', 'cta',
];

describe('FeatureScene', () => {
  it('renders every scene as a labelled illustration, marked synthetic', () => {
    for (const kind of KINDS) {
      const { unmount } = render(<FeatureScene kind={kind} />);
      const scene = document.querySelector(`[data-feature-scene="${kind}"]`);
      expect(scene).not.toBeNull();
      expect(scene).toHaveAttribute('role', 'img');
      expect(scene?.getAttribute('aria-label')).toMatch(/^Illustration:/);
      expect(screen.getByText(/Illustrative scene · synthetic/i)).toBeInTheDocument();
      unmount();
    }
  });

  it('hero scene carries the trailer artwork and the keep-backups honesty chip', () => {
    render(<FeatureScene kind="hero" tall />);
    const poster = document.querySelector('img[src="/trailer/lorebook-trailer-v6-poster.jpg"]');
    expect(poster).not.toBeNull();
    expect(screen.getByText(/You approve what files/i)).toBeInTheDocument();
  });

  it('twin scene stays future-tense', () => {
    render(<FeatureScene kind="twin" />);
    expect(screen.getByText(/Future roadmap — not today/i)).toBeInTheDocument();
  });
});
