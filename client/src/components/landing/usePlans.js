import { useEffect, useState } from "react";

/** Plans, prices and published offers, as set in platform admin. */
export function usePlans() {
  const [plans, setPlans] = useState({ loaded: false, levels: [], billing: null, partnership: null, bespoke: null });
  useEffect(() => {
    fetch("/api/public/package-levels")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((json) => setPlans({ loaded: true, levels: json?.levels || [], billing: json?.billing || null, partnership: json?.launchPartnership || null, bespoke: json?.bespoke || null }));
  }, []);
  return plans;
}
