import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { YM_BANNER, YM_PATH } from "@shared/ymMigration.js";

// The "moving from YourMembership?" banner, shared by the sales and Solutions pages.
export default function YmBanner({ headingId, testId }) {
  return (
    <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 rounded-xl bg-[#25182e] p-6 text-white">
      <div>
        <h2 id={headingId} className="text-xl font-bold">{YM_BANNER.heading}</h2>
        <p className="mt-1 text-sm text-white/75">{YM_BANNER.text}</p>
      </div>
      <Button asChild>
        <a href={YM_PATH} data-testid={testId}>{YM_BANNER.button} <ArrowRight className="ml-2 h-4 w-4" /></a>
      </Button>
    </div>
  );
}
