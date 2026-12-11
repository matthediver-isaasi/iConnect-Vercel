import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { publishProjectCardUpdate } from "@/lib/projectBoardCache";
import DiscussionEditor from "./DiscussionEditor";
import DiscussionRenderer from "./DiscussionRenderer";
import { discussionText } from "./discussionFormat.mjs";
import { pastedImages, uploadPastedImage } from "./projectPastedImages";

// Persist references, not signed URLs or arbitrary HTML. Only attachments from
// this card can resolve these tokens; existing plain-text descriptions stay compatible.
const tokenPattern = /\n?\[project-image:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/gi;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fileTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const emptyDoc = { type: "doc", content: [{ type: "paragraph" }] };

const withImages = (text, ids) => {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (!uniqueIds.length) return text || "";
  return (text || "") + uniqueIds.map((id) => `\n[project-image:${id}]`).join("");
};

export function collectDescriptionImageIds(node, into = []) {
  if (!node || typeof node !== "object") return into;
  if (node.type === "commentImage" && node.attrs?.attachmentId) {
    into.push(String(node.attrs.attachmentId));
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) collectDescriptionImageIds(child, into);
  }
  return into;
}

export function descriptionDocFromPlain(value = "") {
  const raw = String(value || "");
  if (!raw) return structuredClone(emptyDoc);
  const paragraphs = [];
  let cursor = 0;
  const regex = new RegExp(tokenPattern.source, "gi");
  const pushTextChunk = (chunk) => {
    const lines = chunk.split(/\r?\n/);
    for (const line of lines) {
      paragraphs.push({
        type: "paragraph",
        content: line ? [{ type: "text", text: line }] : [],
      });
    }
  };
  let match;
  let sawToken = false;
  while ((match = regex.exec(raw)) !== null) {
    sawToken = true;
    const before = raw.slice(cursor, match.index);
    if (before) pushTextChunk(before);
    const id = match[1];
    paragraphs.push({
      type: "paragraph",
      content: [{ type: "commentImage", attrs: { attachmentId: id } }],
    });
    cursor = match.index + match[0].length;
  }
  const rest = raw.slice(cursor);
  if (rest || !sawToken) pushTextChunk(rest);
  return { type: "doc", content: paragraphs.length ? paragraphs : [{ type: "paragraph" }] };
}

function initialDescriptionDoc(value, richValue) {
  if (richValue?.version === 1 && richValue.doc?.type === "doc") {
    return structuredClone(richValue.doc);
  }
  return descriptionDocFromPlain(value);
}

function rewriteDocImages(node, idMap) {
  if (!node || typeof node !== "object") return node;
  if (node.type === "commentImage") {
    const rawId = String(node.attrs?.attachmentId || "");
    const mapped = idMap.get(rawId) || rawId;
    if (!uuidPattern.test(mapped)) return null;
    return { ...node, attrs: { ...node.attrs, attachmentId: mapped } };
  }
  if (!Array.isArray(node.content)) return node;
  return {
    ...node,
    content: node.content.map((child) => rewriteDocImages(child, idMap)).filter(Boolean),
  };
}

const ProjectDescription = forwardRef(function ProjectDescription({
  cardId, value = "", richValue = null, onChange, attachments = [], members = [], mentionOptions, canEdit, disabled,
}, ref) {
  const client = useQueryClient();
  const editorRef = useRef(null);
  const draftImages = useRef(new Map());
  const latestDoc = useRef(initialDescriptionDoc(value, richValue));
  const lastEmitted = useRef({ value, richValue });
  const [, redraw] = useState(0);
  const [error, setError] = useState("");
  const render = useCallback(() => redraw((n) => n + 1), []);

  useEffect(() => {
    const drafts = draftImages.current;
    return () => {
      for (const entry of drafts.values()) {
        if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
      }
      drafts.clear();
    };
  }, []);

  // Sync external/remote updates (e.g., initial card detail hydration) without
  // clobbering active user edits.
  useEffect(() => {
    if (value === lastEmitted.current.value && richValue === lastEmitted.current.richValue) return;
    lastEmitted.current = { value, richValue };
    const nextDoc = initialDescriptionDoc(value, richValue);
    latestDoc.current = nextDoc;
    if (editorRef.current) {
      editorRef.current.commands.setContent(nextDoc, { emitUpdate: false });
    }
  }, [value, richValue]);

  const countActiveImages = () => {
    const doc = editorRef.current?.getJSON() || latestDoc.current;
    return new Set(collectDescriptionImageIds(doc)).size;
  };

  const insertDraftEntries = (entries) => {
    if (!entries.length) return;
    const nodes = entries.map((entry) => {
      const objectUrl = URL.createObjectURL(entry.file);
      const record = { ...entry, objectUrl };
      draftImages.current.set(record.id, record);
      return { type: "commentImage", attrs: { attachmentId: record.id } };
    });
    setError("");
    if (editorRef.current) {
      editorRef.current.chain().focus().insertContent(nodes).run();
    } else {
      const doc = structuredClone(latestDoc.current || emptyDoc);
      doc.content = [...(doc.content || []), { type: "paragraph", content: nodes }];
      latestDoc.current = doc;
      const text = discussionText(doc);
      const nextPlain = withImages(text, collectDescriptionImageIds(doc));
      const nextRich = { version: 1, doc };
      lastEmitted.current = { value: nextPlain, richValue: nextRich };
      onChange?.(nextPlain, nextRich);
    }
    render();
  };

  const handlePasteImages = (event) => {
    if (!canEdit || disabled || event.defaultPrevented) return false;
    try {
      const incoming = pastedImages(event, countActiveImages());
      if (!incoming.length) return false;
      insertDraftEntries(incoming);
      return true;
    } catch (err) {
      setError(err.message);
      return true;
    }
  };

  const handleChooseImage = (file) => {
    if (!canEdit || disabled) return;
    if (!fileTypes.has(file.type) || !file.size || file.size > 104857600) {
      setError("Choose PNG, JPEG, GIF or WebP images, up to 100MB each.");
      return;
    }
    if (countActiveImages() >= 10) {
      setError("You can include up to 10 images.");
      return;
    }
    insertDraftEntries([{ id: crypto.randomUUID(), file, stage: "Ready to upload" }]);
  };

  const handleRemoveImage = useCallback((attachmentId) => {
    const entry = draftImages.current.get(attachmentId);
    if (entry) {
      if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
      draftImages.current.delete(attachmentId);
      render();
    }
  }, [render]);

  const resolveImageUrl = useCallback((attachmentId) => {
    const id = String(attachmentId || "");
    const draft = draftImages.current.get(id);
    if (draft) {
      return {
        url: draft.attachment?.url || draft.objectUrl,
        alt: draft.file?.name || draft.attachment?.name || "Description image",
        stage: draft.stage,
      };
    }
    const attachment = attachments.find((item) => String(item?.id) === id);
    if (attachment?.file_type?.startsWith("image/") && attachment.url) {
      return {
        url: attachment.url,
        alt: attachment.name || "Description image",
        stage: "Attached",
      };
    }
    return null;
  }, [attachments]);

  useImperativeHandle(ref, () => ({
    hasPendingImages() {
      const doc = editorRef.current?.getJSON() || latestDoc.current;
      const activeIds = new Set(collectDescriptionImageIds(doc));
      for (const id of draftImages.current.keys()) {
        if (activeIds.has(id)) return true;
      }
      return false;
    },
    async prepare() {
      const rawDoc = structuredClone(editorRef.current?.getJSON() || latestDoc.current || emptyDoc);
      const activeIds = [...new Set(collectDescriptionImageIds(rawDoc))];
      const idMap = new Map();
      setError("");
      try {
        for (const id of activeIds) {
          const entry = draftImages.current.get(id);
          if (!entry) continue;
          let attachment = entry.attachment;
          if (!attachment && entry.file) {
            attachment = await uploadPastedImage(cardId, entry, (stage) => {
              entry.stage = stage;
              render();
            });
            entry.attachment = attachment;
            await publishProjectCardUpdate(client, cardId, {}, { attachment });
          }
          if (attachment?.id) idMap.set(id, String(attachment.id));
        }
        const finalDoc = rewriteDocImages(rawDoc, idMap);
        const text = discussionText(finalDoc);
        const imageIds = [...new Set(collectDescriptionImageIds(finalDoc))];
        const hasContent = Boolean(text.trim() || imageIds.length);
        const description = hasContent ? withImages(text, imageIds) : "";
        const description_rich = hasContent ? { version: 1, doc: finalDoc } : null;
        return { description, description_rich };
      } catch (err) {
        setError(err.message || "Could not upload images. Your draft is kept; try Save again.");
        throw err;
      }
    },
  }), [cardId, client, render]);

  const activeImageCount = countActiveImages();
  const readOnlyRich = useMemo(() => {
    if (richValue?.version === 1 && richValue.doc) return richValue;
    if (!value) return null;
    return { version: 1, doc: descriptionDocFromPlain(value) };
  }, [value, richValue]);

  return <div className="mt-2 space-y-2" data-testid="card-description-section">
    {canEdit ? <DiscussionEditor
      initialDoc={latestDoc.current}
      members={members}
      mentionOptions={mentionOptions}
      disabled={disabled}
      editorRef={editorRef}
      placeholder="Add a more detailed description or paste a screenshot..."
      ariaLabel="Description"
      testId="input-card-description"
      toolbarLabel="Description formatting"
      insertMenuLabel="Insert into description"
      proseClassName="min-h-[110px]"
      resolveImageUrl={resolveImageUrl}
      onRemoveImage={handleRemoveImage}
      onPasteImages={handlePasteImages}
      onChooseImage={handleChooseImage}
      onChange={(doc) => {
        latestDoc.current = doc;
        const text = discussionText(doc);
        const imageIds = [...new Set(collectDescriptionImageIds(doc))];
        const hasContent = Boolean(text.trim() || imageIds.length);
        const nextPlain = hasContent ? withImages(text, imageIds) : "";
        const nextRich = hasContent ? { version: 1, doc } : null;
        lastEmitted.current = { value: nextPlain, richValue: nextRich };
        onChange?.(nextPlain, nextRich);
      }}
    /> : readOnlyRich ? <div className="rounded-md border bg-muted/20 p-3">
      <DiscussionRenderer richContent={readOnlyRich} content="" attachments={attachments} />
    </div> : <p className="text-sm text-muted-foreground">No description</p>}
    {canEdit && activeImageCount > 0 && (
      <p className="text-xs text-muted-foreground">
        Pasted or inserted images upload when you save. Removing an image from the description keeps its uploaded file in Attachments.
      </p>
    )}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
});

export default ProjectDescription;
