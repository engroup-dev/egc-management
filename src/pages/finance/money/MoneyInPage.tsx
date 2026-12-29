import { useState } from "react";
import { MoneyInForm } from "../../../components/finance/money/MoneyInForm";
import { MyMoneyEntries } from "../../../components/finance/money/MyMoneyEntries";
import { Card, ErrorLine, Loading, PageShell } from "../../../components/performance/PerfUi";
import { useMoneyAccess, type MoneyKind, type MoneyMovement } from "../../../hooks/finance/useMoney";
import { saveErrorText } from "../../../utils/failedSave";

const TITLE: Record<MoneyKind, string> = {
  cash: "إيداع نقدي",
  bank: "إيداع مصرفي",
};

const Entry = ({ kind }: { kind: MoneyKind }) => {
  const access = useMoneyAccess();
  const [editing, setEditing] = useState<MoneyMovement | null>(null);
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);

  const done = (text: string, failed = false) => {
    setEditing(null);
    setNotice({ text, failed });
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
        <MoneyInForm
          key={`${editing.id}-${editing.version}`}
          kind={kind}
          movement={editing}
          onSaved={() => done("حُفظ التعديل وأُرسل للمراجعة")}
          onConflict={(message) => done(`${message}. لم تُحفظ تعديلاتك الأخيرة، راجع الحركة في القائمة.`, true)}
          onCancel={() => setEditing(null)}
        />
      )}

      <MyMoneyEntries
        kind={kind}
        onEdit={(m) => {
          setNotice(null);
          setEditing(m);
          document.querySelector("main")?.scrollTo({ top: 0 });
        }}
      />
    </PageShell>
  );
};

// Keyed: the cash and bank routes must not share a form, or its key.
const MoneyInPage = ({ kind }: { kind: MoneyKind }) => <Entry key={kind} kind={kind} />;

export default MoneyInPage;
