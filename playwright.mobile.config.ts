import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test/mobile-playground',
  fullyParallel: true,
  workers: 2,
  retries: 0,
  reporter: [['list']],
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.02, animations: 'disabled' } },
  use: {
    browserName: 'chromium',
    baseURL: 'http://127.0.0.1:5181',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    locale: 'en-GB',
    timezoneId: 'Europe/London',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run mobile:preview -- --port 5181 --strictPort',
    url: 'http://127.0.0.1:5181',
    reuseExistingServer: false,
    timeout: 30000,
  },
});
