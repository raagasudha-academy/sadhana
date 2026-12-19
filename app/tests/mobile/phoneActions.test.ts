import { describe, expect, it, vi } from 'vitest';
import { createPhoneActions } from '../../src/mobile/phoneActions';

const issuer = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Example';

describe('native phone verification', () => {
  it('uses a fresh access token for both Cognito operations', async () => {
    const token = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second');
    const request = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const actions = createPhoneActions(issuer, token, request);
    await actions.beginPhoneChange('+447700900123');
    await actions.verifyPhoneChange('123456');
    expect(request).toHaveBeenNthCalledWith(
      1,
      'https://cognito-idp.us-east-1.amazonaws.com/',
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-Amz-Target': 'AWSCognitoIdentityProviderService.UpdateUserAttributes',
        }),
        body: JSON.stringify({
          UserAttributes: [{ Name: 'phone_number', Value: '+447700900123' }],
          AccessToken: 'first',
        }),
      }),
    );
    expect(request.mock.calls[1][1].body).toBe(
      JSON.stringify({ AttributeName: 'phone_number', Code: '123456', AccessToken: 'second' }),
    );
  });

  it('rejects invalid input and reports Cognito errors', async () => {
    const request = vi
      .fn()
      .mockResolvedValue(new Response('{"message":"Code expired"}', { status: 400 }));
    const actions = createPhoneActions(issuer, async () => 'token', request);
    await expect(actions.beginPhoneChange('07700900123')).rejects.toThrow('E.164');
    await expect(actions.verifyPhoneChange('abc')).rejects.toThrow('SMS');
    expect(request).not.toHaveBeenCalled();
    await expect(actions.verifyPhoneChange('123456')).rejects.toThrow('Code expired');
    expect(() => createPhoneActions('https://example.com', async () => 'token', request)).toThrow();
  });
});
