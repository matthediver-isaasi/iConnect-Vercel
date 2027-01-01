/**
 * The CookieYes banner without its keyboard trap. The SDK's own `CookieBanner`
 * is modal, so Tab from a form field jumped to the banner until it was answered.
 * Ours does not cover the page, so it must not hold the keyboard. Otherwise the
 * same markup and classes as that preset (@cookieyes/react 0.13.3).
 */
import { useEffect, useId, useState } from 'react';
import { Banner, useBannerVisibility, useRegulation, useTranslations } from '@cookieyes/react';

export default function ConsentBanner() {
  const isCCPA = useRegulation() === 'CCPA';
  const t = useTranslations();
  const titleId = useId();
  const visible = useBannerVisibility();
  // Announced after a moment, so screen readers do not drop it during page load.
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    if (!visible) { setAnnouncement(''); return undefined; }
    const timer = setTimeout(() => setAnnouncement(t.bannerTitle), 700);
    return () => clearTimeout(timer);
  }, [visible, t.bannerTitle]);

  return (
    <>
      <span aria-live="assertive" className="sr-only">{announcement}</span>
      <Banner.Root className="cy-banner-wrap" data-cy-part={undefined}>
        <div className="cy-banner" data-cky-banner="" data-cy-part="banner" role="dialog" aria-labelledby={titleId}>
          <Banner.Close className="cy-banner-close" />
          <div className="cy-banner-text">
            <Banner.Title id={titleId} className="cy-banner-title" />
            <Banner.Description className="cy-banner-description" />
          </div>
          <Banner.Actions className="cy-banner-actions">
            {isCCPA ? <Banner.DoNotSell className="cy-btn cy-btn-do-not-sell" /> : (
              <>
                <Banner.OpenPreferences className="cy-btn cy-btn-outline" />
                <Banner.RejectAll className="cy-btn cy-btn-primary" />
                <Banner.AcceptAll className="cy-btn cy-btn-primary" />
              </>
            )}
          </Banner.Actions>
          <div className={`cy-banner-footer${isCCPA ? ' cy-banner-footer--ccpa' : ''}`}>
            <Banner.Branding className="cy-branding" />
          </div>
        </div>
      </Banner.Root>
    </>
  );
}
