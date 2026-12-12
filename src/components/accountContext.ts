// What the account button in every top bar (AccountButton.tsx) shows and does, provided once by the app.
import { createContext } from 'react';

/** What the account button shows and does. Null when the app isn't set up for accounts (no button then). */
export type AccountState = {
  /** Whether a session exists. Its user may have no email (a phone sign-in), so this isn't worked out from `email`. */
  signedIn: boolean;
  email?: string; loading?: boolean;
  /** Changes on the page that didn't reach the account, and the action that sends them again. */
  unsaved?: boolean; onRetry?: () => void;
  onSignIn: () => void; onSignOut: () => void;
} | null;

export const AccountContext = createContext<AccountState>(null);
