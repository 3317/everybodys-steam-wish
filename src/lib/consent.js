// Bump only for a change that requires renewed agreement, independently of the app version.
export const CONSENT_REVISION = 1;

export function consentStatus(state) {
  if (state?.agreed !== true) return 'initial';
  // Versions through 1.1.3 only saved the boolean.
  return state.consentRevision === CONSENT_REVISION ? 'current' : 'renew';
}
