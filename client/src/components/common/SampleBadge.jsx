import { Badge } from "@/components/ui/badge";

/** Marks example records seeded during onboarding. */
export default function SampleBadge({ record, className = "" }) {
  if (record?.is_sample !== true) return null;
  return <Badge variant="secondary" className={`ml-2 align-middle ${className}`} data-testid="badge-sample">Sample</Badge>;
}

/** For places that can only show text, such as native <option> labels. */
export function withSample(label, record) {
  return record?.is_sample === true ? `${label} (Sample)` : label;
}
