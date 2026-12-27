import { SampleMark } from "@/components/common/useSampleRecords";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

export function EngagementMemberHeading({ field, label, sort, onSort }) {
  const active = sort.by === field;
  const Icon = active ? sort.direction === "asc" ? ArrowUp : ArrowDown : ArrowUpDown;
  return <th className="px-5 py-3 font-semibold" scope="col" aria-sort={active ? sort.direction === "asc" ? "ascending" : "descending" : "none"}>
    <button type="button" onClick={() => onSort(field)}
      aria-label={`Sort ${label} ${active && sort.direction === "asc" ? "descending" : "ascending"}`}
      className="flex items-center gap-2 text-left hover:text-teal-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-800">
      {label}<Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    </button>
  </th>;
}

export function EngagementGroupSections({ groups }) {
  return <div className="divide-y divide-slate-200">
    {groups.map(group => <section key={group.id} className="px-5 py-4" aria-label={`${group.title} group members`}>
      <h4 className="font-semibold text-slate-900">
        {group.href ? <a href={group.href} target="_blank" rel="noreferrer" className="text-teal-800 underline decoration-teal-300 underline-offset-2">
          {group.title}<span className="sr-only"> (opens in a new tab)</span>
        </a> : group.title}
      </h4>
      <ul className="mt-3 space-y-2 text-sm">
        {(group.members || []).map(member => <li key={member.id} className="flex flex-col gap-1 rounded-md bg-slate-50 px-3 py-2 sm:flex-row sm:justify-between sm:gap-4">
          <span className="font-medium text-slate-800">{member.name}<SampleMark id={member.id} /></span>
          <span className="text-slate-600">{member.detail || "Participant"}</span>
        </li>)}
      </ul>
    </section>)}
  </div>;
}
