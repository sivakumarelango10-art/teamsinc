import React from 'react';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { PresenceProvider } from './context/PresenceContext';
import { CallNotificationProvider } from './context/CallNotificationContext';
import AppRoutes from './routes/AppRoutes';
import PushPermissionPrompt from './components/notifications/PushPermissionPrompt';
import Notices from './components/common/Notices';
import { CookieBanner } from './components/common/CookieChoice';

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ThemeProvider>
          <PresenceProvider>
            <CallNotificationProvider>
              <AppRoutes />
              <PushPermissionPrompt />
              <CookieBanner />
              <Notices />
            </CallNotificationProvider>
          </PresenceProvider>
        </ThemeProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
