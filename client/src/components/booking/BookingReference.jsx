import React from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

export default function BookingReference({ value }) {
  if (value == null || String(value).trim() === "") return null;

  return (
    <Collapsible className="min-w-0 max-w-full text-xs text-slate-600">
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="group h-auto min-h-8 px-1 py-1 text-xs font-medium focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2"
        >
          Booking Reference
          <ChevronDown aria-hidden="true" className="transition-transform group-data-[state=open]:rotate-180" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="max-w-full">
        <div className="select-text whitespace-pre-wrap [overflow-wrap:anywhere] px-1 pb-1 font-mono text-slate-900">
          {value}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
