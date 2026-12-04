import { useEffect, useState } from "react";

/** Deliberately ephemeral, scoped immediately to the current board route. */
export function useProjectCompletedSections(boardId) {
  const [state, setState] = useState(() => ({ boardId, expanded: new Set() }));
  useEffect(() => {
    setState(current => current.boardId === boardId ? current : { boardId, expanded: new Set() });
  }, [boardId]);
  return {
    isExpanded: listId => state.boardId === boardId && state.expanded.has(String(listId)),
    toggle: listId => setState(current => {
      const expanded = new Set(current.boardId === boardId ? current.expanded : []);
      const id = String(listId);
      if (expanded.has(id)) expanded.delete(id);
      else expanded.add(id);
      return { boardId, expanded };
    }),
  };
}
