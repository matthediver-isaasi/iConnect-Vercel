import RefreshRuntime from '/@react-refresh';
RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (t) => t; window.__vite_plugin_react_preamble_installed__ = true;
const [{ createElement: h, Suspense }, { createRoot }, { MemoryRouter }, { QueryClientProvider }, { queryClient }] = await Promise.all([
  import('react'), import('react-dom/client'), import('react-router-dom'), import('@tanstack/react-query'), import('@/lib/queryClient')]);
await import('@/index.css');
const name = new URLSearchParams(location.search).get('p');
const pages = import.meta.glob('../pages/{MembersList,OrganisationsList,OrganisationGroups}.jsx');
const Page = (await pages[`../pages/${name}.jsx`]()).default;
const branding = await import('@/contexts/TenantBrandingContext'); const terms = await import('@/contexts/MemberTerminologyContext');
let tree = h(Page);
for (const P of [terms.MemberTerminologyProvider, branding.TenantBrandingProvider]) if (P) tree = h(P, null, tree);
createRoot(document.getElementById('fx')).render(h(QueryClientProvider, { client: queryClient }, h(MemoryRouter, null, tree)));
