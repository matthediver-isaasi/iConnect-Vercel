import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Lock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { usePackageAccess } from '@/hooks/usePackageAccess';
import { accessState, buildFeatureGroups, setGroup, setPermission, HUB_PAGES } from '@/lib/roleFeatureGroups';

const STATE = {
  full: { label: 'Full', badge: 'bg-green-50 text-green-700 border-green-200', on: '[&[data-state=checked]]:bg-green-500' },
  partial: { label: 'Partial', badge: 'bg-warning/10 text-warning border-warning/30', on: '[&[data-state=checked]]:bg-warning' },
  blocked: { label: 'Blocked', badge: 'bg-red-50 text-red-700 border-red-200', on: '' },
};
const KINDS = [
  { key: 'use', label: 'Use', help: 'Members and public' },
  { key: 'manage', label: 'Manage', help: 'Staff' },
];

/** Access control for a role, grouped by package feature. */
export default function FeaturePermissions({ excluded, accessMap, visibleAccessMap, onChange }) {
  const { lacks, levelFor } = usePackageAccess();
  const [open, setOpen] = useState({});
  const [showLocked, setShowLocked] = useState(false);
  const groups = useMemo(() => buildFeatureGroups(visibleAccessMap), [visibleAccessMap]);
  const included = groups.filter((group) => !lacks(group.key));
  const locked = groups.filter((group) => lacks(group.key));

  return (
    <div className="space-y-2 border rounded-lg p-3 bg-muted/30">
      {included.map((group) => (
        <div key={group.key} className="border rounded-lg bg-background overflow-hidden" data-testid={`panel-feature-${group.key}`}>
          <div className="flex flex-wrap items-center gap-3 p-3">
            <button
              type="button"
              className="flex flex-1 min-w-48 items-center gap-2 text-left rounded hover-elevate p-1"
              aria-expanded={!!open[group.key]}
              onClick={() => setOpen((state) => ({ ...state, [group.key]: !state[group.key] }))}
              data-testid={`button-expand-feature-${group.key}`}
            >
              {open[group.key] ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              <span className="font-medium">{group.name}</span>
            </button>
            {KINDS.filter((kind) => group[kind.key].length).map((kind) => {
              const state = accessState(excluded, group[kind.key].map((row) => row.id), accessMap);
              return (
                <div key={kind.key} className="flex items-center gap-2">
                  <span className="text-sm">{kind.label}</span>
                  <Badge variant="outline" className={`text-xs ${STATE[state].badge}`}>{STATE[state].label}</Badge>
                  <Switch
                    checked={state !== 'blocked'}
                    // A partly allowed group switches on first, never silently off.
                    onCheckedChange={() => onChange(setGroup(excluded, group[kind.key], state !== 'full', accessMap))}
                    className={STATE[state].on}
                    aria-label={`${kind.label} ${group.name}`}
                    data-testid={`switch-${kind.key}-${group.key}`}
                  />
                </div>
              );
            })}
          </div>

          {open[group.key] && (
            <div className="border-t p-3 space-y-3">
              {KINDS.filter((kind) => group[kind.key].length).map((kind) => (
                <div key={kind.key}>
                  <p className="text-xs font-semibold text-muted-foreground uppercase">{kind.label} · {kind.help}</p>
                  {group[kind.key].map((row) => {
                    const allowed = accessState(excluded, [row.id], accessMap) === 'full';
                    const nested = group[kind.key].some((other) => other.id === row.parentId);
                    return (
                      <div key={row.id} className={`flex items-center gap-2 py-1.5 ${nested ? 'pl-6' : ''}`}>
                        <div className="flex-1 min-w-0">
                          <span className="text-sm">{row.label}</span>
                          {!nested && row.parentLabel && <span className="text-xs text-muted-foreground"> · on {row.parentLabel}</span>}
                          {HUB_PAGES.has(row.id) && (
                            <p className="text-xs text-muted-foreground">Shared by several features, so the {kind.label} switch above leaves it on.</p>
                          )}
                          {row.alsoControls.length > 0 && (
                            <p className="text-xs text-muted-foreground">Turning this off also blocks: {row.alsoControls.join(', ')}</p>
                          )}
                        </div>
                        <Switch
                          checked={allowed}
                          onCheckedChange={(checked) => onChange(setPermission(excluded, row.id, checked, accessMap))}
                          className={`scale-90 ${allowed ? STATE.full.on : ''}`}
                          aria-label={row.label}
                          data-testid={`switch-permission-${row.id}`}
                        />
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}

      {locked.length > 0 && (
        <div className="border border-dashed rounded-lg bg-background">
          <button
            type="button"
            className="flex w-full items-center gap-2 p-3 text-left rounded-lg hover-elevate"
            aria-expanded={showLocked}
            onClick={() => setShowLocked((value) => !value)}
            data-testid="button-locked-features"
          >
            {showLocked ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            <Lock className="w-4 h-4 text-muted-foreground" />
            <span className="font-medium">Not in your package ({locked.length})</span>
          </button>
          {showLocked && (
            <ul className="border-t p-3 space-y-1">
              {locked.map((group) => (
                <li key={group.key} className="flex justify-between gap-3 text-sm" data-testid={`text-locked-${group.key}`}>
                  <span>{group.name}</span>
                  <span className="text-muted-foreground">
                    {levelFor(group.key) ? `Included in ${levelFor(group.key)}` : 'Available as an add-on'}
                  </span>
                </li>
              ))}
              <li className="pt-2 text-sm">
                <a href="/admin/plan-usage" className="text-primary underline" data-testid="link-upgrade-options">See upgrade options</a>
              </li>
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
