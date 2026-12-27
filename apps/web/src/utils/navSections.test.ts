import { describe, expect, it } from 'vitest';

import { MOVED_DISCOVERY_PANELS, NAV_SECTIONS, getActiveNavTab, getNavSection } from './navSections';
import { getSurfaceFromRoute, surfaceToRoute, type SurfaceKey } from './routeMapping';

/** Pages that open by link but are not in the menu. Adding one here is a product decision. */
const NOT_IN_MENU: SurfaceKey[] = ['quests', 'discovery', 'entities', 'intelligence'];

describe('navSections', () => {
  it('gives every page exactly one menu entry, or none on purpose', () => {
    for (const surface of Object.keys(surfaceToRoute) as SurfaceKey[]) {
      const owners = NAV_SECTIONS.filter((section) => section.surfaces.includes(surface));
      expect(owners.length, surface).toBe(NOT_IN_MENU.includes(surface) ? 0 : 1);
    }
  });

  it('points every tab at a route that opens the surface it names', () => {
    for (const section of NAV_SECTIONS) {
      for (const tab of section.tabs ?? []) {
        expect(getSurfaceFromRoute(tab.route), tab.route).toBe(tab.surface);
        expect(getNavSection(tab.surface)).toBe(section);
      }
    }
  });

  it('finds the open tab in the app and in the demo', () => {
    const review = getNavSection('review')!;
    expect(getActiveNavTab(review, '/review/corrections', 'review')?.label).toBe('Corrections');
    expect(getActiveNavTab(review, '/demo/review/corrections', 'review')?.label).toBe('Corrections');
    expect(getActiveNavTab(review, '/review/unknown', 'review')?.label).toBe('To confirm');
  });

  it('sends moved Discovery panels to pages in the menu', () => {
    for (const route of Object.values(MOVED_DISCOVERY_PANELS)) {
      expect(getNavSection(getSurfaceFromRoute(route)), route).toBeDefined();
    }
  });
});
