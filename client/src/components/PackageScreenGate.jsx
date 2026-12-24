import { useLocation } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePackageAccess } from '@/hooks/usePackageAccess';
import { featureName } from '@shared/packageAccess.js';

/** Replaces a screen that is outside the organisation's package. */
export default function PackageScreenGate({ children }) {
  const { pathname } = useLocation();
  const { isLocked, isAdmin } = usePackageAccess();
  const feature = isLocked(pathname);
  if (!feature) return children;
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
