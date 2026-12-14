import { describe, expect, it } from 'vitest';
import { userAgentLabels } from './user-agent.js';

describe('informational user-agent labels', () => {
  it('distinguishes known browser tokens without claiming Brave for generic Chromium', () => {
    expect(userAgentLabels('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'))
      .toEqual({ browser: 'Chrome/Chromium', operatingSystem: 'Linux' });
    expect(userAgentLabels('Mozilla/5.0 (X11; Linux x86_64) Brave/1.2 Chrome/131.0 Safari/537.36'))
      .toEqual({ browser: 'Brave', operatingSystem: 'Linux' });
  });

  it('recognizes Firefox, Edge, Android and iOS, and safely falls back for missing metadata', () => {
    expect(userAgentLabels('Mozilla/5.0 (Android 15) Chrome/131.0.0.0 Mobile Safari/537.36'))
      .toEqual({ browser: 'Chrome/Chromium', operatingSystem: 'Android' });
    expect(userAgentLabels('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15 Safari/604'))
      .toEqual({ browser: 'Safari', operatingSystem: 'iOS' });
    expect(userAgentLabels('Mozilla/5.0 (Windows NT 10.0) Firefox/132.0'))
      .toEqual({ browser: 'Firefox', operatingSystem: 'Windows' });
    expect(userAgentLabels('Edg/131.0 (Linux)'))
      .toEqual({ browser: 'Microsoft Edge', operatingSystem: 'Linux' });
    expect(userAgentLabels(null)).toEqual({ browser: 'Unknown browser', operatingSystem: 'Unknown operating system' });
  });
});
