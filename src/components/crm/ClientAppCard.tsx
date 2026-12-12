import { Eye, EyeOff, KeyRound, Smartphone, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import Button from "../ui/Button";
import { ErrorLine, Pill, inputCls } from "../performance/PerfUi";
import { useCan } from "../../hooks/permissions/useCan";
import {
  useCreateClientLogin,
  useResetClientPassword,
  useSaveClientAppSettings,
  type ClientAppSettings,
  type ExpenseVisibility,
} from "../../hooks/finance/useClientApp";

// =====================================================================
// "تطبيق الزبون" on the client page: the login (phone + password) and
// what this client sees in the app. Login: manage_clients to create,
// reset_user_password to reset. Switches: manage_clients.
// =====================================================================

type ClientLike = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  phone_number: string | null;
  email: string | null;
  user_id: string | null;
  expense_visibility?: ExpenseVisibility | null;
  show_deposits?: boolean | null;
  allow_own_payment?: boolean | null;
};

const VISIBILITY: { id: ExpenseVisibility; label: string; hint: string }[] = [
  { id: "hidden", label: "مخفية", hint: "لا تظهر المصروفات" },
  { id: "total", label: "الإجمالي فقط", hint: "رقم واحد لإجمالي المصروفات" },
  {
    id: "breakdown",
    label: "بالتفصيل",
    hint: "الإجمالي مع النسب (مواد، عمالة…)",
  },
];

export default function ClientAppCard({ client }: { client: ClientLike }) {
  const { can: canManage } = useCan("manage_clients");
  const { can: canReset } = useCan("reset_user_password");

  const hasLogin = !!client.user_id;
  const loginPhone = client.email?.endsWith("@engroup.ly")
    ? client.email.split("@")[0]
    : client.phone_number;

  return (
    <div
      className="mb-8 rounded-2xl border border-gray-100 bg-white p-6 shadow-xl"
      dir="rtl"
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-3 text-xl font-bold text-gray-900">
          <Smartphone className="h-6 w-6 text-indigo-600" />
          تطبيق الزبون
        </h2>
        {hasLogin ? (
          <Pill tone="green">لديه حساب · {loginPhone}</Pill>
        ) : (
          <Pill tone="gray">بدون حساب</Pill>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div>
          {hasLogin ? (
            canReset ? (
              <ResetPassword userId={client.user_id as string} />
            ) : (
              <p className="text-sm text-gray-500">
                يسجّل الدخول إلى التطبيق بالرقم {loginPhone} وكلمة المرور.
              </p>
            )
          ) : canManage ? (
            <CreateLogin client={client} />
          ) : (
            <p className="text-sm text-gray-500">
              لا يملك الزبون حساباً في التطبيق.
            </p>
          )}
        </div>
        <Settings client={client} canEdit={canManage} />
      </div>
    </div>
  );
}

function PasswordInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        className={`${inputCls} pl-10`}
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="8 أحرف على الأقل"
        autoComplete="new-password"
      />
      <button
        type="button"
        className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? "إخفاء" : "إظهار"}
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

function CreateLogin({ client }: { client: ClientLike }) {
  const create = useCreateClientLogin(client);
  const [phone, setPhone] = useState(client.phone_number ?? "");
  const [password, setPassword] = useState("");

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold text-gray-800">
        إنشاء حساب في التطبيق
      </h3>
      <p className="text-xs text-gray-500">
        يسجّل الزبون الدخول برقم هاتفه وكلمة المرور هذه.
      </p>
      <ErrorLine error={create.error} />
      <label className="block text-sm text-gray-700">
        رقم الهاتف
        <input
          className={`${inputCls} mt-1`}
          dir="ltr"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="09xxxxxxxx"
        />
      </label>
      <label className="block text-sm text-gray-700">
        كلمة المرور
        <div className="mt-1">
          <PasswordInput value={password} onChange={setPassword} />
        </div>
      </label>
      <Button
        size="sm"
        loading={create.isPending}
        disabled={!phone.trim() || password.length < 8}
        onClick={() =>
          create.mutate(
            { phone, password },
            { onSuccess: () => setPassword("") },
          )
        }
      >
        <UserPlus className="ml-1 h-4 w-4" />
        إنشاء الحساب
      </Button>
    </div>
  );
}

function ResetPassword({ userId }: { userId: string }) {
  const reset = useResetClientPassword();
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold text-gray-800">تغيير كلمة المرور</h3>
      <p className="text-xs text-gray-500">
        إذا نسي الزبون كلمة المرور، أدخل كلمة جديدة وأبلغه بها.
      </p>
      <ErrorLine error={reset.error} />
      {done && <p className="text-sm text-green-700">تم تغيير كلمة المرور.</p>}
      <PasswordInput
        value={password}
        onChange={(v) => {
          setPassword(v);
          setDone(false);
        }}
      />
      <Button
        size="sm"
        variant="primary-outline"
        loading={reset.isPending}
        disabled={password.length < 8}
        onClick={() =>
          reset.mutate(
            { userId, password },
            {
              onSuccess: () => {
                setPassword("");
                setDone(true);
              },
            },
          )
        }
      >
        <KeyRound className="ml-1 h-4 w-4" />
        تغيير كلمة المرور
      </Button>
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? "bg-indigo-600" : "bg-gray-300"}`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? "right-0.5" : "right-[22px]"}`}
      />
    </button>
  );
}

function Settings({
  client,
  canEdit,
}: {
  client: ClientLike;
  canEdit: boolean;
}) {
  const save = useSaveClientAppSettings(client.id);
  const initial: ClientAppSettings = {
    expense_visibility: client.expense_visibility ?? "total",
    show_deposits: client.show_deposits ?? true,
    allow_own_payment: client.allow_own_payment ?? false,
  };
  const [s, setS] = useState<ClientAppSettings>(initial);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setS({
      expense_visibility: client.expense_visibility ?? "total",
      show_deposits: client.show_deposits ?? true,
      allow_own_payment: client.allow_own_payment ?? false,
    });
  }, [
    client.expense_visibility,
    client.show_deposits,
    client.allow_own_payment,
  ]);

  const dirty =
    s.expense_visibility !== initial.expense_visibility ||
    s.show_deposits !== initial.show_deposits ||
    s.allow_own_payment !== initial.allow_own_payment;

  const set = (patch: Partial<ClientAppSettings>) => {
    setS((prev) => ({ ...prev, ...patch }));
    setSaved(false);
  };

  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold text-gray-800">
        ما يظهر للزبون في التطبيق
      </h3>
      <ErrorLine error={save.error} />

      <div>
        <div className="mb-2 text-sm text-gray-700">المصروفات</div>
        <div className="grid grid-cols-3 gap-2">
          {VISIBILITY.map((v) => (
            <button
              key={v.id}
              type="button"
              disabled={!canEdit}
              onClick={() => set({ expense_visibility: v.id })}
              className={`rounded-lg border px-2 py-2 text-center text-sm transition-colors disabled:cursor-not-allowed ${
                s.expense_visibility === v.id
                  ? "border-indigo-500 bg-indigo-50 font-semibold text-indigo-700"
                  : "border-gray-200 text-gray-600 hover:bg-gray-50"
              }`}
            >
              {v.label}
              <div className="mt-0.5 text-[11px] font-normal text-gray-500">
                {v.hint}
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2.5">
        <div>
          <div className="text-sm text-gray-800">الإيداعات</div>
          <div className="text-xs text-gray-500">
            عند إيقافها تُظهر شاشة التطبيق للزبون الرصيد الصافي فقط
          </div>
        </div>
        <Toggle
          checked={s.show_deposits}
          disabled={!canEdit}
          onChange={(v) => set({ show_deposits: v })}
        />
      </div>

      {/* The statement PDF is the full bookkeeping print (decided
          2026-12-10); these switches only shape the app's own screen. */}
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
        هذه الإعدادات تخص شاشة التطبيق فقط. كشف الحساب (PDF) الذي يُرسَل مع
        كل تحديث هو نفس طباعة «كامل»، ويحتوي كل المصروفات والإيداعات ونسبة
        الشركة مهما كانت هذه الإعدادات.
      </p>

      <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2.5">
        <div>
          <div className="text-sm text-gray-800">زر «إضافة دفعة»</div>
          <div className="text-xs text-gray-500">
            يتيح للزبون رفع إيصال دفعة دون طلب من المالية
          </div>
        </div>
        <Toggle
          checked={s.allow_own_payment}
          disabled={!canEdit}
          onChange={(v) => set({ allow_own_payment: v })}
        />
      </div>

      {canEdit && (
        <div className="flex items-center gap-3">
          <Button
            size="sm"
            disabled={!dirty}
            loading={save.isPending}
            onClick={() => save.mutate(s, { onSuccess: () => setSaved(true) })}
          >
            حفظ
          </Button>
          {saved && !dirty && (
            <span className="text-sm text-green-700">تم الحفظ</span>
          )}
        </div>
      )}
    </div>
  );
}
