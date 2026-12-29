import { describe, it, expect } from 'vitest';
import { classifyEntity } from './entityClassifier';

describe('classifyEntity — solo performer vs band', () => {
  it('classifies a solo public figure named with bare "performed" language as PERSON, not ORGANIZATION', () => {
    const c = classifyEntity('Kali Uchis', 'Kali Uchis performed last night and it was amazing');
    expect(c.type).toBe('PERSON');
  });

  it('classifies "opening for <Name>" and "set by <Name>" as PERSON when no group language is present', () => {
    expect(classifyEntity('Kali Uchis', 'we were opening for Kali Uchis at the venue').type).toBe('PERSON');
    expect(classifyEntity('Kali Uchis', 'the set by Kali Uchis was incredible').type).toBe('PERSON');
  });

  it('still classifies explicit band language as ORGANIZATION (unchanged)', () => {
    expect(classifyEntity('Ex Lover', 'Ex Lover the band sounded so good on the way here').type).toBe('ORGANIZATION');
    expect(
      classifyEntity('Prayers', 'Mr. Chino is a DJ for Prayers aka Cholo Goth').type,
    ).toBe('ORGANIZATION');
    expect(
      classifyEntity('Ex Lover', 'I saw Daisy at the Ex Lover and Voltra band shows with Mr. Chino').type,
    ).toBe('ORGANIZATION');
  });

  it('keeps a weak performer signal as ORGANIZATION when the context also carries group language', () => {
    const c = classifyEntity('Voltra', 'Voltra performed last night, they killed it as a band');
    expect(c.type).toBe('ORGANIZATION');
  });
});

describe('classifyEntity — employment organizations', () => {
  it('routes an interview target to organizations instead of people', () => {
    expect(classifyEntity('Rivian', 'I have a phone interview for Rivian tomorrow').type).toBe('ORGANIZATION');
  });
});

describe('classifyEntity — extraction guard (org typing + junk fragments)', () => {
  it('types an employer as ORGANIZATION, never PERSON, on company context', () => {
    for (const context of [
      'I started a new job at AnySignal in November',
      'I joined AnySignal in November',
      'My employer is AnySignal',
      'She suggested a studio near Torrance, close to AnySignal',
    ]) {
      expect(classifyEntity('AnySignal', context).type, context).not.toBe('PERSON');
    }
    expect(classifyEntity('AnySignal', 'I joined AnySignal in November').type).toBe('ORGANIZATION');
    expect(classifyEntity('Darkstar Robotics', 'building Darkstar Robotics').type).toBe('ORGANIZATION');
  });

  it('does not mistype a brand-like employer as a place on locative context', () => {
    expect(
      classifyEntity('AnySignal', 'a studio near Torrance, close to AnySignal').type,
    ).not.toBe('LOCATION');
  });

  it('keeps phrase fragments UNKNOWN so they reach the confirm queue, not people', () => {
    for (const name of ['Assembly Integration', 'Technician Ego', 'Longest Distance', 'Me']) {
      expect(classifyEntity(name, `${name} came up at work`).type, name).toBe('UNKNOWN');
    }
  });
});
