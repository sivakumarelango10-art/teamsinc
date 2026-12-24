/** The way back from Google or GitHub on the page Integrations also has code and error in its address. They are not a sign-in to TeamSinc. */
export const isConnectionReturn = (pathname) => pathname.startsWith('/integrations/');

/** Whether an address carries the answer to a sign-in to TeamSinc. */
export const isSignInAnswer = ({ pathname }, params) => !isConnectionReturn(pathname) && Boolean(params.access_token || params.error || params.error_description || params.error_code);

/** The reason why a sign-in to TeamSinc failed, or ''. */
export const signInErrorOf = ({ pathname, hash, search }) => (isConnectionReturn(pathname) ? '' : new URLSearchParams(hash.slice(1) || search).get('error') || '');
