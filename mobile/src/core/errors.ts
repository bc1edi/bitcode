/** Mirrors tests/fixtures/mobile/errors.json; a test keeps the two equal. */
export const ERROR_ACTIONS = {
  INVALID_JSON: 'stop',
  INVALID_REQUEST: 'stop',
  COMMAND_NOT_ALLOWED: 'tell_user',
  APP_TOO_OLD: 'update_app',
  SIGNATURE_INVALID: 'stop',
  CHALLENGE_INVALID: 'new_challenge',
  TOKEN_INVALID: 'new_session',
  ORIGIN_FORBIDDEN: 'stop',
  PRIVATE_NETWORK_ONLY: 'tell_user',
  PAIRING_CODE_INVALID: 'scan_again',
  DEVICE_NOT_LINKED: 'unlink',
  CHAT_READ_ONLY: 'tell_user',
  MODE_NOT_ALLOWED: 'stop',
  MODEL_NOT_ALLOWED: 'tell_user',
  SAT_NOT_ALLOWED: 'tell_user',
  ROUTE_NOT_FOUND: 'update_desktop',
  PAIRING_NOT_FOUND: 'try_session',
  PROJECT_NOT_FOUND: 'reread',
  CHAT_NOT_FOUND: 'reread',
  RUN_NOT_FOUND: 'reread',
  METHOD_NOT_ALLOWED: 'stop',
  PAIRING_CODE_USED: 'try_session',
  CHAT_BUSY: 'wait_idle',
  OUTCOME_UNKNOWN: 'ask_resend',
  PAIRING_CODE_EXPIRED: 'scan_again',
  TOO_LARGE: 'tell_user',
  UNSUPPORTED_MEDIA_TYPE: 'stop',
  REQUEST_ID_REUSED: 'stop',
  RATE_LIMITED: 'retry_later',
  INTERNAL: 'retry_later',
  RUN_UNAVAILABLE: 'tell_user',
  UNAVAILABLE: 'retry_later',
} as const;

/** Mirrors the errors.json of wallet-read and wallet-propose. */
export const WALLET_ERROR_ACTIONS = {
  COPY_NOT_FOUND: 'reread',
  COPY_WALLET_LIMIT: 'tell_user',
  PROPOSAL_NOT_FOUND: 'reread',
  PROPOSAL_CLOSED: 'reread',
  PROPOSAL_EXPIRED: 'reread',
} as const;

export type ErrorAction = (typeof ERROR_ACTIONS)[keyof typeof ERROR_ACTIONS] | 'offline';

/** Codes the native side or the app produce without a response of the protocol. */
const APP_CODES: Record<string, ErrorAction> = {
  UNREACHABLE: 'offline',
  CERTIFICATE_CHANGED: 'offline',
  NOT_LINKED: 'offline',
};

export function actionFor(code: string, status: number): ErrorAction {
  if (Object.hasOwn(ERROR_ACTIONS, code)) return ERROR_ACTIONS[code as keyof typeof ERROR_ACTIONS];
  if (Object.hasOwn(WALLET_ERROR_ACTIONS, code)) return WALLET_ERROR_ACTIONS[code as keyof typeof WALLET_ERROR_ACTIONS];
  if (Object.hasOwn(APP_CODES, code)) return APP_CODES[code] as ErrorAction;
  if (status === 0) return 'offline';
  return status >= 500 ? 'retry_later' : 'stop';
}

export const INTERNAL_RETRIES = 3;
const BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000];

export function backoffMs(attempt: number, random: number): number {
  const base = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)] as number;
  return Math.round(base * (1 + 0.2 * random));
}
