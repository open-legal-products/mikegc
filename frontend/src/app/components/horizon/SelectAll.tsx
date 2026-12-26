import { SkeletonCheckbox, TABLE_CHECKBOX_CLASS } from "@/app/components/shared/TablePrimitive";

/** The header's checkbox: every row shown, some of them, or none. */
export function SelectAll({
  label,
  selection,
  loading,
  empty,
}: {
  label: string;
  selection: { all: boolean; some: boolean; toggleAll: () => void };
  loading: boolean;
  empty: boolean;
}) {
  if (loading) return <SkeletonCheckbox />;
  return (
    <input
      type="checkbox"
      className={TABLE_CHECKBOX_CLASS}
      aria-label={label}
      checked={selection.all}
      disabled={empty}
      ref={(input) => {
        if (input) input.indeterminate = selection.some;
      }}
      onChange={selection.toggleAll}
    />
  );
}
