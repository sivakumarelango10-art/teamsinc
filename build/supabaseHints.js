/** Lets the browser prepare the connection to the database of this deployment while the app loads. */
export function supabaseHints(address) {
  if (!URL.canParse(address ?? '')) return [];
  const { origin: href } = new URL(address);
  return [
    { tag: 'link', attrs: { rel: 'dns-prefetch', href }, injectTo: 'head' },
    { tag: 'link', attrs: { rel: 'preconnect', href, crossorigin: true }, injectTo: 'head' }
  ];
}

export function supabaseHintsPlugin() {
  let address;
  return {
    name: 'teamsync-supabase-hints',
    configResolved({ env }) { address = env.VITE_SUPABASE_URL; },
    transformIndexHtml: () => supabaseHints(address)
  };
}
