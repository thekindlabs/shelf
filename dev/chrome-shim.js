// Dev-only: minimal chrome.* shim so library.html can be previewed in a normal tab.
// Not part of the extension package.
(function () {
  if (window.chrome && chrome.runtime && chrome.runtime.id) return;
  const listeners = [];
  const store = {
    async get(keys) {
      const all = JSON.parse(localStorage.getItem('shim.storage') || '{}');
      if (!keys) return all;
      const ks = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(ks.filter((k) => k in all).map((k) => [k, all[k]]));
    },
    async set(obj) {
      const all = JSON.parse(localStorage.getItem('shim.storage') || '{}');
      localStorage.setItem('shim.storage', JSON.stringify({ ...all, ...obj }));
    },
  };
  window.chrome = {
    runtime: {
      id: 'dev',
      getURL: (p) => new URL('../' + p, location.href).href,
      getManifest: () => ({ version: '0.1.0-dev' }),
      sendMessage: async () => ({ ok: true }),
      onMessage: { addListener: (fn) => listeners.push(fn) },
    },
    storage: { local: store },
    permissions: { request: async () => true },
    tabs: { create: async ({ url }) => window.open(url) },
  };
})();
