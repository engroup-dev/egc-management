import { roleTranslations } from "./translations";

/** The roles that only record or review money (the server creates them). */
const MONEY_ROLE_CODES = ["CASHIN", "BANKIN", "MREV"];

const MONEY_ROLE_LABELS = new Map([
  ["Cash Entry", roleTranslations.CASHIN],
  ["Bank Entry", roleTranslations.BANKIN],
  ["Money Reviewer", roleTranslations.MREV],
]);

/**
 * A role's name as shown on screen. Only the money roles are translated; any
 * other, or one renamed in the settings, is shown by its own name. For display
 * only: what is saved and compared stays the stored name.
 */
export const roleLabel = (name: string | null | undefined): string =>
  MONEY_ROLE_LABELS.get(name ?? "") ?? name ?? "";

/** Does a search (already lower case) match the role, as stored or as shown? */
export const roleMatches = (name: string | null | undefined, term: string): boolean =>
  (name ?? "").toLowerCase().includes(term) || roleLabel(name).toLowerCase().includes(term);

interface RoleRef {
  code?: string | null;
  name?: string | null;
}

const isMoneyRole = (role: RoleRef) =>
  MONEY_ROLE_CODES.includes(role.code ?? "") || MONEY_ROLE_LABELS.has(role.name ?? "");

/** A person has one role: replacing it by, or taking away, a money role is easily a mistake. */
export const asksBeforeRoleChange = (from: RoleRef | undefined, to: RoleRef | undefined): boolean =>
  !!from && !!to && (isMoneyRole(from) || isMoneyRole(to));
