import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../../lib/supabaseClient";
import { api, API_ENABLED, ApiError } from "../../../lib/apiClient";
import { FullEmployee } from "../../../types/extended.type";
import { useCan } from "../../../hooks/permissions/useCan";
import { settingsRolesQueryOptions } from "../../../hooks/settings/useRoles";
import { saveErrorText } from "../../../utils/failedSave";
import { asksBeforeRoleChange, roleLabel } from "../../../utils/roles";
import ConfirmDialog from "../../ui/ConfirmDialog";

interface EmployeeRoleProps {
  employee: FullEmployee;
  onUpdated?: () => void | Promise<void>;
}

/** Why the role did not change. The server's 403 is in English. */
const refusalText = (err: unknown) =>
  err instanceof ApiError && err.status === 403
    ? "ليست لديك صلاحية لتغيير هذا الدور."
    : `${saveErrorText(err as { message?: string })}.`;

const EmployeeRole = ({ employee, onUpdated }: EmployeeRoleProps) => {
  const [selectedRole, setSelectedRole] = useState(employee.user_role?.role_id);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // A role chosen but not confirmed yet.
  const [askingRole, setAskingRole] = useState<string | null>(null);

  // PHASE 7B BATCH 2. Was: user?.role === "Admin" || user?.role === "Manager",
  // read off the role string the session happens to be carrying. Now the
  // resolver decides, so the answer survives someone holding two roles, a
  // department baseline, or a per-user override.
  //
  // Like-for-like: manage_users is granted to Admin and Manager, which is
  // exactly who could edit this before.
  const { can: canEdit, loading: checkingPermission } = useCan("manage_users");

  // Roles catalog, shared with the settings roles list.
  const { data: roles = [] } = useQuery(settingsRolesQueryOptions());
  const queryClient = useQueryClient();

  // -----------------------------
  // Update role
  // -----------------------------
  const handleChangeRole = async (roleId: string) => {
    if (!canEdit) return;

    setLoading(true);
    setFailure(null);

    if (API_ENABLED) {
      // users.role_id and the user_roles row in one transaction.
      try {
        await api.put(`/users/${employee.id}/role`, { role_id: roleId });
      } catch (err) {
        // 404 = no users row matched, which the updates below let pass too.
        if (!(err instanceof ApiError && err.status === 404)) {
          setLoading(false);
          console.error(err);
          setFailure(refusalText(err));
          return;
        }
      }
      setLoading(false);
      setSelectedRole(roleId);
      queryClient.invalidateQueries({ queryKey: ["settings", "role"] });
      await onUpdated?.();
      return;
    }

    const { error } = await supabase
      .from("users")
      .update({ role_id: roleId })
      .eq("id", employee.id);

    const { error: roleError } = await supabase
      .from("user_roles")
      .update({ role_id: roleId })
      .eq("user_id", employee.id);

    setLoading(false);

    if (error) {
      console.error(error);
      setFailure(refusalText(error));
      return;
    }
    if (roleError) {
      console.error(roleError);
      setFailure(refusalText(roleError));
      return;
    }

    setSelectedRole(roleId);
    // Role detail pages list the users holding each role.
    queryClient.invalidateQueries({ queryKey: ["settings", "role"] });
    await onUpdated?.();
  };

  const currentRole = roles.find((r) => r.id === selectedRole);
  const askedRole = roles.find((r) => r.id === askingRole);

  const chooseRole = (roleId: string) => {
    setFailure(null);
    const from = selectedRole ? (currentRole ?? {}) : undefined;
    if (asksBeforeRoleChange(from, roles.find((r) => r.id === roleId))) setAskingRole(roleId);
    else void handleChangeRole(roleId);
  };

  return (
    <div className="bg-white p-6 rounded-lg shadow-sm space-y-4">
      <h2 className="text-lg font-semibold text-gray-800">إدارة دور الموظف</h2>

      {/* Current role display */}
      <div className="text-sm text-gray-600">
        الدور الحالي:{" "}
        <span className="font-semibold text-primary">
          {roleLabel(currentRole?.name) || "غير محدد"}
        </span>
      </div>

      {/* Gated on manage_users. While the check is in flight, say nothing
          rather than flashing the refusal and then replacing it. */}
      {checkingPermission ? (
        <p className="text-sm text-gray-400">جاري التحقق من الصلاحية...</p>
      ) : canEdit ? (
        <div className="space-y-2">
          <label className="text-sm text-gray-600">تغيير الدور</label>

          <select
            className="w-full border rounded p-2"
            // Moves only when the change is saved: a refused one goes back.
            value={selectedRole ?? ""}
            disabled={loading}
            onChange={(e) => chooseRole(e.target.value)}
          >
            {!selectedRole && <option value="">غير محدد</option>}
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {roleLabel(role.name)}
              </option>
            ))}
          </select>

          {loading && (
            <p className="text-xs text-gray-500">جاري تحديث الدور...</p>
          )}
          {failure && (
            <p role="alert" className="text-sm text-red-600">
              لم يتغيّر الدور. {failure}
            </p>
          )}
        </div>
      ) : (
        <p className="text-sm text-gray-400">لا يمكنك تعديل هذا الحقل</p>
      )}

      <ConfirmDialog
        open={!!askedRole}
        title="استبدال دور الموظف؟"
        message={`الدور الجديد «${roleLabel(askedRole?.name)}» يحلّ محل الدور الحالي${currentRole ? ` «${roleLabel(currentRole.name)}»` : ""} وكل صلاحياته. للإبقاء على الدور الوظيفي، يمكن لمسؤول النظام (Admin) أن يعطي الشخص صلاحية المالية بدلًا من تغيير دوره.`}
        confirmLabel="استبدال الدور"
        onCancel={() => setAskingRole(null)}
        onConfirm={() => {
          setAskingRole(null);
          if (askedRole) void handleChangeRole(askedRole.id);
        }}
      />
    </div>
  );
};

export default EmployeeRole;
