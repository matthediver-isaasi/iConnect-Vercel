import CompletedTasksDisclosure from "./CompletedTasksDisclosure";

/** Both sections share the exact same card renderer and contiguous DnD indices. */
export default function ProjectListCardSections({
  sections, expanded, onToggle, hideCompleted, list, boardId, dragging, renderCard,
}) {
  const controlsId = `completed-cards-${boardId}-${list.id}`;
  return <>
    {sections.open.map(renderCard)}
    {!hideCompleted && <>
      <CompletedTasksDisclosure expanded={expanded} count={sections.completed.length}
        onToggle={onToggle} controlsId={controlsId} listName={list.name} disabled={dragging} />
      <div id={controlsId}>
        {expanded && sections.completed.map((card, index) => renderCard(card, sections.open.length + index))}
      </div>
    </>}
  </>;
}
