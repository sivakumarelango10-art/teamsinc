// The start page has none of the code of the app. Somebody who returns from the Google sign-in, or is signed in, goes on to the app.
(() => {
  const isReturning = /[?#&](access_token|code|error|error_description)=/.test(location.search + location.hash);
  let isSignedIn = false;
  try {
    isSignedIn = Object.keys(localStorage).some((name) => /^sb-.+-auth-token$/.test(name));
  } catch { /* storage is blocked, so nobody is signed in */ }
  if (isReturning) location.replace(`/login${location.search}${location.hash}`);
  else if (isSignedIn) location.replace('/login');
})();
