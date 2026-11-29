import { Award, HardHat, ListChecks, Settings2, Wallet } from "lucide-react";
import type { NavItem } from "./types";

// "الأداء والغرامات" (migration 20261123120000_performance_module.sql).
// The whole section needs view_performance_section (App.tsx); changing
// anything needs manage_performance (checked again by the database).
export const PERFORMANCE_ITEMS: NavItem[] = [
  {
    label: "المهندسين",
    icon: Award,
    path: "/performance/engineers",
    description: "تقييم كل مهندس ونقاطه، وتعديل النقاط والخصومات",
    permission: "view_performance_section",
  },
  {
    label: "المقاولين",
    icon: HardHat,
    path: "/performance/contractors",
    description: "غرامات كل مقاول في كل المشاريع",
    permission: "view_performance_section",
  },
  {
    label: "استثناءات المهام",
    icon: ListChecks,
    path: "/performance/tasks",
    description: "نقاط خاصة لمهمة، أو إعفاؤها من النقاط أو الغرامة",
    permission: "view_performance_section",
  },
  {
    label: "خصومات المهندسين",
    icon: Wallet,
    path: "/performance/deductions",
    description: "الخصومات المستحقة على المرتبات",
    permission: "view_performance_section",
  },
  {
    label: "القواعد",
    icon: Settings2,
    path: "/performance/rules",
    description: "أرقام الغرامة والنقاط — تتبدل من شهر وطالع",
    permission: "view_performance_section",
  },
];
