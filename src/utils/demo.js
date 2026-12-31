/** The demo workspace is the same app with its own address and database. docs/demo-workspace-plan.md */
const { VITE_DEMO, VITE_DEMO_URL } = import.meta.env ?? {};

/** This deployment is the demo: people sign in with a password, and everything is invented. */
export const IS_DEMO = VITE_DEMO === '1';

/** Where the live app sends people who want to try it, or null. */
export const DEMO_ADDRESS = !IS_DEMO && URL.canParse(VITE_DEMO_URL ?? '') && new URL(VITE_DEMO_URL).protocol === 'https:' ? `${new URL(VITE_DEMO_URL).origin}/login` : null;
