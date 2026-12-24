import { describe, expect, it } from 'vitest';
import {
  dedupeRoleLabel,
  formatFamilyMemberDisplayName,
  formatFamilyMemberSubtitle,
  resolveLegalPersonName,
  resolveParentCallName,
} from './familyMemberDisplay';

describe('formatFamilyMemberDisplayName', () => {
  it('formats Mom/Dad with legal name in parentheses', () => {
    expect(
      formatFamilyMemberDisplayName({
        name: 'Elena Chen-Whitmore',
        kinship_title: 'Mom',
        relation_label: 'Mom',
        relation: 'parent',
      }),
    ).toBe('Mom (Elena Chen-Whitmore)');

    expect(
      formatFamilyMemberDisplayName({
        name: 'Roberto Whitmore',
        relation_label: 'Dad',
        relation: 'parent',
      }),
    ).toBe('Dad (Roberto Whitmore)');
  });

  it('uses first+last when the card name is only Mom/Dad', () => {
    expect(
      formatFamilyMemberDisplayName({
        name: 'Mom',
        first_name: 'Elena',
        last_name: 'Chen',
        kinship_title: 'Mother',
      }),
    ).toBe('Mom (Elena Chen)');
  });

  it('strips a leading Mom/Dad token from the stored name', () => {
    expect(
      formatFamilyMemberDisplayName({
        name: 'Dad Roberto Whitmore',
        relation_label: 'Dad',
      }),
    ).toBe('Dad (Roberto Whitmore)');
  });

  it('leaves non-parent kin unchanged', () => {
    expect(
      formatFamilyMemberDisplayName({
        name: 'Tía Grace',
        kinship_title: 'Aunt',
        relation_label: 'Aunt',
      }),
    ).toBe('Tía Grace');
  });

  it('resolves call name and legal name helpers', () => {
    expect(resolveParentCallName({ name: 'Elena', relation_label: 'Mother' })).toBe('Mom');
    expect(
      resolveLegalPersonName({ name: 'Mom', first_name: 'Elena', last_name: 'Chen' }, 'Mom'),
    ).toBe('Elena Chen');
  });

  it('omits redundant subtitle when primary already has Mom (Name)', () => {
    expect(
      formatFamilyMemberSubtitle({
        name: 'Elena Chen',
        relation_label: 'Mom',
        kinship_title: 'Mom',
      }),
    ).toBeNull();
  });
});

describe('dedupeRoleLabel', () => {
  it('drops the role when the display name already encodes it', () => {
    // "Mom (Elena) · mom" — the duplicate fresh users saw.
    expect(dedupeRoleLabel('Mom (Elena)', 'mom')).toBeNull();
    expect(dedupeRoleLabel('Mom (Elena)', 'Mom')).toBeNull();
    expect(dedupeRoleLabel('Mom (Elena)', 'mother')).toBeNull();
    expect(dedupeRoleLabel('Dad (Marcus)', 'dad')).toBeNull();
    expect(dedupeRoleLabel('Aunt Grace', 'aunt')).toBeNull();
    expect(dedupeRoleLabel('Step Dad Ben', 'step dad')).toBeNull();
    expect(dedupeRoleLabel('Elena', 'Elena')).toBeNull();
  });

  it('keeps a role label that adds information', () => {
    expect(dedupeRoleLabel('Elena', 'mom')).toBe('mom');
    expect(dedupeRoleLabel('Elena Chen', 'Mom')).toBe('Mom');
    expect(dedupeRoleLabel('Jamie', 'cousin')).toBe('cousin');
  });

  it('handles missing labels', () => {
    expect(dedupeRoleLabel('Elena', '')).toBeNull();
    expect(dedupeRoleLabel('Elena', null)).toBeNull();
    expect(dedupeRoleLabel('Elena', undefined)).toBeNull();
    expect(dedupeRoleLabel('', 'mom')).toBe('mom');
  });
});
