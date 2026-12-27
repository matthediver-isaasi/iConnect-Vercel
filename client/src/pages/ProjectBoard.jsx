import { SampleMark } from "@/components/common/useSampleRecords";
import React, { useState, useEffect, useCallback, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { DragDropContext, Droppable, Draggable } from "@hello-pangea/dnd";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { 
  Plus, MoreHorizontal, Loader2, ArrowLeft, Trash2, Settings,
  AlertCircle, X, Check, GripVertical
} from "lucide-react";
import CardDetailModal from "@/components/sales/ProjectCardDetailModal";
import ProjectBoardInbox from "@/components/projects/ProjectBoardInbox";
import ProjectCardTileSummary from "@/components/projects/ProjectCardTileSummary";
import ProjectBoardCalendar from "@/components/projects/ProjectBoardCalendar";
import ProjectBoardFilters from "@/components/projects/ProjectBoardFilters";
import { useProjectBoardFilters } from "@/components/projects/useProjectBoardFilters";
import { completedCardSections, sectionInsertionPosition } from "@/components/projects/projectBoardFilters.mjs";
import { useProjectCompletedSections } from "@/components/projects/useProjectCompletedSections";
import ProjectListCardSections from "@/components/projects/ProjectListCardSections";
import { useBoardInboxSummary } from "@/components/projects/useBoardInbox";
import { useInboxCardDeepLink } from "@/components/projects/useInboxCardDeepLink";
import ProjectBoardOpportunityPanel from "@/components/sales/ProjectBoardOpportunityPanel";
import ProjectBoardTaskDeepLink from "@/components/sales/ProjectBoardTaskDeepLink";
import { toast } from "sonner";
import { createPageUrl } from "@/utils";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { useProjectBoardRealtime } from "@/hooks/useProjectBoardRealtime";
import { Link, useParams, useLocation } from "react-router-dom";
import { apiRequest } from "@/lib/queryClient";
import { publishCreatedProjectCard, publishProjectCardUpdate } from "@/lib/projectBoardCache";
import { useProjectListWrites } from "@/components/projects/useProjectListWrites";
import ProjectListColour from "@/components/projects/ProjectListColour";
import { useProjectCardCompletion } from "@/components/projects/useProjectCardCompletion";
import { listAppearance } from "../../../shared/projectListAppearance.mjs";

const PRIORITY_COLORS = {
  none: 'bg-muted',
  low: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
  medium: 'bg-warning/10 text-warning dark:bg-warning/20 dark:text-warning',
  high: 'bg-warning/10 text-warning dark:bg-warning/20 dark:text-warning',
  urgent: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'
};

export default function ProjectBoardPage() {
  const { id: boardId } = useParams();
  const currentBoardId = useRef(boardId);
  currentBoardId.current = boardId;
  const location = useLocation();
  const { isFeatureExcluded, isAccessReady } = useMemberAccess();
  const [accessChecked, setAccessChecked] = useState(false);
  const [addingListId, setAddingListId] = useState(null);
  const [newListName, setNewListName] = useState('');
  const [showAddList, setShowAddList] = useState(false);
  const [addingCardToList, setAddingCardToList] = useState(null);
  const [newCardTitle, setNewCardTitle] = useState('');
  const [selectedCard, setSelectedCard] = useState(null);
  const [showCardDetail, setShowCardDetail] = useState(false);
  const [editingCardTitle, setEditingCardTitle] = useState(false);
  const [editingListId, setEditingListId] = useState(null);
  const [editingListName, setEditingListName] = useState('');
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [boardView, setBoardView] = useState('board');
  const completedSections = useProjectCompletedSections(boardId);
  const [dragging, setDragging] = useState(false);

  const queryClient = useQueryClient();
  const completion = useProjectCardCompletion();
  useEffect(() => {
    setSelectedCard(null);
    setShowCardDetail(false);
  }, [boardId]);

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('projects.board-view')) {
        window.location.href = createPageUrl('ProjectBoards');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  const { data: boardData, isLoading, error } = useQuery({
    queryKey: ['project-board', boardId],
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/projects/boards/${boardId}`, {
        credentials: 'include',
        signal,
      });
      if (!response.ok) {
        if (response.status === 403) throw new Error('Not authorized to view this board');
        throw new Error('Failed to load board');
      }
      return response.json();
    },
    enabled: accessChecked && !!boardId,
    // Realtime delivery can be unavailable (offline/reconnecting or an unpublished
    // table). Keep other users' saved list changes visible without a manual reload.
    refetchInterval: 15000,
  });

  useProjectBoardRealtime(boardId);
  useEffect(() => {
    setSelectedCard(current => current
      ? boardData?.cards?.find(item => item.id === current.id) || current : current);
  }, [boardData?.cards]);
  const listWrites = useProjectListWrites(boardId, boardData);
  const boardFilters = useProjectBoardFilters(boardId, boardData, accessChecked && !error && Boolean(boardData?.board));
  const inboxSummary = useBoardInboxSummary(boardId, accessChecked && !error && Boolean(boardData?.board));
  const unreadCardIds = new Set(inboxSummary.data?.unreadCardIds || []);
  const cardDeepLink = useInboxCardDeepLink({
    boardId,
    search: location.search,
    ready: accessChecked && !isFeatureExcluded('projects.board-view') && String(boardData?.board?.id) === String(boardId) && !error && !isLoading,
    onOpenCard: (card) => {
      setSelectedCard(card);
      setShowCardDetail(true);
    },
  });

  const createListMutation = useMutation({
    mutationFn: async (name) => {
      const response = await apiRequest('POST', `/api/projects/boards/${boardId}/lists`, { name });
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project-board', boardId] });
      setNewListName('');
      setShowAddList(false);
      toast.success('List created');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to create list');
    }
  });

  const updateListMutation = useMutation({
    mutationFn: async ({ listId, data }) => {
      const response = await apiRequest('PATCH', `/api/projects/lists/${listId}`, data);
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project-board', boardId] });
      setEditingListId(null);
    },
    onError: error => toast.error(error.message || 'Failed to rename list'),
  });

  const deleteListMutation = useMutation({
    mutationFn: async (listId) => {
      const response = await apiRequest('DELETE', `/api/projects/lists/${listId}`);
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project-board', boardId] });
      toast.success('List deleted');
    }
  });

  const createCardMutation = useMutation({
    mutationFn: async ({ list_id, title, due_date }) => {
      const response = await apiRequest('POST', '/api/projects/cards', {
        list_id, title, ...(due_date !== undefined ? { due_date } : {}),
      });
      return response;
    },
    onSuccess: async (data, variables) => {
      await publishCreatedProjectCard(queryClient, variables.boardId, data.card);
      if (currentBoardId.current === variables.boardId) {
        setNewCardTitle('');
        setAddingCardToList(null);
      }
      toast.success('Card created');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to create card');
    }
  });

  const moveCardMutation = useMutation({
    mutationFn: async ({ cardId, list_id, position }) => {
      const response = await apiRequest('POST', `/api/projects/cards/${cardId}/move`, { list_id, position });
      return response;
    },
    onMutate: async ({ cardId, list_id, position }) => {
      // Cancel any outgoing refetches to prevent overwriting optimistic update
      await queryClient.cancelQueries({ queryKey: ['project-board', boardId] });

      // Snapshot the previous value (deep clone to preserve for rollback)
      const previousData = queryClient.getQueryData(['project-board', boardId]);

      // Optimistically update the cache
      queryClient.setQueryData(['project-board', boardId], (old) => {
        if (!old?.cards) return old;

        // Deep clone all cards to avoid mutating cached data
        const cards = old.cards.map(c => ({ ...c }));
        const movedCard = cards.find(c => c.id === cardId);
        if (!movedCard) return old;

        const sourceListId = movedCard.list_id;
        const destListId = list_id;

        // Get source and destination lists (excluding the moved card for now)
        const sourceCards = cards
          .filter(c => c.list_id === sourceListId && c.id !== cardId)
          .sort((a, b) => a.position - b.position);

        const destCards = sourceListId === destListId
          ? sourceCards // Same list - work with the filtered source
          : cards
              .filter(c => c.list_id === destListId)
              .sort((a, b) => a.position - b.position);

        // Update moved card's list_id
        movedCard.list_id = destListId;

        // Insert at new position
        if (sourceListId === destListId) {
          // Same list: insert at new position
          sourceCards.splice(position, 0, movedCard);
          // Update positions
          sourceCards.forEach((c, idx) => { c.position = idx; });
        } else {
          // Different lists: update source positions, insert in dest
          sourceCards.forEach((c, idx) => { c.position = idx; });
          destCards.splice(position, 0, movedCard);
          destCards.forEach((c, idx) => { c.position = idx; });
        }

        // Build the new cards array from all lists
        const otherCards = cards.filter(c => 
          c.list_id !== sourceListId && c.list_id !== destListId
        );
        
        const newCards = sourceListId === destListId
          ? [...otherCards, ...sourceCards]
          : [...otherCards, ...sourceCards, ...destCards];

        return { ...old, cards: newCards };
      });

      // Return context with previous data for rollback
      return { previousData };
    },
    onError: (err, variables, context) => {
      // Rollback to previous data on error
      if (context?.previousData) {
        queryClient.setQueryData(['project-board', boardId], old => old
          ? { ...old, cards: context.previousData.cards } : old);
      }
      toast.error('Failed to move card');
    },
    onSettled: () => {
      // Refetch to ensure server and client are in sync
      queryClient.invalidateQueries({ queryKey: ['project-board', boardId] });
    }
  });

  const updateCardMutation = useMutation({
    mutationFn: async ({ cardId, data }) => {
      const response = await apiRequest('PATCH', `/api/projects/cards/${cardId}`, data);
      return response;
    },
    onSuccess: async (data, variables) => {
      await publishProjectCardUpdate(queryClient, variables.cardId, data.card);
      setSelectedCard(current => current?.id === variables.cardId ? { ...current, ...data.card } : current);
    }
  });

  const deleteCardMutation = useMutation({
    mutationFn: async (cardId) => {
      const response = await apiRequest('DELETE', `/api/projects/cards/${cardId}`);
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project-board', boardId] });
      setShowCardDetail(false);
      setSelectedCard(null);
      toast.success('Card deleted');
    }
  });

  const handleDragEnd = useCallback((result) => {
    setDragging(false);
    const { destination, source, draggableId, type } = result;

    if (!destination) return;
    if (destination.droppableId === source.droppableId && destination.index === source.index) return;
    if (boardData?.board?.user_role === 'viewer') return;
    if (type === 'list') {
      listWrites.reorder(source.index, destination.index);
      return;
    }

    if (type === 'card') {
      const movedCard = boardData?.cards?.find(card => String(card.id) === String(draggableId));
      if (!movedCard) return;
      moveCardMutation.mutate({
        cardId: draggableId,
        list_id: destination.droppableId,
        position: sectionInsertionPosition(
          boardFilters.cardsByList.get(String(destination.droppableId)) || [],
          completedCardSections(
            boardFilters.filteredByList.get(String(destination.droppableId)) || [],
            completedSections.isExpanded(destination.droppableId) && !boardFilters.filters.hideCompleted,
          ).rendered,
          movedCard, destination.index,
        )
      });
    }
  }, [moveCardMutation, boardFilters.cardsByList, boardFilters.filteredByList, boardFilters.filters.hideCompleted,
    completedSections, listWrites, boardData?.cards, boardData?.board?.user_role]);

  const handleCreateList = () => {
    if (!newListName.trim()) return;
    createListMutation.mutate(newListName);
  };

  const handleCreateCard = (listId) => {
    if (!newCardTitle.trim()) return;
    createCardMutation.mutate({ boardId, list_id: listId, title: newCardTitle });
  };

  const openCardDetail = async (card) => {
    cardDeepLink.cancel();
    setSelectedCard(card);
    setShowCardDetail(true);
  };

  const getCardsByList = (listId) => {
    return boardFilters.filteredByList.get(String(listId)) || [];
  };

  const getLabelById = (labelId) => {
    return boardData?.labels?.find(l => l.id === labelId);
  };

  const getMemberById = (identityId) => {
    return boardData?.members?.find(m => m.identity_id === identityId);
  };

  if (!accessChecked || isLoading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-screen gap-4">
        <AlertCircle className="w-12 h-12 text-destructive" />
        <p className="text-lg">{error.message}</p>
        <Link to={createPageUrl('ProjectBoards')}>
          <Button variant="outline">
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Boards
          </Button>
        </Link>
      </div>
    );
  }

  const board = boardData?.board;
  const lists = listWrites.lists;
  const canManage = ['owner', 'admin'].includes(board?.user_role);
  const canEdit = board?.user_role !== 'viewer';
  const canAssign = canEdit && !isFeatureExcluded('projects.board-view.assign-cards');
  const canManageLabels = canManage && canEdit && !isFeatureExcluded('projects.board-view.manage-labels');

  return (
    <div className="flex min-h-[100dvh] flex-col h-[100dvh]">
      <div
        className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-4"
        style={{ backgroundColor: `${board?.color}15` }}
      >
        <div className="flex items-center gap-3">
          <Link to={createPageUrl('ProjectBoards')}>
            <Button variant="ghost" size="icon" data-testid="button-back">
              <ArrowLeft className="w-5 h-5" />
            </Button>
          </Link>
          <div>
            <h1 className="text-xl font-bold" data-testid="text-board-name">{board?.name}</h1>
            {board?.description && (
              <p className="text-sm text-muted-foreground">{board.description}</p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="Board view" className="flex rounded-md border p-0.5">
            <Button size="sm" variant={boardView === 'board' ? 'secondary' : 'ghost'} aria-pressed={boardView === 'board'} onClick={() => setBoardView('board')}>Board</Button>
            <Button size="sm" variant={boardView === 'calendar' ? 'secondary' : 'ghost'} aria-pressed={boardView === 'calendar'} onClick={() => setBoardView('calendar')}>Calendar</Button>
          </div>
          <div className="flex -space-x-2">
            {boardData?.members?.slice(0, 5).map((member) => (
              <Avatar key={member.identity_id} className="w-8 h-8 border-2 border-background">
                <AvatarImage src={member.avatar_url} />
                <AvatarFallback className="text-xs">
                  {member.first_name?.[0]}{member.last_name?.[0]}
                </AvatarFallback>
              </Avatar>
            ))}
            {boardData?.members?.length > 5 && (
              <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center text-xs border-2 border-background">
                +{boardData.members.length - 5}
              </div>
            )}
          </div>
          {canManage && (
            <Button 
              variant="outline" 
              size="sm" 
              onClick={() => setShowSettingsModal(true)}
              data-testid="button-board-settings"
            >
              <Settings className="w-4 h-4 mr-2" />
              Settings
            </Button>
          )}
        </div>
      </div>

      <ProjectBoardOpportunityPanel boardId={boardId} />
      <ProjectBoardTaskDeepLink boardId={boardId} />
      {cardDeepLink.loading && <div role="status" className="border-b px-4 py-3 text-sm text-muted-foreground animate-pulse">Opening card…</div>}
      {cardDeepLink.error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 border-b px-4 py-3 text-sm">
          <AlertCircle className="h-4 w-4 text-destructive" />
          <span className="text-destructive">{cardDeepLink.error}</span>
          <Button variant="outline" size="sm" onClick={cardDeepLink.retry}>Try again</Button>
          <Button variant="ghost" size="sm" onClick={cardDeepLink.cancel}>Dismiss</Button>
        </div>
      )}

      <ProjectBoardFilters controller={boardFilters} labels={boardData?.labels || []}
        members={boardData?.members || []} viewerIdentityId={boardData?.viewerIdentityId}
        totalCount={boardData?.cards?.length || 0} />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <ProjectBoardInbox boardId={boardId} onOpenCard={openCardDetail} />
      <div className={`min-w-0 flex-1 overflow-y-auto ${boardView === 'board' ? 'hidden' : ''}`}>
        <ProjectBoardCalendar key={boardId} cards={boardFilters.filteredCards} labels={boardData?.labels || []}
          lists={lists} unreadCardIds={unreadCardIds} onOpenCard={openCardDetail}
          boardId={boardId} canEdit={canEdit && !isFeatureExcluded('projects.board-view.create-cards')}
          onCreateCard={createCardMutation.mutateAsync} />
      </div>
      <div className={`min-w-0 flex-1 overflow-auto ${boardView === 'calendar' ? 'hidden' : ''}`}>
        <div className="p-4">
          <DragDropContext onDragStart={() => setDragging(true)} onDragEnd={handleDragEnd}>
            <Droppable droppableId={`lists-${boardId}`} type="list" direction="horizontal">
            {(listDrop) => <div ref={listDrop.innerRef} {...listDrop.droppableProps} className="flex gap-4 items-start min-w-max">
              {lists.map((list, listIndex) => (
                <Draggable key={list.id} draggableId={`list-${list.id}`} index={listIndex}
                  disableInteractiveElementBlocking
                  isDragDisabled={!canEdit || listWrites.pending}>
                {(listDrag) => (
                <div
                  ref={listDrag.innerRef}
                  {...listDrag.draggableProps}
                  style={{ ...listDrag.draggableProps.style, ...listAppearance(list.color) }}
                  data-testid={`board-list-${list.id}`}
                  className="w-72 shrink-0 bg-muted/50 rounded-lg"
                >
                  <div className="p-3 flex items-center justify-between">
                    {canEdit && <button type="button" {...listDrag.dragHandleProps}
                      aria-label={`Move list ${list.name}`} className="mr-1 shrink-0 rounded p-1 focus-visible:outline"
                      disabled={listWrites.pending}><GripVertical className="h-4 w-4" /></button>}
                    {editingListId === list.id ? (
                      <div className="flex items-center gap-2 flex-1">
                        <Input
                          value={editingListName}
                          onChange={(e) => setEditingListName(e.target.value)}
                          className="h-8"
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              updateListMutation.mutate({ listId: list.id, data: { name: editingListName } });
                            } else if (e.key === 'Escape') {
                              setEditingListId(null);
                            }
                          }}
                        />
                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => {
                          updateListMutation.mutate({ listId: list.id, data: { name: editingListName } });
                        }}>
                          <Check className="w-4 h-4" />
                        </Button>
                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setEditingListId(null)}>
                          <X className="w-4 h-4" />
                        </Button>
                      </div>
                    ) : (
                      <>
                        <h3 
                           className="font-semibold cursor-pointer min-w-0 break-words"
                          onClick={() => {
                            if (canEdit) {
                              setEditingListId(list.id);
                              setEditingListName(list.name);
                            }
                          }}
                          data-testid={`text-list-name-${list.id}`}
                        >
                          {list.name}
                           <span className="ml-2 text-xs font-normal" data-testid={`list-count-${list.id}`}>
                             {boardFilters.active ? `${getCardsByList(list.id).length} / ` : ""}
                             {boardFilters.cardsByList.get(String(list.id))?.length || 0}
                           </span>
                        </h3>
                        {canEdit && <ProjectListColour list={list} disabled={listWrites.pending}
                          onChange={color => listWrites.color(list.id, color)} />}
                        {canEdit && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8">
                                <MoreHorizontal className="w-4 h-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => {
                                setEditingListId(list.id);
                                setEditingListName(list.name);
                              }}>
                                Rename List
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              {canManage && <DropdownMenuItem
                                className="text-destructive"
                                onClick={() => deleteListMutation.mutate(list.id)}
                              >
                                <Trash2 className="w-4 h-4 mr-2" />
                                Delete List
                              </DropdownMenuItem>}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </>
                    )}
                  </div>

                  <Droppable droppableId={list.id} type="card">
                    {(provided, snapshot) => (
                      <div
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        className={`px-2 pb-2 min-h-[50px] transition-colors ${
                          snapshot.isDraggingOver ? 'bg-muted/80' : ''
                        }`}
                      >
                        <ProjectListCardSections
                          sections={completedCardSections(getCardsByList(list.id))}
                          expanded={completedSections.isExpanded(list.id)}
                          onToggle={() => completedSections.toggle(list.id)}
                          hideCompleted={boardFilters.filters.hideCompleted}
                          list={list} boardId={boardId} dragging={dragging}
                          renderCard={(card, index) => (
                          <Draggable 
                            key={card.id} 
                            draggableId={card.id} 
                            index={index}
                            isDragDisabled={!canEdit}
                          >
                            {(provided, snapshot) => (
                              <div
                                ref={provided.innerRef}
                                {...provided.draggableProps}
                                {...provided.dragHandleProps}
                                className={`mb-2 ${snapshot.isDragging ? 'opacity-75' : ''}`}
                              >
                                <Card 
                                  className="cursor-pointer hover-elevate overflow-hidden"
                                  onClick={() => openCardDetail(card)}
                                  data-testid={`card-${card.id}`}
                                >
                                  {card.cover_image ? (
                                    <div className="relative h-32 w-full">
                                      <img 
                                        src={card.cover_image} 
                                        alt=""
                                        className="absolute inset-0 w-full h-full object-cover"
                                      />
                                    </div>
                                  ) : card.cover_color && (
                                    <div 
                                      className="h-8 rounded-t-md"
                                      style={{ backgroundColor: card.cover_color }}
                                    />
                                  )}
                                  <CardContent className="p-3">
                                    {card.project_card_label?.length > 0 && (
                                      <div className="flex flex-wrap gap-1 mb-2">
                                        {card.project_card_label.map((cl) => {
                                          const label = getLabelById(cl.label_id);
                                          if (!label) return null;
                                          return (
                                            <div
                                              key={cl.label_id}
                                              className="h-2 w-10 rounded-full"
                                              style={{ backgroundColor: label.color }}
                                              title={label.name}
                                            />
                                          );
                                        })}
                                      </div>
                                    )}
                                    <ProjectCardTileSummary card={card} hasUnreadMention={unreadCardIds.has(card.id)}
                                      completionPending={completion.pendingIds.has(card.id)}
                                      onToggleComplete={canEdit ? () => completion.toggle(card, canEdit) : undefined}>
                                      {card.priority && card.priority !== 'none' && (
                                        <Badge className={`text-xs ${PRIORITY_COLORS[card.priority]}`}>
                                          {card.priority}
                                        </Badge>
                                      )}
                                    </ProjectCardTileSummary>
                                    {card.project_card_assignee?.length > 0 && (
                                      <div className="flex items-center justify-between mt-2">
                                        <div className="flex -space-x-1">
                                          {card.project_card_assignee.slice(0, 3).map((a) => {
                                            const member = getMemberById(a.identity_id);
                                            return (
                                              <Avatar key={a.identity_id} className="w-6 h-6 border border-background">
                                                <AvatarImage src={member?.avatar_url} />
                                                <AvatarFallback className="text-[10px]">
                                                  {member?.first_name?.[0]}{member?.last_name?.[0]}
                                                </AvatarFallback>
                                              </Avatar>
                                            );
                                          })}
                                          {card.project_card_assignee.length > 3 && (
                                            <div className="w-6 h-6 rounded-full bg-muted flex items-center justify-center text-[10px]">
                                              +{card.project_card_assignee.length - 3}
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    )}
                                    {!card.cover_image && card.project_card_attachment?.some(a => a.file_type?.startsWith('image/')) && (
                                      <div className="mt-2 h-16 rounded overflow-hidden bg-muted">
                                        <img 
                                          src={card.project_card_attachment.find(a => a.file_type?.startsWith('image/'))?.url}
                                          alt=""
                                          className="w-full h-full object-cover"
                                        />
                                      </div>
                                    )}
                                  </CardContent>
                                </Card>
                              </div>
                            )}
                          </Draggable>
                        )} />
                        {provided.placeholder}

                        {addingCardToList === list.id ? (
                          <div className="space-y-2">
                            <Textarea
                              value={newCardTitle}
                              onChange={(e) => setNewCardTitle(e.target.value)}
                              placeholder="Enter a title for this card..."
                              className="min-h-[60px]"
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  handleCreateCard(list.id);
                                } else if (e.key === 'Escape') {
                                  setAddingCardToList(null);
                                  setNewCardTitle('');
                                }
                              }}
                            />
                            <div className="flex items-center gap-2">
                              <Button 
                                size="sm" 
                                onClick={() => handleCreateCard(list.id)}
                                disabled={createCardMutation.isPending}
                              >
                                {createCardMutation.isPending ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  'Add Card'
                                )}
                              </Button>
                              <Button 
                                size="sm" 
                                variant="ghost"
                                onClick={() => {
                                  setAddingCardToList(null);
                                  setNewCardTitle('');
                                }}
                              >
                                <X className="w-4 h-4" />
                              </Button>
                            </div>
                          </div>
                        ) : (
                          canEdit && (
                            <Button
                              variant="ghost"
                              className="w-full justify-start"
                              onClick={() => setAddingCardToList(list.id)}
                              data-testid={`button-add-card-${list.id}`}
                            >
                              <Plus className="w-4 h-4 mr-2" />
                              Add a card
                            </Button>
                          )
                        )}
                      </div>
                    )}
                  </Droppable>
                </div>
                )}
                </Draggable>
              ))}
              {listDrop.placeholder}

              {canEdit && (
                <div className="w-72 shrink-0">
                  {showAddList ? (
                    <div className="bg-muted/50 rounded-lg p-3 space-y-2">
                      <Input
                        value={newListName}
                        onChange={(e) => setNewListName(e.target.value)}
                        placeholder="Enter list title..."
                        autoFocus
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            handleCreateList();
                          } else if (e.key === 'Escape') {
                            setShowAddList(false);
                            setNewListName('');
                          }
                        }}
                        data-testid="input-new-list-name"
                      />
                      <div className="flex items-center gap-2">
                        <Button 
                          size="sm" 
                          onClick={handleCreateList}
                          disabled={createListMutation.isPending}
                          data-testid="button-confirm-add-list"
                        >
                          {createListMutation.isPending ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            'Add List'
                          )}
                        </Button>
                        <Button 
                          size="sm" 
                          variant="ghost"
                          onClick={() => {
                            setShowAddList(false);
                            setNewListName('');
                          }}
                        >
                          <X className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      variant="secondary"
                      className="w-full justify-start"
                      onClick={() => setShowAddList(true)}
                      data-testid="button-add-list"
                    >
                      <Plus className="w-4 h-4 mr-2" />
                      Add another list
                    </Button>
                  )}
                </div>
              )}
            </div>}
            </Droppable>
          </DragDropContext>
        </div>
      </div>
      </div>

      <CardDetailModal
        card={selectedCard}
        open={showCardDetail}
        onOpenChange={(open) => {
          if (!open) cardDeepLink.cancel();
          setShowCardDetail(open);
        }}
        boardId={boardId}
        labels={boardData?.labels || []}
        members={boardData?.members || []}
        lists={lists}
        canEdit={canEdit}
        canManage={canManage}
        canAssign={canAssign}
        canManageLabels={canManageLabels}
        canCreateCards={canEdit && !isFeatureExcluded('projects.board-view.create-cards')}
        onUpdate={async (data) => await updateCardMutation.mutateAsync({ cardId: selectedCard.id, data })}
        onDelete={() => deleteCardMutation.mutateAsync(selectedCard.id)}
        getLabelById={getLabelById}
        getMemberById={getMemberById}
      />

      <BoardSettingsModal
        boardId={boardId}
        boardName={board?.name || ''}
        open={showSettingsModal}
        onOpenChange={setShowSettingsModal}
        members={boardData?.members || []}
        userRole={board?.user_role}
        onMembersChange={() => queryClient.invalidateQueries({ queryKey: ['project-board', boardId] })}
      />
    </div>
  );
}

export function BoardSettingsModal({ boardId, boardName, open, onOpenChange, members, userRole, onMembersChange }) {
  const [searchQuery, setSearchQuery] = useState('');
  const [memberRoleFilter, setMemberRoleFilter] = useState('all');
  const [selectedRole, setSelectedRole] = useState('member');
  const [editName, setEditName] = useState('');
  const queryClient = useQueryClient();
  const ownerCount = members.filter(member => member.role === 'owner').length;

  useEffect(() => {
    if (open) {
      setEditName(boardName);
    }
  }, [open, boardName]);

  const renameBoardMutation = useMutation({
    mutationFn: async (name) => {
      const response = await apiRequest('PATCH', `/api/projects/boards/${boardId}`, { name });
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['project-board', boardId] });
      queryClient.invalidateQueries({ queryKey: ['project-boards'] });
      toast.success('Board name updated');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update board name');
    }
  });

  const rolesQuery = useQuery({
    queryKey: ['board-invite-member-roles', boardId],
    queryFn: async ({ signal }) => {
      const response = await fetch('/api/membership/roles', { credentials: 'include', signal });
      if (!response.ok) throw new Error('Failed to load member roles');
      return response.json();
    },
    enabled: open && !!boardId,
  });

  const { data: availableUsers = { users: [] }, isFetching: loadingUsers, isError: usersError, refetch: retryUsers } = useQuery({
    queryKey: ['available-users', boardId, searchQuery, memberRoleFilter],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ search: searchQuery });
      if (memberRoleFilter !== 'all') params.set('role_id', memberRoleFilter);
      const response = await fetch(`/api/projects/boards/${boardId}/available-users?${params}`, {
        credentials: 'include', signal
      });
      if (!response.ok) throw new Error('Failed to fetch users');
      return response.json();
    },
    enabled: open && !!boardId
  });

  const addMemberMutation = useMutation({
    mutationFn: async ({ identity_id, role }) => {
      const response = await apiRequest('POST', `/api/projects/boards/${boardId}/members`, { identity_id, role });
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['available-users', boardId] });
      onMembersChange();
      toast.success('Member added');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to add member');
    }
  });

  const updateRoleMutation = useMutation({
    mutationFn: async ({ identity_id, role }) => {
      const response = await apiRequest('PATCH', `/api/projects/boards/${boardId}/members`, { identity_id, role });
      return response;
    },
    onSuccess: () => {
      onMembersChange();
      toast.success('Role updated');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update role');
    }
  });

  const removeMemberMutation = useMutation({
    mutationFn: async (identity_id) => {
      const response = await apiRequest('DELETE', `/api/projects/boards/${boardId}/members`, { identity_id });
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['available-users', boardId] });
      onMembersChange();
      toast.success('Member removed');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to remove member');
    }
  });

  const getRoleBadgeColor = (role) => {
    switch (role) {
      case 'owner': return 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200';
      case 'admin': return 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200';
      case 'member': return 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200';
      case 'viewer': return 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200';
      default: return '';
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Settings className="w-5 h-5" />
            Board Settings
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-6">
          {['owner', 'admin'].includes(userRole) && (
            <div>
              <Label className="text-sm font-medium mb-2 block">Board Name</Label>
              <div className="flex gap-2">
                <Input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Board name"
                  data-testid="input-board-rename"
                />
                <Button
                  disabled={!editName.trim() || editName.trim() === boardName || renameBoardMutation.isPending}
                  onClick={() => renameBoardMutation.mutate(editName.trim())}
                  data-testid="button-save-board-name"
                >
                  {renameBoardMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                  Save
                </Button>
              </div>
            </div>
          )}

          <div>
            <Label className="text-sm font-medium mb-2 block">Invite Members</Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="sm:col-span-2">
              <Label htmlFor="invite-search">Name or email</Label>
              <Input
                id="invite-search"
                placeholder="Search by name or email..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                data-testid="input-search-members"
              />
              </div>
              <div className="min-w-0">
                <Label htmlFor="invite-member-role">Member role</Label>
                <Select value={memberRoleFilter} onValueChange={setMemberRoleFilter}>
                  <SelectTrigger id="invite-member-role" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All roles</SelectItem>
                    {(rolesQuery.data?.data || []).map(role => (
                      <SelectItem key={role.id} value={role.id}>{role.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0">
              <Label htmlFor="invite-board-permission">Board permission</Label>
              <Select value={selectedRole} onValueChange={setSelectedRole}>
                <SelectTrigger id="invite-board-permission" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="viewer">Viewer</SelectItem>
                  <SelectItem value="member">Member</SelectItem>
                  <SelectItem value="admin">Admin</SelectItem>
                  {userRole === 'owner' && <SelectItem value="owner">Owner</SelectItem>}
                </SelectContent>
              </Select>
              </div>
            </div>
            {rolesQuery.isLoading && <p role="status" className="text-sm mt-2">Loading member roles…</p>}
            {rolesQuery.isError && <p role="alert" className="text-sm mt-2 text-destructive">
              Could not load member roles. <Button variant="link" onClick={() => rolesQuery.refetch()}>Try again</Button>
            </p>}
            
            {loadingUsers ? (
              <div role="status" className="flex items-center justify-center gap-2 py-4">
                <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                <span className="text-sm">Loading people…</span>
              </div>
            ) : usersError ? (
              <p role="alert" className="text-sm mt-2 text-destructive">
                Could not load people. <Button variant="link" onClick={() => retryUsers()}>Try again</Button>
              </p>
            ) : availableUsers.users.length > 0 ? (
              <div className="mt-2 border rounded-md max-h-40 overflow-y-auto">
                {availableUsers.users.map((user) => (
                  <button
                    type="button"
                    disabled={addMemberMutation.isPending}
                    key={user.id}
                    className="flex w-full text-left items-center gap-2 p-2 hover:bg-muted cursor-pointer disabled:opacity-50"
                    onClick={() => addMemberMutation.mutate({ identity_id: user.id, role: selectedRole })}
                    data-testid={`button-add-member-${user.id}`}
                  >
                    <Avatar className="w-8 h-8">
                      <AvatarImage src={user.avatar_url} />
                      <AvatarFallback className="text-xs">
                        {user.first_name?.[0]}{user.last_name?.[0]}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">
                        {user.first_name} {user.last_name}<SampleMark id={user.id} />
                      </p>
                      <p className="text-xs text-muted-foreground truncate">{user.email}</p>
                    </div>
                    <Plus className="w-4 h-4 text-muted-foreground" />
                  </button>
                ))}
              </div>
            ) : (
              <p role="status" className="text-sm text-muted-foreground mt-2">No matching people available to invite.</p>
            )}
          </div>

          <div>
            <Label className="text-sm font-medium mb-2 block">Current Members ({members.length})</Label>
            <div className="border rounded-md divide-y max-h-60 overflow-y-auto">
              {members.map((member) => (
                <div key={member.identity_id} className="flex items-center gap-2 p-2">
                  <Avatar className="w-8 h-8">
                    <AvatarImage src={member.avatar_url} />
                    <AvatarFallback className="text-xs">
                      {member.first_name?.[0]}{member.last_name?.[0]}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">
                      {member.first_name} {member.last_name}<SampleMark id={member.id} />
                    </p>
                    <p className="text-xs text-muted-foreground truncate">{member.email}</p>
                  </div>
                  <Select 
                    value={member.role} 
                    onValueChange={(role) => updateRoleMutation.mutate({ identity_id: member.identity_id, role })}
                    disabled={member.role === 'owner' && (userRole !== 'owner' || ownerCount === 1)}
                  >
                    <SelectTrigger className="w-24 h-8">
                      <Badge className={`text-xs ${getRoleBadgeColor(member.role)}`}>
                        {member.role}
                      </Badge>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="viewer">Viewer</SelectItem>
                      <SelectItem value="member">Member</SelectItem>
                      <SelectItem value="admin">Admin</SelectItem>
                      {userRole === 'owner' && <SelectItem value="owner">Owner</SelectItem>}
                    </SelectContent>
                  </Select>
                  {member.role !== 'owner' && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      onClick={() => removeMemberMutation.mutate(member.identity_id)}
                      data-testid={`button-remove-member-${member.identity_id}`}
                    >
                      <X className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
            {ownerCount === 1 && userRole === 'owner' && (
              <p className="mt-2 text-xs text-muted-foreground">
                Assign another owner before changing or removing the last board owner.
              </p>
            )}
          </div>

          <div className="text-xs text-muted-foreground space-y-1">
            <p><strong>Owner:</strong> Full control, can delete board</p>
            <p><strong>Admin:</strong> Manage lists, cards, and members</p>
            <p><strong>Member:</strong> Create and edit cards</p>
            <p><strong>Viewer:</strong> Read-only access</p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
