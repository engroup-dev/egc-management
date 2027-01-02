import { useEffect, useRef, useState } from "react";
import { MoneyInForm } from "../../../components/finance/money/MoneyInForm";
import { MyMoneyEntries } from "../../../components/finance/money/MyMoneyEntries";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import { Card, ErrorLine, Loading, PageShell } from "../../../components/performance/PerfUi";
import { useMoneyAccess, type MoneyKind, type MoneyMovement } from "../../../hooks/finance/useMoney";
import { saveErrorText } from "../../../utils/failedSave";

const TITLE: Record<MoneyKind, string> = {
  cash: "إيداع نقدي",
  bank: "إيداع مصرفي",
};

const keyOf = (m: MoneyMovement) => `${m.id}-${m.version}`;

const Entry = ({ kind }: { kind: MoneyKind }) => {
  const access = useMoneyAccess();
  const [editing, setEditing] = useState<MoneyMovement | null>(null);
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);

  /** The open edit, as sends that finish later know it. */
  const open = useRef<string | null>(null);
  const [edit, setEdit] = useState({ busy: false, dirty: false });
  const [next, setNext] = useState<MoneyMovement | null>(null);

  // The «تعديل» pressed is down in the list: bring the correction form into view.
  const correction = useRef<HTMLDivElement>(null);
  useEffect(() => {
    correction.current?.scrollIntoView({ block: "start" });
  }, [editing]);

  const show = (m: MoneyMovement | null) => {
    open.current = m && keyOf(m);
    setEditing(m);
    setEdit({ busy: false, dirty: false });
  };
  // A late answer for a form since closed or replaced changes nothing here.
  const done = (key: string, text: string, failed = false) => {
    if (open.current !== key) return;
    show(null);
    setNotice({ text, failed });
  };
  const startEdit = (m: MoneyMovement) => {
    if (open.current === keyOf(m)) return;
    setNotice(null);
    if (editing && edit.dirty) setNext(m);
    else show(m);
  };

  return (
    <PageShell title={TITLE[kind]}>
      {notice &&
        (notice.failed ? (
          <ErrorLine error={new Error(notice.text)} />
        ) : (
          <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{notice.text}</p>
        ))}

      {/* Hidden, not removed, during an edit: what was typed and its key stay. */}
      <div hidden={!!editing}>
        {access.data ? (
          access.data.in_enabled ? (
            <MoneyInForm kind={kind} />
          ) : (
            <Card className="max-w-xl p-4 text-sm text-gray-700">لم يبدأ العمل بالإيداع الجديد بعد</Card>
          )
        ) : access.error ? (
          <ErrorLine error={new Error(saveErrorText(access.error))} />
        ) : (
          <Loading />
        )}
      </div>

      {editing && (
        <div ref={correction} className="scroll-mt-20">
          <MoneyInForm
            key={keyOf(editing)}
            kind={kind}
            movement={editing}
            onState={setEdit}
            onSaved={(saved) =>
              done(
                keyOf(editing),
                saved === kind
                  ? "حُفظ التعديل وأُرسل للمراجعة"
                  : `حُفظ التعديل وأُرسل للمراجعة، تجدها في صفحة «${TITLE[saved]}»`,
              )
            }
            onConflict={(message, unanswered) =>
              done(
                keyOf(editing),
                unanswered
                  ? `${message}. ربما حُفظ إرسال سابق، راجع الحركة في القائمة${access.data?.cash && access.data.bank ? "، أو في صفحة النوع الآخر إن غيّرته" : ""}.`
                  : `${message}. لم تُحفظ تعديلاتك الأخيرة، راجع الحركة في القائمة.`,
                true,
              )
            }
            onCancel={() => show(null)}
          />
        </div>
      )}

      <MyMoneyEntries kind={kind} onEdit={startEdit} editDisabled={!!editing && edit.busy} />

      <ConfirmDialog
        open={!!next}
        title="تعديلاتك لم تُحفظ"
        message="فتح حركة أخرى يتجاهل ما عدّلته في الحركة المفتوحة."
        confirmLabel="تجاهل وفتح"
        cancelLabel="رجوع"
        onCancel={() => setNext(null)}
        onConfirm={() => {
          show(next);
          setNext(null);
        }}
      />
    </PageShell>
  );
};

// Keyed: the cash and bank routes must not share a form, or its key.
const MoneyInPage = ({ kind }: { kind: MoneyKind }) => <Entry key={kind} kind={kind} />;

export default MoneyInPage;
