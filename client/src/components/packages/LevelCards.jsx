import { Check } from "lucide-react";

const limitText = ({ key, label, value }) => {
  const name = key === "storage_mb" ? "MB storage" : label.toLowerCase();
  return value === null ? `Unlimited ${key === "storage_mb" ? "storage" : name}` : `${value.toLocaleString()} ${name}`;
};

/**
 * The levels side by side, lowest first. Each lists what it adds to the one
 * before it in `levels`. No prices: billing is not set up.
 */
export default function LevelCards({ levels, allLevels = levels, renderAction }) {
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {levels.map((level) => {
        const previous = allLevels[allLevels.findIndex((item) => item.code === level.code) - 1];
        const has = new Set(previous?.features.map((f) => f.key));
        const added = level.features.filter((f) => !has.has(f.key));
        return (
          <div key={level.code} className="flex flex-col gap-3 rounded-md border bg-card p-4" data-testid={`card-level-${level.code}`}>
            <h3 className="font-semibold">{level.name}</h3>
            <ul className="text-sm text-muted-foreground">
              {level.limits.map((limit) => <li key={limit.key}>{limitText(limit)}</li>)}
            </ul>
            <div className="text-sm">
              {previous && <p className="font-medium mb-1">Everything in {previous.name}, plus:</p>}
              <ul className="space-y-1">
                {added.map((feature) => (
                  <li key={feature.key} className="flex items-start gap-2">
                    <Check className="w-4 h-4 mt-0.5 shrink-0 text-primary" />
                    <span>{feature.name}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-auto">{renderAction(level)}</div>
          </div>
        );
      })}
    </div>
  );
}
