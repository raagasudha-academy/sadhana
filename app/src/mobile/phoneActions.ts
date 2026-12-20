export function createPhoneActions(
  issuer: string,
  getAccessToken: () => Promise<string>,
  request: typeof fetch,
) {
  const region = issuer.match(/cognito-idp\.([a-z0-9-]+)\.amazonaws\.com/)?.[1];
  if (!region) throw new Error('Cognito configuration is invalid.');

  const action = async (name: string, payload: Record<string, unknown>) => {
    const token = await getAccessToken();
    const response = await request('https://cognito-idp.' + region + '.amazonaws.com/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': 'AWSCognitoIdentityProviderService.' + name,
      },
      body: JSON.stringify({ ...payload, AccessToken: token }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(data.message || data.Message || 'Cognito verification failed.');
  };

  return {
    async beginPhoneChange(phone: string) {
      if (!/^\+[1-9]\d{7,14}$/.test(phone))
        throw new Error('Use E.164 international phone format.');
      await action('UpdateUserAttributes', {
        UserAttributes: [{ Name: 'phone_number', Value: phone }],
      });
    },
    async verifyPhoneChange(code: string) {
      if (!/^\d{4,8}$/.test(code.trim())) throw new Error('Enter the SMS verification code.');
      await action('VerifyUserAttribute', { AttributeName: 'phone_number', Code: code.trim() });
    },
  };
}
