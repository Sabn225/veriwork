'use client';
import { LanguageProvider } from '../lib/LanguageContext';
import { ToastProvider } from './ui/Toast';

// Everything that every route needs: language (t()) and toasts. The workspace adds its own AppState in (app)/layout.jsx.
export default function Providers({ children }) {
  return (
    <LanguageProvider>
      <ToastProvider>{children}</ToastProvider>
    </LanguageProvider>
  );
}
