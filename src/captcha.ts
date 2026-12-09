import { TURNSTILE_SITE_KEY } from './config';

// Cloudflare Turnstile ("I am human" check), loaded only when a form comes
// near the screen so it costs nothing on first paint. The token is sent as
// "cf-turnstile-response" and checked by server.mjs (TURNSTILE_SECRET_KEY).
// With no site key set, nothing is shown and forms work as before.

interface Turnstile {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  getResponse(id: string): string | undefined;
  reset(id: string): void;
}
declare global {
  interface Window {
    turnstile?: Turnstile;
    __turnstileReady?: () => void;
  }
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__turnstileReady';
let loader: Promise<Turnstile> | null = null;

function loadScript(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loader ??= new Promise((resolve, reject) => {
    window.__turnstileReady = () => resolve(window.turnstile!);
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onerror = () => {
      loader = null;
      reject(new Error('Turnstile failed to load'));
    };
    document.head.appendChild(s);
  });
  return loader;
}

export interface Captcha {
  /** The token, or '' if the check is not done yet. */
  token(): Promise<string>;
  reset(): void;
}

export function attachCaptcha(form: HTMLFormElement, onChange: () => void): Captcha | null {
  const slot = form.querySelector<HTMLElement>('[data-captcha]');
  if (!slot) return null;
  if (!TURNSTILE_SITE_KEY) {
    slot.hidden = true;
    return null;
  }
  let id: string | null = null;
  let rendering: Promise<void> | null = null;

  const render = () =>
    (rendering ??= loadScript()
      .then((t) => {
        id = t.render(slot, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: 'dark',
          size: slot.clientWidth < 300 ? 'compact' : 'normal', // normal is 300px wide
          'response-field': false, // the token is added to the request in forms.ts
          callback: onChange,
          'expired-callback': onChange,
        });
      })
      .catch((error) => {
        rendering = null;
        console.error(error);
      }));

  const io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        render();
      }
    },
    { rootMargin: '600px 0px' },
  );
  io.observe(form);
  form.addEventListener('focusin', () => render(), { once: true });

  return {
    async token() {
      await render();
      return id !== null && window.turnstile ? (window.turnstile.getResponse(id) ?? '') : '';
    },
    reset() {
      if (id !== null) window.turnstile?.reset(id);
    },
  };
}
