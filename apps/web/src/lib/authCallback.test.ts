import { describe, expect, it } from 'vitest';
import { authCallbackError, signedInIdentity } from './authCallback';
describe('authCallback', () => {
  it('expired magic link', () => { expect(authCallbackError('?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired','')).toEqual({kind:'expired'}); });
  it('other error keeps message', () => { expect(authCallbackError('?error=server_error&error_description=Try+again','')).toEqual({kind:'error',message:'Try again'}); });
  it('no error', () => { expect(authCallbackError('?code=abc','')).toBeNull(); });
  it('identity', () => { expect(signedInIdentity({email:'a@b.c',user_metadata:{full_name:' Alex '}})).toEqual({email:'a@b.c',name:'Alex'}); });
});
