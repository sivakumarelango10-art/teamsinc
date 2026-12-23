import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { settingsApi } from '../api/settingsApi';
import { useAuth } from '../hooks/useAuth';
import { DEFAULT_THEME, readDeviceTheme, showTheme } from '../theme/themes';
import { showError } from '../utils/notices';

const ThemeContext = createContext(null);

/** Shows the signed-in person's theme and saves the one they choose. */
export const ThemeProvider = ({ children }) => {
  const { user, profile, loading } = useAuth();
  const [theme, setTheme] = useState(readDeviceTheme);
  const choiceRef = useRef(0); // a slow answer must not undo a newer choice
  const profileId = profile?.id;
  const isSignedOut = !user && !loading;

  useEffect(() => { showTheme(theme); }, [theme]);

  useEffect(() => {
    const choice = ++choiceRef.current;
    if (isSignedOut) {
      setTheme(DEFAULT_THEME); // the next person here did not choose this theme
      return;
    }
    if (!profileId) return;
    settingsApi.getTheme(profileId)
      .then((saved) => { if (choice === choiceRef.current) setTheme(saved || DEFAULT_THEME); })
      .catch((err) => showError(err, 'Your theme could not be loaded.'));
  }, [profileId, isSignedOut]);

  const chooseTheme = useCallback(async (next) => {
    const choice = ++choiceRef.current;
    setTheme(next);
    try {
      await settingsApi.saveTheme(profileId, next);
    } catch (err) {
      if (choice === choiceRef.current) setTheme(theme);
      showError(err, 'Your theme could not be saved.');
    }
  }, [profileId, theme]);

  const value = useMemo(() => ({ theme, chooseTheme }), [theme, chooseTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => useContext(ThemeContext);
