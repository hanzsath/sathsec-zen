export interface UserAgentLabels {
  browser: string;
  operatingSystem: string;
}

export function userAgentLabels(value: string | null | undefined): UserAgentLabels {
  if (!value) return { browser: 'Unknown browser', operatingSystem: 'Unknown operating system' };

  const browser = /\bBrave\b/i.test(value) ? 'Brave'
    : /Edg(?:A|iOS)?\//i.test(value) ? 'Microsoft Edge'
      : /(?:Firefox|FxiOS)\//i.test(value) ? 'Firefox'
        : /CriOS\//i.test(value) ? 'Chrome'
          : /Chrome\//i.test(value) ? 'Chrome/Chromium'
            : /Chromium\//i.test(value) ? 'Chromium'
              : /Safari\//i.test(value) ? 'Safari'
                : 'Unknown browser';

  const operatingSystem = /Android/i.test(value) ? 'Android'
    : /iPhone|iPad|iPod/i.test(value) ? 'iOS'
      : /Windows NT/i.test(value) ? 'Windows'
        : /Macintosh|Mac OS X/i.test(value) ? 'macOS'
          : /Linux/i.test(value) ? 'Linux'
            : 'Unknown operating system';

  return { browser, operatingSystem };
}
