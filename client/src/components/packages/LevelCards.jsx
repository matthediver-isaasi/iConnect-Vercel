import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";

const limitText = ({ key, label, value }) => {
  const name = key === "storage_mb" ? "MB storage" : label.toLowerCase();
  return value === null ? `Unlimited ${key === "storage_mb" ? "storage" : name}` : `${value.toLocaleString()} ${name}`;
};

export function money(minor, currency) {
  return new Intl.NumberFormat("en-GB", {
    style: "currency", currency: currency.toUpperCase(), minimumFractionDigits: minor % 100 ? 2 : 0,
  }).format(minor / 100);
}

export function IntervalToggle({ interval, onChange, discount }) {
  return (
    <div className="flex justify-center gap-2" role="group" aria-label="How often to pay">
      {[["month", "Monthly"], ["year", discount ? `Annual (save ${discount}%)` : "Annual"]].map(([value, label]) => (
        <Button key={value} type="button" size="sm" variant={interval === value ? "default" : "outline"}
          aria-pressed={interval === value} onClick={() => onChange(value)} data-testid={`button-interval-${value}`}>
          {label}
        </Button>
      ))}
    </div>
  );
}

/**
 * The levels side by side, lowest first. Each lists what it adds to the one
 * before it in `levels`. Prices show only when a `currency` is given.
 */
export default function LevelCards({ levels, allLevels = levels, renderAction, currency, interval = "month" }) {
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {levels.map((level) => {
        const previous = allLevels[allLevels.findIndex((item) => item.code === level.code) - 1];
        const has = new Set(previous?.features.map((f) => f.key));
        const added = level.features.filter((f) => !has.has(f.key));
        return (
          <div key={level.code} className="flex flex-col gap-3 rounded-md border bg-card p-4" data-testid={`card-level-${level.code}`}>
            <h3 className="font-semibold">{level.name}</h3>
            {currency && level.prices?.[interval] && (
              <p data-testid={`text-price-${level.code}`}>
                <span className="text-2xl font-semibold">{money(level.prices[interval], currency)}</span>
                <span className="text-sm text-muted-foreground"> per {interval} + tax</span>
              </p>
            )}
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
            {renderAction && <div className="mt-auto">{renderAction(level)}</div>}
          </div>
        );
      })}
    </div>
  );
}
