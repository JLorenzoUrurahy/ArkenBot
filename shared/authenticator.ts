/** Sign-in with an authenticator app (TOTP). */
export const AUTHENTICATOR_ROUTE = "/api/authenticator";
export const AUTHENTICATOR_MODE_ROUTE = "/api/authenticator/mode";
export const AUTHENTICATOR_ENROL_ROUTE = "/api/authenticator/enrol";
export const AUTHENTICATOR_CONFIRM_ROUTE = "/api/authenticator/enrol/confirm";
/** Public: the app's code after an emailed one, for an email with an authenticator. */
export const AUTHENTICATOR_VERIFY_ROUTE = "/api/auth/authenticator/verify";
/** Public: a name and the app's code, when the app is the only way in. */
export const AUTHENTICATOR_SIGN_IN_ROUTE = "/api/auth/authenticator/sign-in";

export type AuthenticatorModeName = "off" | "second-factor" | "only";

export interface AuthenticatorSummary {
  id: string;
  name: string;
  email: string | null;
  admin: boolean;
  createdAt: number;
  recoveryLeft: number;
}

export interface AuthenticatorState {
  mode: AuthenticatorModeName;
  /** Every enrolment for an admin; only the caller's own for anyone else. */
  entries: AuthenticatorSummary[];
  canManage: boolean;
}

export interface AuthenticatorEnrolStart {
  secret: string;
  uri: string;
}

export interface AuthenticatorEnrolDone {
  entry: AuthenticatorSummary;
  /** Shown once: the server keeps only their hashes. */
  recoveryCodes: string[];
}
