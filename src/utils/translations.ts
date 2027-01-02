import { ExpenseStatus } from "../types/global.type";

export const translatePaymentMethod = (
  method: "cash" | "cheque" | "transfer" | "deposit" | "bank",
): string => {
  const translations = {
    cash: "نقدي",
    cheque: "شيك",
    transfer: "تحويل",
    deposit: "إيداع",
    bank: "بنك",
  };

  return translations[method] || method;
};

export const translateFundSource = (
  fund: "client" | "internal" | "sale" | "refund" | "other",
): string => {
  const translations = {
    client: "عميل",
    internal: "داخلي",
    sale: "بيع",
    refund: "استرداد",
    other: "أخرى",
  };

  return translations[fund] || fund;
};

// For expense type if needed
export const translateExpenseType = (
  type: "material" | "labor" | "maps",
): string => {
  const translations = {
    material: "مواد",
    labor: "عمالة",
    maps: "خرائط",
  };

  return translations[type] || type;
};

// For phase if needed
export const translatePhase = (
  phase: "construction" | "finishing" | "initial",
): string => {
  const translations = {
    construction: "بناء",
    finishing: "تشطيب",
    initial: "مبدئي",
  };

  return translations[phase] || phase;
};

export const translateExpenseStatus = (status: ExpenseStatus): string => {
  const translations = {
    pending: "قيد الانتظار",
    partially_paid: "مدفوع جزئياً",
    paid: "مدفوع",
    overdue: "متأخر",
    cancelled: "ملغي",
    unpaid: "غير مدفوع",
    deleted: "محذوف",
  };

  return translations[status] || status;
};
export const translateProjectStatus = (status: string): string => {
  const statusTranslations: Record<string, string> = {
    active: "نشط",
    completed: "مكتمل",
    pending: "قيد الانتظار",
    on_hold: "متوقف مؤقتاً",
    cancelled: "ملغي",
  };

  return statusTranslations[status] || status;
};

export const translateStatus = (status: string): string => {
  const statusTranslations: Record<string, string> = {
    active: "نشط",
    inactive: "غير نشط",
    blocked: "محظور",
    merged: "مدمج",
    pending: "قيد الانتظار",
    approved: "موافق عليه",
    rejected: "مرفوض",
    declined: "مرفوض",
    completed: "مكتمل",
    cancelled: "ملغي",
    paid: "مدفوع",
    unpaid: "غير مدفوع",
    partially_paid: "مدفوع جزئياً",
    overdue: "متأخر",
    deleted: "محذوف",
  };
  return statusTranslations[status] || status;
};

export const translateCompanyExpenseType = (type: string): string => {
  const translations: Record<string, string> = {
    rent: "إيجار",
    salaries: "رواتب",
    utilities: "فواتير (كهرباء/ماء)",
    marketing: "تسويق",
    general: "عام",
  };

  return translations[type] || type;
};

export const roleTranslations: Record<string, string> = {
  LS: "مورد عمال",
  HR: "الموارد البشرية",
  CON: "مقاول",
  ENG: "مهندس",
  HFINA: "رئيس المالية",
  CASHIN: "مسؤول الإيداع النقدي",
  BANKIN: "مسؤول الإيداع المصرفي",
  MREV: "مراجع الحركات المالية",
  SEC: "سكرتير",
  ADM: "ادمن",
  VEN: "مورد",
  CL: "عميل",
  TR: "الخزينة",
  FINA: "مالية",
  CS: "مشرف نظافة",
  M: "مدير",
  BOK: "محاسب",
  DEV: "مطور",
  SUP: "مورد",
};
