import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";

// Explicit-render scripts for the providers api/_lib/captcha.js verifies.
const PROVIDERS = {
  hcaptcha: { global: 'hcaptcha', src: 'https://js.hcaptcha.com/1/api.js?render=explicit' },
  turnstile: { global: 'turnstile', src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit' },
  recaptcha: { global: 'grecaptcha', src: 'https://www.google.com/recaptcha/api.js?render=explicit' },
};

export const captchaConfig = () => {
  const provider = import.meta.env?.VITE_CAPTCHA_PROVIDER || null;
  const siteKey = import.meta.env?.VITE_CAPTCHA_SITE_KEY || null;
  return provider && siteKey && PROVIDERS[provider] ? { provider, siteKey } : null;
};

const loading = new Map();
function loadProvider(provider) {
  const { global, src } = PROVIDERS[provider];
  const ready = () => window[global] && typeof window[global].render === 'function';
  if (ready()) return Promise.resolve(window[global]);
  if (!loading.has(provider)) {
    loading.set(provider, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src; script.async = true; script.defer = true;
      script.onerror = () => { loading.delete(provider); reject(new Error('Captcha failed to load')); };
      script.onload = () => {
        // reCAPTCHA exposes render only after its own ready callback.
        if (provider === 'recaptcha' && window.grecaptcha?.ready) window.grecaptcha.ready(() => resolve(window.grecaptcha));
        else resolve(window[global]);
      };
      document.head.appendChild(script);
    }));
  }
  return loading.get(provider);
}

// Renders the configured provider challenge and reports a token, clearing it
// when the challenge expires or errors. reset() requests a fresh challenge
// after each single-use token is submitted.
const CaptchaWidget = forwardRef(function CaptchaWidget({ provider, siteKey, onToken }, ref) {
  const host = useRef(null);
  const widget = useRef(null);
  const api = useRef(null);
  const tokenCallback = useRef(onToken);
  tokenCallback.current = onToken;
  const [error, setError] = useState('');
  useImperativeHandle(ref, () => ({
    reset() {
      tokenCallback.current('');
      if (api.current && widget.current != null) api.current.reset(widget.current);
    },
  }), []);
  useEffect(() => {
    let cancelled = false;
    loadProvider(provider).then(providerApi => {
      if (cancelled || !host.current) return;
      api.current = providerApi;
      widget.current = providerApi.render(host.current, {
        sitekey: siteKey,
        callback: token => tokenCallback.current(token || ''),
        'expired-callback': () => tokenCallback.current(''),
        'error-callback': () => { tokenCallback.current(''); setError('The security check could not be completed. Please try again.'); },
      });
    }).catch(err => { if (!cancelled) setError(err.message); });
    return () => {
      cancelled = true;
      if (api.current?.remove && widget.current != null) {
        try { api.current.remove(widget.current); } catch { /* provider already torn down */ }
      }
      widget.current = null;
    };
  }, [provider, siteKey]);
  return <div className="space-y-1">
    <div ref={host} data-testid="captcha-widget" />
    {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
  </div>;
});

export default CaptchaWidget;
