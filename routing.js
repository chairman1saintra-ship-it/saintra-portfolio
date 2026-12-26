// Public page IDs remain stable for dashboard content and old bookmarks.
(() => {
  const pages = new Set(['services', 'enterprise', 'products', 'roadmap', 'about', 'careers', 'tech', 'faq', 'privacy', 'terms', 'contact', 'legal']);
  const fromPath = path => {
    const match = String(path).match(/^\/projects\/([^/]+)\/?$/);
    if (match) return 'p/' + match[1];
    const name = String(path).replace(/^\//, '').replace(/\/$/, '');
    const id = name === 'projects' ? 'products' : name;
    return pages.has(id) && name !== 'products' ? id : null;
  };
  const fromLegacy = hash => {
    if (!String(hash).startsWith('#/')) return null;
    const id = String(hash).slice(2).replace(/\/$/, '');
    if (id.startsWith('p/') && id.length > 2 && !id.slice(2).includes('/')) return id;
    return pages.has(id) ? id : null;
  };
  const toPath = id => {
    if (!id) return '/';
    if (id.startsWith('p/')) return '/projects/' + id.slice(2);
    if (id === 'products') return '/projects';
    return pages.has(id) ? '/' + id : '/';
  };
  window.SAINTRA_ROUTES = { fromPath, fromLegacy, toPath };
})();
