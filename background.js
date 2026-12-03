(function () {
  'use strict';

  const GITHUB_RELEASES_URL = 'https://github.com/lambdacdm/ELM-Math-Fixer/releases';
  const GITHUB_LATEST_API_URL = 'https://api.github.com/repos/lambdacdm/ELM-Math-Fixer/releases/latest';

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || message.type !== 'elm-mf-check-update') return false;

      fetch(GITHUB_LATEST_API_URL, {
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json' }
      })
        .then(async (response) => {
          if (!response.ok) {
            sendResponse({ ok: false, status: response.status, error: `HTTP ${response.status}` });
            return;
          }
          const data = await response.json();
          const tagName = String(data?.tag_name || '').trim();
          const version = tagName.replace(/^v/i, '');
          const rawUrl = String(data?.html_url || '');
          const htmlUrl = rawUrl.startsWith('https://github.com/lambdacdm/ELM-Math-Fixer/')
            ? rawUrl
            : GITHUB_RELEASES_URL;
          sendResponse({
            ok: Boolean(version),
            tagName,
            version,
            htmlUrl,
            publishedAt: data?.published_at || null,
            error: version ? null : 'Missing release tag'
          });
        })
        .catch((error) => {
          sendResponse({
            ok: false,
            status: 0,
            error: String(error?.message || error || 'Network error')
          });
        });

      return true;
    });
  }
})();
