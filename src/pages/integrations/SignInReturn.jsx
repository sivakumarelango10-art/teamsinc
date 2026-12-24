import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { integrationsApi } from '../../api/integrationsApi';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import { Page, PRIMARY } from '../../components/workspace/ui';
import { describeError, showNotice } from '../../utils/notices';

/** The code works once, so a second look at the same address must not send it again. */
let last = {};
function finish(search) {
  if (last.search !== search) {
    const params = new URLSearchParams(search);
    last = { search, result: integrationsApi.finishSignIn({ state: params.get('state'), code: params.get('code') || undefined, error: params.get('error') || undefined }) };
  }
  return last.result;
}

/** Google and GitHub send people back to this page. */
const SignInReturn = () => {
  const navigate = useNavigate();
  const [error, setError] = useState('');
  useEffect(() => {
    let isCurrent = true;
    const { search } = window.location;
    const done = search ? finish(search) : last.result || Promise.reject(new Error('This page is only for the way back from a sign-in.'));
    window.history.replaceState(window.history.state, '', window.location.pathname);
    done.then(({ name, provider, missing }) => {
      if (!isCurrent) return;
      showNotice(missing.length ? `${name} is connected, but without: ${missing.join(', ')}.` : `${name} is connected.`, missing.length ? 'warning' : 'success');
      navigate(`/integrations?service=${provider}`, { replace: true });
    }).catch((err) => { if (isCurrent) setError(describeError(err, 'The connection could not be completed.')); });
    return () => { isCurrent = false; };
  }, [navigate]);
  if (!error) return <div className="flex min-h-[360px] items-center justify-center"><LoadingSpinner text="Completing the connection..." /></div>;
  return <Page title="Nothing was connected"><p role="alert" className="text-sm text-neutral-300">{error}</p><Link to="/integrations" className={PRIMARY}>Back to Integrations</Link></Page>;
};

export default SignInReturn;
