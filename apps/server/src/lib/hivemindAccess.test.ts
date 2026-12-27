import {describe,it,expect} from 'vitest';
import {canUseHivemind,hivemindConsent} from './hivemindAccess';
describe('hivemind opt-in',()=>{
 it('never asked = off for all users',()=>{expect(canUseHivemind({role:'standard_user',level:'all'})).toBe(false);expect(hivemindConsent({})).toBe('never_asked')});
 it('opted in = on, revoked beats grant',()=>{
  expect(canUseHivemind({role:'standard_user',level:'all',appMetadata:{hivemind_opt_in:true}})).toBe(true);
  expect(canUseHivemind({role:'owner',level:'all',appMetadata:{hivemind_opt_in:false,hivemind_access:true}})).toBe(false);});
 it('grant counts until revoked; eligibility still applies',()=>{
  expect(canUseHivemind({role:'standard_user',level:'all',appMetadata:{hivemind_access:true}})).toBe(true);
  expect(canUseHivemind({role:'standard_user',level:'founder',appMetadata:{hivemind_opt_in:true}})).toBe(false);});
});
