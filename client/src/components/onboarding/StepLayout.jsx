/** The shared shape of every setup step: heading, choices, and a panel showing what they add up to. */
export default function StepLayout({ title, intro, aside, children }) {
  const Icon = aside.icon;
  return (
    <div>
      <h1 className="text-3xl md:text-4xl font-bold tracking-tight" data-testid="text-step-title">{title}</h1>
      <p className="mt-3 max-w-2xl text-muted-foreground">{intro}</p>
      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
        <div className="min-w-0">{children}</div>
        <aside className="overflow-hidden rounded-xl border bg-card lg:sticky lg:top-4" data-testid="panel-step-summary">
          <div className="border-b bg-primary/5 p-4">
            <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-lg border bg-card">
              <Icon className="h-5 w-5 text-primary" />
            </div>
            <h2 className="text-xl font-bold">{aside.title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{aside.text}</p>
          </div>
          <div className="p-4" aria-live="polite">{aside.body}</div>
        </aside>
      </div>
    </div>
  );
}

/** A whole card that selects one radio option. */
export function ChoiceCard({ id, checked, icon: Icon, label, text, radio }) {
  return (
    <label
      htmlFor={id}
      className={`flex h-full cursor-pointer items-start gap-3 rounded-xl border p-4 ${
        checked ? "border-primary bg-primary/5" : "bg-card hover-elevate"
      }`}
    >
      {Icon && (
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${checked ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>
          <Icon className="h-5 w-5" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={`block font-semibold leading-snug ${checked ? "text-primary" : ""}`}>{label}</span>
        {text && <span className="mt-1 block text-sm text-muted-foreground">{text}</span>}
      </span>
      {radio}
    </label>
  );
}

export function PanelNote({ icon: Icon, children }) {
  return (
    <p className="mt-4 flex gap-2 border-t pt-3 text-xs text-muted-foreground">
      <Icon className="h-4 w-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
