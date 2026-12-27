import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const demo = vi.hoisted(() => ({ current: false }));
vi.mock('../lib/demoRuntime', () => ({ isDemoRuntimeActive: () => demo.current }));
vi.mock('../lib/supabase', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../contexts/GuestContext', () => ({ useGuest: () => ({ isGuest: false }) }));
vi.mock('../hooks/useEntityCounts', () => ({ useEntityCounts: () => ({ characters: 7, family: 0 }) }));

import { getNavSection } from '../utils/navSections';
import type { SurfaceKey } from '../utils/routeMapping';
import { SectionTabs } from './SectionTabs';

const open = (path: string, surface: SurfaceKey) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <SectionTabs section={getNavSection(surface)!} surface={surface} />
    </MemoryRouter>,
  );

describe('SectionTabs', () => {
  afterEach(() => { demo.current = false; });

  it('links each page, marks the open one and shows counts above zero', () => {
    open('/family', 'family');
    expect(screen.getByRole('link', { name: 'Family' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Everyone 7' })).toHaveAttribute('href', '/characters');
  });

  it('shows every Review tab when signed in', () => {
    open('/review', 'review');
    expect(screen.getAllByRole('link')).toHaveLength(6);
  });

  it('keeps demo links in the demo and leaves out tabs without sample data', () => {
    demo.current = true;
    open('/demo/review', 'review');
    expect(screen.queryByRole('link', { name: 'Corrections' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Resolve' })).toHaveAttribute('href', '/demo/review/resolve');
  });

  it('still shows the open tab when it was reached by link', () => {
    demo.current = true;
    open('/demo/review/corrections', 'review');
    expect(screen.getByRole('link', { name: 'Corrections' })).toHaveAttribute('aria-current', 'page');
  });
});
