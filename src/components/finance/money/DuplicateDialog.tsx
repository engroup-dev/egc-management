import ConfirmDialog from "../../ui/ConfirmDialog";

/** The same money may already be recorded: go on only if the person says so. */
export function DuplicateDialog({
  title,
  message = "تأكد أنها ليست مسجّلة من قبل قبل الإرسال.",
  confirmLabel = "إرسال على أي حال",
  onCancel,
  onConfirm,
}: {
  /** What was found (`duplicateTitle`); closed without one. */
  title: string | null | undefined;
  message?: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <ConfirmDialog
      open={!!title}
      title={title ?? undefined}
      message={message}
      confirmLabel={confirmLabel}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
