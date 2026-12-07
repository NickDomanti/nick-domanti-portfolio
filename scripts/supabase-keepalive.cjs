const { chromium } = require('playwright');

const expectedTables = ['texts', 'works', 'projects'];
const observed = new Map();
const failedRequests = [];

(async () => {
  const browser = await chromium.launch({ headless: true });

  try {
    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(60_000);

    page.on('response', (response) => {
      try {
        const request = response.request();
        const url = new URL(response.url());
        if (request.method() !== 'GET' || !url.hostname.endsWith('.supabase.co')) return;

        const match = url.pathname.match(/^\/rest\/v1\/(texts|works|projects)\/?$/);
        if (!match) return;

        observed.set(match[1], {
          status: response.status(),
          method: request.method(),
        });
      } catch {
        // Ignore non-HTTP or otherwise unparsable responses.
      }
    });

    page.on('requestfailed', (request) => {
      try {
        const url = new URL(request.url());
        const match = url.pathname.match(/^\/rest\/v1\/(texts|works|projects)\/?$/);
        if (url.hostname.endsWith('.supabase.co') && match) {
          failedRequests.push({
            table: match[1],
            error: request.failure()?.errorText || 'request failed',
          });
        }
      } catch {
        // Ignore unrelated requests.
      }
    });

    const navigation = await page.goto('https://nickdomanti.com/', {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    });

    if (!navigation || !navigation.ok()) {
      throw new Error(`Homepage did not return a successful response (status: ${navigation?.status() ?? 'no response'}).`);
    }

    // Allow the Vue app to mount and complete its existing Supabase reads.
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline && expectedTables.some((table) => !observed.has(table))) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const appMounted = await page.locator('#app main').count().then((count) => count > 0);
    const mainText = appMounted
      ? (await page.locator('#app main').innerText().catch(() => '')).trim()
      : '';

    const results = Object.fromEntries(expectedTables.map((table) => [
      table,
      observed.get(table) || null,
    ]));

    console.log(JSON.stringify({
      homepageStatus: navigation.status(),
      appMounted,
      mainContentVisible: mainText.length > 0,
      supabaseReads: results,
      failedRequests,
    }, null, 2));

    const missingOrFailed = expectedTables.filter((table) => {
      const result = observed.get(table);
      return !result || result.status < 200 || result.status >= 300;
    });

    if (!appMounted || missingOrFailed.length > 0) {
      throw new Error(
        `Keepalive verification failed. App mounted: ${appMounted}. Missing/failed Supabase reads: ${missingOrFailed.join(', ') || 'none'}.`
      );
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
