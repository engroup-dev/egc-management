import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { useMoneyAccess } from "../../../hooks/finance/useMoney";
import {
  ProjectIncomeFormValues,
  ProjectIncomeSchema,
} from "../../../types/schema/ProjectBook.schema";
import { TextField } from "../../ui/inputs/TextField";
import { SelectField } from "../../ui/inputs/SelectField";
import { NumberField } from "../../ui/inputs/NumberField";
import Button from "../../ui/Button";
import { DateField } from "../../ui/inputs/DateField";
import { useBookProject } from "../../../hooks/projects/useBookProjects";
import { ApiError } from "../../../lib/apiClient";

interface ProjectIncomeFormProps {
  projectId: string;
}

const ProjectIncomeForm = ({ projectId }: ProjectIncomeFormProps) => {
  const [success, setSuccess] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const { addIncome } = useBookProject(projectId);
  // A failed check (or an older server) keeps the form: the server refuses
  // the income by itself when the switch is on.
  const access = useMoneyAccess();

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    reset,
  } = useForm({
    resolver: zodResolver(ProjectIncomeSchema),
    defaultValues: {
      project_id: projectId,
      income_date: new Date().toISOString().split("T")[0],
      fund: "client",
    },
  });

  useEffect(() => {
    if (success) {
      const timer = setTimeout(() => setSuccess(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [success]);

  useEffect(() => {
    if (submitError) {
      const timer = setTimeout(() => setSubmitError(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [submitError]);

  const onSubmit = async (data: ProjectIncomeFormValues) => {
    try {
      setSubmitError(null);
      const { error } = await addIncome(data);

      if (error) {
        const refused =
          error instanceof ApiError && error.status >= 400 && error.status < 500;
        setSubmitError(refused ? error.message : "حدث خطأ أثناء إضافة الدخل");
        // The switch may have turned on since the check, or the check failed.
        if (refused) void access.refetch();
        return;
      }

      setSuccess("تم إضافة الدخل بنجاح!");
      //refetch or update the list of incomes in the parent component if needed
      window.location.reload();
      reset({ project_id: projectId });
    } catch (error) {
      console.error("Submit error:", error);
      setSubmitError("حدث خطأ أثناء إضافة الدخل");
    }
  };

  // First answer only: after a failure the form stays while the check is retried.
  // Pending, not loading: an offline check is paused and has no answer either.
  if (access.isPending && !access.errorUpdatedAt) return null;

  if (access.data?.in_enabled) {
    return (
      <div className="m-2 flex flex-wrap items-center gap-3 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-800">
        <span>الإيداع أصبح من صفحتي «إيداع نقدي» و«إيداع مصرفي»</span>
        {access.data.cash && (
          <Link to="/finance/money-in/cash" className="font-semibold underline">
            إيداع نقدي
          </Link>
        )}
        {access.data.bank && (
          <Link to="/finance/money-in/bank" className="font-semibold underline">
            إيداع مصرفي
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="p-2 text-sm">
      {" "}
      {success && (
        <div className="mb-3 p-2 rounded text-xs bg-success/10 text-success">
          {success}
        </div>
      )}
      {submitError && (
        <div className="mb-3 p-2 rounded text-xs bg-error/10 text-error">
          {submitError}
        </div>
      )}
      <form onSubmit={handleSubmit(onSubmit)}>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3">
          <TextField
            id="client_name"
            label="اسم العميل"
            register={register("client_name")}
            error={errors.client_name}
          />
          <NumberField
            id="amount"
            label="القيمة"
            register={register("amount", { valueAsNumber: true })}
            error={errors.amount}
          />
          <TextField
            id="description"
            label="الوصف"
            register={register("description")}
            error={errors.description}
          />
          <SelectField
            id="payment_method"
            label="طريقة الدفع"
            register={register("payment_method")}
            error={errors.payment_method}
            options={[
              { value: "cash", label: "نقداً" },
              { value: "bank", label: "عن طريق البنك" },
            ]}
          />
          <DateField
            id="income_date"
            label="التاريخ"
            register={register("income_date")}
            error={errors.income_date}
          />
          <SelectField
            id="currency"
            label="العملة"
            register={register("currency")}
            error={errors.currency}
            options={[
              { value: "LYD", label: "دينار ليبي" },
              { value: "USD", label: "دولار أمريكي" },
              { value: "EUR", label: "يورو" },
            ]}
            placeholder="اختر العملة"
          />

          <div className="flex justify-end items-end">
            <Button type="submit" size="sm" disabled={isSubmitting}>
              {isSubmitting ? "جاري الإرسال..." : "إرسال الدخل"}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
};

export default ProjectIncomeForm;
