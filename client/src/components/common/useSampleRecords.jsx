import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import SampleBadge, { withSample } from "@/components/common/SampleBadge";

const SAMPLE_ENTITIES = ["Member", "Organization", "Event", "Resource", "BlogPost"];
const NO_IDS = new Set();

// A label is not worth failing a page over, so lookup errors leave rows as-is.
async function loadSampleIds() {
  const lists = await Promise.all(SAMPLE_ENTITIES.map(async (name) => {
    try {
      return await base44.entities[name].filter({ is_sample: true });
    } catch {
      return [];
    }
  }));
  return new Set(lists.flat().filter((row) => row?.is_sample === true).map((row) => row.id));
}

/**
 * For admin reports and pickers whose rows carry a record id but not is_sample.
 * Record ids are UUIDs, so one set serves all the seeded tables.
 * Signed-in surfaces only: pass enabled=false wherever a guest could mount it.
 */
export function useSampleRecords(enabled = true) {
  const { data = NO_IDS } = useQuery({
    queryKey: ["sample-record-ids"],
    queryFn: loadSampleIds,
    enabled,
    staleTime: 60_000,
    retry: false,
  });
  const isSample = useCallback((id) => Boolean(id) && data.has(id), [data]);
  const sampleLabel = useCallback(
    (label, id) => withSample(label, { is_sample: isSample(id) }),
    [isSample],
  );
  return { isSample, sampleLabel };
}

/** <SampleBadge> for a row known only by its id. */
export function SampleMark({ id, className }) {
  const { isSample } = useSampleRecords();
  return <SampleBadge record={{ is_sample: isSample(id) }} className={className} />;
}
