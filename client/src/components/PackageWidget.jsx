import { Lock } from 'lucide-react';
import { usePackageAccess } from '@/hooks/usePackageAccess';
import { featureName } from '@shared/packageAccess.js';

/**
 * A website widget showing another feature's content. Without that feature
 * visitors see nothing and editors see a notice; the saved widget is untouched.
 */
export default function PackageWidget({ feature, children }) {
  const { lacks, isAdmin } = usePackageAccess();
  if (!feature || !lacks(feature)) return children;
  if (!isAdmin) return null;
  return (
    <div className="flex h-full w-full items-center justify-center gap-2 rounded border border-dashed p-4 text-center text-sm text-muted-foreground" data-testid="panel-package-widget-locked">
      <Lock className="h-4 w-4 shrink-0" />
      <span>{featureName(feature)} is not in your package, so visitors do not see this. Upgrade to show it again.</span>
    </div>
  );
}
