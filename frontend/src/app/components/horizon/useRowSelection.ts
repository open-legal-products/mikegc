import { useState } from "react";

/** Which of a table's rows are selected. */
export function useRowSelection<T extends { id: string }>(
  /** Null while they load. */
  rows: T[] | null,
  /** Changes when the rows are another list, which starts with none selected. */
  listKey: string,
) {
  const [selection, setSelection] = useState({ key: listKey, ids: new Set<string>() });
  // Only rows on screen can be selected: one that leaves drops out, and so does
  // a whole list, so neither is selected again if it comes back.
  if (selection.key !== listKey) setSelection({ key: listKey, ids: new Set() });
  else if (rows && selection.ids.size > 0) {
    const shown = new Set(rows.filter((row) => selection.ids.has(row.id)).map((row) => row.id));
    if (shown.size !== selection.ids.size) setSelection({ key: listKey, ids: shown });
  }
  const ids = selection.key === listKey ? selection.ids : new Set<string>();
  const selected = (rows ?? []).filter((row) => ids.has(row.id));
  const all = !!rows?.length && selected.length === rows.length;
  const select = (next: Iterable<string>) =>
    setSelection({ key: listKey, ids: new Set(next) });
  return {
    selected,
    all,
    some: selected.length > 0 && !all,
    has: (row: T) => ids.has(row.id),
    toggle: (row: T) =>
      select(ids.has(row.id) ? [...ids].filter((id) => id !== row.id) : [...ids, row.id]),
    toggleAll: () => select(all ? [] : (rows ?? []).map((row) => row.id)),
    /** Leave only these selected, such as the rows an action failed for. */
    keep: (kept: T[]) =>
      setSelection((current) =>
        current.key === listKey
          ? { key: listKey, ids: new Set(kept.map((row) => row.id)) }
          : current,
      ),
    /** What a row's menu acts on: the whole selection, when the row is in it. */
    targets: (row: T) => (ids.has(row.id) ? selected : [row]),
  };
}

export type RowSelection<T extends { id: string }> = ReturnType<typeof useRowSelection<T>>;
