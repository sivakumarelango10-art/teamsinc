import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { AlertCircle } from 'lucide-react';
import { describeError } from '../../utils/notices';
import { rememberWantedPath } from '../../utils/wantedPath';
import { Field, FIELD } from '../../components/common/FormDialog';
import { GoogleMark, SIGN_IN_BUTTON, SignInScreen } from '../../components/common/SignInScreen';
import { DEMO_ADDRESS, IS_DEMO } from '../../utils/demo';

const PasswordForm = ({ loading, onSubmit }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); onSubmit(email.trim(), password); }}>
      <Field label="E-mail address"><input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={FIELD} /></Field>
      <Field label="Password"><input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={FIELD} /></Field>
      <button type="submit" disabled={loading} className={SIGN_IN_BUTTON}>{loading ? 'Signing in...' : 'Sign in'}</button>
    </form>
  );
};

const Login = () => {
  const [loading, setLoading] = useState(false);
  const [localError, setLocalError] = useState('');

  const { signInWithGoogle, signInWithPassword, error: authError } = useAuth();
  const { state } = useLocation();

  const activeError = localError || authError;

  const signIn = async (attempt, failure) => {
    setLocalError('');
    setLoading(true);
    rememberWantedPath(state?.from);
    try {
      await attempt();
    } catch (err) {
      setLocalError(describeError(err, failure));
      setLoading(false);
    }
  };
  const handleGoogleSignIn = () => signIn(signInWithGoogle, 'Google sign-in failed. Please try again.');

  // The browser shows this page as it was left when somebody comes back from Google.
  useEffect(() => {
    const release = () => setLoading(false);
    window.addEventListener('pageshow', release);
    return () => window.removeEventListener('pageshow', release);
  }, []);

  // Somebody who pressed the button on the start page does not have to press it again here.
  // The mark goes first, so that coming back from Google does not start the sign-in once more.
  useEffect(() => {
    if (IS_DEMO || window.location.hash !== '#google') return;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    handleGoogleSignIn();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens
  }, []);

  return (
    <SignInScreen>
      {activeError && (
        <div role="alert" className="mb-6 p-4 rounded-xl bg-neutral-900 border border-neutral-700 text-neutral-200 text-xs flex items-start gap-3">
          <AlertCircle className="w-4 h-4 text-white shrink-0 mt-0.5" />
          <div className="space-y-1">
            <span className="font-semibold text-white block">You are not signed in</span>
            <span className="text-neutral-300 leading-relaxed block">{activeError}</span>
          </div>
        </div>
      )}
      {IS_DEMO
        ? <PasswordForm loading={loading} onSubmit={(email, password) => signIn(() => signInWithPassword(email, password), 'You could not be signed in. Please try again.')} />
        : (
          <button type="button" onClick={handleGoogleSignIn} disabled={loading} className={SIGN_IN_BUTTON}>
            <GoogleMark />
            <span>{loading ? 'Authenticating...' : 'Continue with Google'}</span>
          </button>
        )}
      {DEMO_ADDRESS && <p className="mt-5 text-center text-xs text-neutral-400">No account? <a href={DEMO_ADDRESS} className="text-white underline underline-offset-4">Try the demo workspace</a></p>}
    </SignInScreen>
  );
};

export default Login;
