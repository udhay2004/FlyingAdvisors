// Everything you are likely to tune lives here.

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

/**
 * Both forms post to the site's own server (server.mjs), which emails each
 * lead straight to the inbox through Resend. The inbox and the Resend key are
 * Railway variables (LEADS_TO, RESEND_API_KEY); see server.mjs.
 */
export const FORM_ENDPOINT = '/api/enquiry';

/**
 * Cloudflare Turnstile ("I am human" check) on both forms. The public site key
 * comes from the VITE_TURNSTILE_SITE_KEY Railway variable (read at build time);
 * the matching TURNSTILE_SECRET_KEY lets server.mjs reject bot submissions.
 * Leave both unset to turn the check off.
 */
export const TURNSTILE_SITE_KEY: string = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '';

/**
 * While true, submitting skips the network and shows the success state after a
 * short pause. Keep false so enquiries are actually sent.
 */
export const SIMULATE_SUBMIT = false;

// ---------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------

/** Lenis smoothing. Lower = heavier glide. 0.1 feels close to hype.luxury. */
export const LENIS_LERP = 0.1;

/**
 * Slow-scroll strength for every photo: the fraction of the page movement the
 * photo lags behind (0 = moves with the page, 0.5 = half speed).
 */
export const SLOW_SCROLL = { desktop: 0.4, mobile: 0.25 };
