import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trackSalesEvent } from "@/lib/salesEvents";

/** Every trial button goes to the same signup; `placement` says which was used. */
export function TrialCta({ placement, className = "", variant }) {
  return (
    <Button asChild size="lg" variant={variant} className={className}>
      <Link to="/signup" data-testid={`link-trial-${placement}`} onClick={() => trackSalesEvent("trial_cta_click", { placement })}>
        Start your free trial <ArrowRight className="ml-2 h-4 w-4" />
      </Link>
    </Button>
  );
}

export function scrollToSection(id) {
  const element = document.getElementById(id);
  if (!element) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
  element.focus({ preventScroll: true });
}

/** A link to a section of this page. */
export function SectionLink({ to, children, className, onNavigate, testId }) {
  return (
    <a href={`#${to}`} className={className} data-testid={testId}
      onClick={(event) => {
        event.preventDefault();
        onNavigate?.();
        // Once the phone menu has closed, or the section lands a menu's height too high.
        requestAnimationFrame(() => scrollToSection(to));
      }}>
      {children}
    </a>
  );
}
