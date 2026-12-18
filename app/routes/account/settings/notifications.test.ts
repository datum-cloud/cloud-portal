import { loader } from './notifications';
import { env } from '@/utils/env';
import { afterEach, describe, expect, test } from 'vitest';

const publicEnv = env.public as { feedbackEnabled: boolean };
const enabled = publicEnv.feedbackEnabled;

async function location() {
  const response = await loader();
  return { status: response.status, location: response.headers.get('Location') };
}

describe('/account/notifications', () => {
  afterEach(() => {
    publicEnv.feedbackEnabled = enabled;
  });

  // The feedback digest email links here to let people stop it.
  test('lands on the feedback settings where feedback is on', async () => {
    publicEnv.feedbackEnabled = true;
    expect(await location()).toEqual({ status: 302, location: '/account/general#feedback' });
  });

  test('lands on General where it is off', async () => {
    publicEnv.feedbackEnabled = false;
    expect(await location()).toEqual({ status: 302, location: '/account/general' });
  });
});
