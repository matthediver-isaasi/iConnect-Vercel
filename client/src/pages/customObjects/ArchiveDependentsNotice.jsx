import React from "react";
import { CircleAlert } from "lucide-react";

import { archiveDependentsBlocked } from "./archiveDependents";

export { archiveCascadeBody, archiveDependentsBlocked, archiveDependentsFromError } from "./archiveDependents";

const groupNoun = (group) => (group.count === 1 ? group.singular_label : group.plural_label);

function GroupLine({ group }) {
  const names = (group.examples || []).map((example) => example.label).filter(Boolean);
  return (
    <li>
      <span className="font-medium text-slate-900">{group.count} {groupNoun(group)}</span>
      {names.length > 0 && <span className="text-slate-600">: {names.join(", ")}{group.count > names.length ? ", …" : ""}</span>}
    </li>
  );
}

export function ArchiveDependentsNotice({ details }) {
  if (!details) return null;
  const blocked = archiveDependentsBlocked(details);
  if (blocked) {
    return (
      <div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">
        <p className="flex items-center gap-2 font-medium"><CircleAlert className="h-4 w-4" />This record cannot be archived. Nothing was archived.</p>
        <p className="mt-2">Other records require it and cannot be archived with it:</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {details.blockers.map((blocker, index) => (
            <li key={`${blocker.type}-${blocker.object_id || blocker.kind}-${index}`}>
              <span className="font-medium">{blocker.count} {groupNoun(blocker)}</span>
              {blocker.examples?.length > 0 && <span>: {blocker.examples.map((example) => example.label).join(", ")}{blocker.count > blocker.examples.length ? ", …" : ""}</span>}
              <span> — {blocker.type === "permission" ? "you do not have permission to archive these" : "core records cannot be archived automatically"}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2">Remove or move these links first, or ask an administrator.</p>
      </div>
    );
  }
  return (
    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="status">
      {details.stale && <p className="mb-2 font-medium">The dependent records changed since you last reviewed them. Review the updated list.</p>}
      {details.total > 0 ? (
        <>
          <p className="font-medium">{details.total} dependent {details.total === 1 ? "record requires" : "records require"} this record and will also be archived:</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {details.groups.map((group) => <GroupLine key={group.object_id} group={group} />)}
          </ul>
          <p className="mt-2 text-amber-800">Their history is retained and each is marked as archived because its parent was archived. Records that still have another required link keep it; only their link to this record is retired.</p>
        </>
      ) : <p>No other records now need to be archived with this one.</p>}
    </div>
  );
}
