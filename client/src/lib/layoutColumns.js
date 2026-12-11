const MIN_CARD_COLUMNS = 1;
const MAX_CARD_COLUMNS = 3;

export function normalizeCardColumns(columns) {
  const parsed = Number(columns);
  if (!Number.isFinite(parsed)) return MIN_CARD_COLUMNS;
  return Math.min(MAX_CARD_COLUMNS, Math.max(MIN_CARD_COLUMNS, Math.trunc(parsed)));
}

export function resolveFieldColumnIndex(field, fieldIndex, columns) {
  const columnCount = normalizeCardColumns(columns);
  const raw = field?.columnIndex;
  if (raw !== undefined && raw !== null && raw !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return Math.min(columnCount - 1, Math.max(0, Math.trunc(parsed)));
    }
  }
  const safeIndex = Number.isFinite(fieldIndex) && fieldIndex >= 0 ? Math.trunc(fieldIndex) : 0;
  return safeIndex % columnCount;
}

export function groupCardFieldsByColumn(card) {
  const columnCount = normalizeCardColumns(card?.columns);
  const buckets = Array.from({ length: columnCount }, () => []);
  const fields = Array.isArray(card?.fields) ? card.fields : [];

  fields.forEach((field, idx) => {
    const colIndex = resolveFieldColumnIndex(field, idx, columnCount);
    buckets[colIndex].push(field);
  });

  return buckets;
}

export function clampCardFieldsToColumns(card, nextColumns = card?.columns) {
  const columns = normalizeCardColumns(nextColumns);
  const fields = Array.isArray(card?.fields) ? card.fields : [];
  return {
    ...card,
    columns,
    fields: fields.map((field, idx) => ({
      ...field,
      columnIndex: resolveFieldColumnIndex(field, idx, columns),
    })),
  };
}
