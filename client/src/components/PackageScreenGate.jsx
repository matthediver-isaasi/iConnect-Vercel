import { useLocation } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePackageAccess } from '@/hooks/usePackageAccess';
import { featureName } from '@shared/packageAccess.js';

// The sales website, signing in, paying, and tickets or invoices already issued stay reachable.
const OPEN_WHILE_PAUSED = /^\/(admin\/(login|plan-usage)|login|signup|signup-verify|forgot|reset|set-password|auth|verify|my-?tickets|bookings|history|platform|saas|iconnect)/i;

function Paused({ isAdmin }) {
  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-background" data-testid="panel-billing-paused">
      <div className="max-w-md text-center space-y-3">
        <Lock className="w-8 h-8 mx-auto text-muted-foreground" />
        <h1 className="text-xl font-semibold">{isAdmin ? 'Your workspace is paused' : 'This site is temporarily unavailable'}</h1>
        {isAdmin && (
          <p className="text-sm text-muted-foreground">
            Your trial or subscription is not active. Your information has been kept.
          </p>
        )}
        <div className="flex justify-center gap-2">
          {isAdmin
            ? <Button asChild><a href="/admin/plan-usage">Choose a level</a></Button>
            : <Button asChild variant="outline"><a href="/login">Sign in</a></Button>}
        </div>
      </div>
    </div>
  );
}

// These pages draw AdminShell, which shows the notice in its header.
const HAS_ADMIN_HEADER = /^\/admin(?!\/(login|setup-password|onboarding))(\/|$)/i;

/** Trial days left, or a failed payment; floats unless given its own classes. */
export function BillingNotice({ billing, className = 'fixed bottom-3 left-3 z-50 shadow-md', ...rest }) {
  const text = billing.state === 'trial' ? `Trial: ${billing.daysLeft} day${billing.daysLeft === 1 ? '' : 's'} left`
    : billing.state === 'grace' ? 'A payment failed' : null;
  if (!text) return null;
  return (
    <a
      href="/admin/plan-usage"
      className={`whitespace-nowrap rounded-full border bg-card px-4 py-2 text-sm hover-elevate ${className}`}
      data-testid="link-billing-notice"
      {...rest}
    >
      {text}
    </a>
  );
}

/** On phones the floating notice would cover the portal footer, so the footer holds it instead. */
export function FooterBillingNotice() {
  const { isAdmin, billing } = usePackageAccess();
  if (!isAdmin || !billing) return null;
  return <div data-billing-slot className="mb-2 md:hidden"><BillingNotice billing={billing} className="inline-block !py-1" data-testid="link-billing-notice-footer" /></div>;
}

/** Replaces a screen that is outside the organisation's package. */
export default function PackageScreenGate({ children }) {
  const { pathname } = useLocation();
  const { isLocked, isAdmin, paused, billing } = usePackageAccess();
  if (paused && !OPEN_WHILE_PAUSED.test(pathname)) return <Paused isAdmin={isAdmin} />;
  const feature = isLocked(pathname);
  if (!feature) {
    return (
      <>
        {children}
        {isAdmin && billing && !HAS_ADMIN_HEADER.test(pathname) && <BillingNotice billing={billing} data-billing-floating />}
      </>
    );
  }
  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-background" data-testid="panel-package-locked">
      <div className="max-w-md text-center space-y-3">
        <Lock className="w-8 h-8 mx-auto text-muted-foreground" />
        <h1 className="text-xl font-semibold">
          {isAdmin ? `${featureName(feature)} is not in your package` : 'This page is not available'}
        </h1>
        {isAdmin && (
          <p className="text-sm text-muted-foreground">
            Upgrade your package to use it again. Your existing information has been kept.
          </p>
        )}
        <div className="flex justify-center gap-2">
          {isAdmin && <Button asChild><a href="/admin/plan-usage">See upgrade options</a></Button>}
          <Button asChild variant="outline"><a href="/">Go to home page</a></Button>
        </div>
      </div>
    </div>
  );
}
