import { api, API_ENABLED, asResult } from "../../lib/apiClient";
import { supabase } from "../../lib/supabaseClient";

// Maps a URL that ends in a record id to the name the header breadcrumb
// shows for it. `patterns` are full pathnames (react-router syntax) whose
// LAST param is the id being named — matched against the path up to and
// including that id segment, so `/projects/:id` names the project on
// `/projects/<id>/counters` too. First matching entry wins.
export interface BreadcrumbEntity {
  patterns: string[];
  resolve: (id: string) => Promise<string | null>;
}

type Result<T> = { data: T | null; error: unknown };

const fetchRow = async <T>(query: PromiseLike<Result<T>>): Promise<T | null> => {
  const { data, error } = await query;
  if (error) throw error;
  return data;
};

/** One row through the API, or null when it can't be read (breadcrumbs never fail). */
const apiRow = async <T>(path: string): Promise<T | null> => (await asResult<T>(api.get(path))).data;

const fullName = (row: { first_name: string | null; last_name: string | null } | null) =>
  row ? [row.first_name, row.last_name].filter(Boolean).join(" ") || null : null;

const contractorName = async (contractorId: string | null) =>
  contractorId
    ? fullName(
        API_ENABLED
          ? await apiRow<{ first_name: string | null; last_name: string | null }>(`/contractors/${contractorId}`)
          : await fetchRow(
              supabase.from("contractors").select("first_name, last_name").eq("id", contractorId).maybeSingle(),
            ),
      )
    : null;

const withPrefix = (prefix: string, name: string | null) => (name ? `${prefix} - ${name}` : prefix);

export const BREADCRUMB_ENTITIES: BreadcrumbEntity[] = [
  // ---- tasks (checked before the generic project rules below) ----
  {
    patterns: [
      "/tasks/task/:id",
      "/tasks/:view/task/:id",
      "/tasks/board/:boardId/task/:id",
      "/tasks/board/:boardId/gantt/task/:id",
      "/tasks/board/:boardId/flow/task/:id",
      "/tasks/board/:boardId/types/task/:id",
      "/tasks/department/:departmentId/task/:id",
      "/tasks/space/:spaceId/task/:id",
    ],
    resolve: async (id) =>
      API_ENABLED
        ? ((await asResult(api.post<{ data: { title: string }[] }>("/tasks/lookup", { ids: [id] }))).data?.[0]?.title ??
          null)
        : ((await fetchRow(supabase.schema("tasks").from("tasks").select("title").eq("id", id).maybeSingle()))
            ?.title ?? null),
  },
  {
    patterns: ["/tasks/board/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await asResult(api.post<{ data: { name: string }[] }>("/tasks/boards/lookup", { ids: [id] }))).data?.[0]
            ?.name ?? null)
        : ((await fetchRow(supabase.schema("tasks").from("boards").select("name").eq("id", id).maybeSingle()))?.name ??
          null),
  },
  {
    patterns: ["/tasks/space/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await asResult(api.post<{ data: { name: string }[] }>("/tasks/spaces/lookup", { ids: [id] }))).data?.[0]
            ?.name ?? null)
        : ((await fetchRow(supabase.schema("tasks").from("spaces").select("name").eq("id", id).maybeSingle()))?.name ??
          null),
  },
  {
    patterns: ["/tasks/department/:id", "/settings/permissions/departments/:id"],
    resolve: async (id) => {
      const row = API_ENABLED
        ? await apiRow<{ name: string; name_ar: string | null }>(`/departments/${id}`)
        : await fetchRow(supabase.from("departments").select("name, name_ar").eq("id", id).maybeSingle());
      return row ? row.name_ar ?? row.name : null;
    },
  },

  // ---- operations: boq ----
  {
    patterns: ["/operations/boq/project/:projectId/types/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ name: string }>(`/boq/types/${id}`))?.name ?? null)
        : ((await fetchRow(supabase.schema("boq").from("types").select("name").eq("id", id).maybeSingle()))?.name ??
          null),
  },
  {
    patterns: ["/operations/settings/boq/templates/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ name: string }>(`/boq/template-types/${id}`))?.name ?? null)
        : ((await fetchRow(supabase.schema("boq").from("template_types").select("name").eq("id", id).maybeSingle()))
            ?.name ?? null),
  },

  // ---- shops ----
  {
    patterns: ["/shops/orders/project/:projectId/:id"],
    resolve: async (id) => {
      if (API_ENABLED) {
        const order = await apiRow<{ vendors: { vendor_name: string } | null }>(`/orders/${id}`);
        return order ? withPrefix("طلب", order.vendors?.vendor_name ?? null) : null;
      }
      const order = await fetchRow(
        supabase.from("shop_orders").select("vendor:vendors(vendor_name)").eq("id", id).maybeSingle(),
      );
      return order ? withPrefix("طلب", order.vendor?.vendor_name ?? null) : null;
    },
  },
  {
    patterns: ["/shops/divisions/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ name: string }>(`/shop/divisions/${id}`))?.name ?? null)
        : ((await fetchRow(supabase.from("shop_divisions").select("name").eq("id", id).maybeSingle()))?.name ?? null),
  },
  {
    patterns: ["/shops/categories/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ name: string }>(`/shop/categories/${id}`))?.name ?? null)
        : ((await fetchRow(supabase.from("shop_categories").select("name").eq("id", id).maybeSingle()))?.name ?? null),
  },
  {
    patterns: ["/shops/subcategories/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ name: string }>(`/shop/subcategories/${id}`))?.name ?? null)
        : ((await fetchRow(supabase.from("shop_subcategories").select("name").eq("id", id).maybeSingle()))?.name ??
          null),
  },
  {
    patterns: ["/shops/products/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ name: string }>(`/shop/products/${id}`))?.name ?? null)
        : ((await fetchRow(supabase.from("shop_products").select("name").eq("id", id).maybeSingle()))?.name ?? null),
  },
  {
    patterns: ["/shops/vendors/:id", "/supply-chain/vendors/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ vendor_name: string }>(`/vendors/${id}`))?.vendor_name ?? null)
        : ((await fetchRow(supabase.from("vendors").select("vendor_name").eq("id", id).maybeSingle()))?.vendor_name ??
          null),
  },

  // ---- finance expenses ----
  {
    patterns: ["/finance/bookkeeping/project/:projectId/expense/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ description: string | null }>(`/tasks/linked-records/expense/${id}`))?.description ?? null)
        : ((await fetchRow(supabase.from("project_expenses").select("description").eq("id", id).maybeSingle()))
            ?.description ?? null),
  },
  {
    patterns: ["/finance/company/expense/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ expense: { description: string | null } }>(`/company/expenses/${id}`))?.expense
            .description ?? null)
        : ((await fetchRow(supabase.from("company_expense").select("description").eq("id", id).maybeSingle()))
            ?.description ?? null),
  },

  // ---- project drawings: the folder is named after its map type ----
  {
    patterns: ["/operations/maps/project/:projectId/folder/:id"],
    resolve: async (id) => {
      if (API_ENABLED) return (await apiRow<{ name: string | null }>(`/drawings/folders/${id}`))?.name ?? null;
      const { data: folder, error } = await supabase
        .schema("drawings")
        .from("folders")
        .select("map_type_id")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      if (!folder) return null;
      const { data: mapType, error: typeError } = await supabase
        .from("map_types")
        .select("name")
        .eq("id", folder.map_type_id)
        .maybeSingle();
      if (typeError) throw typeError;
      return mapType?.name ?? null;
    },
  },

  // ---- projects ----
  {
    patterns: [
      "/projects/:id",
      "/execution-management/projects/:id",
      "/finance/treasury/project/:id",
      "/finance/bookkeeping/project/:id",
      "/company/distribute/project/:id",
      "/company/shares/:id",
      "/shops/orders/project/:id",
      "/operations/:section/project/:id",
    ],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ name: string }>(`/projects/${id}`))?.name ?? null)
        : ((await fetchRow(supabase.from("projects").select("name").eq("id", id).maybeSingle()))?.name ?? null),
  },
  {
    patterns: ["/settings/website/projects/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ title_ar: string }>(`/website/projects/${id}`))?.title_ar ?? null)
        : ((await fetchRow(supabase.schema("website").from("projects").select("title_ar").eq("id", id).maybeSingle()))
            ?.title_ar ?? null),
  },

  // ---- people ----
  {
    patterns: ["/settings/permissions/users/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ id: string; full_name: string }[]>("/permissions/users"))?.find((u) => u.id === id)
            ?.full_name ?? null)
        : fullName(await fetchRow(supabase.from("users").select("first_name, last_name").eq("id", id).maybeSingle())),
  },
  {
    patterns: ["/hr/employees/:id", "/company/salaries/:id", "/company/distribute/employee/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? fullName(
            (
              await asResult(
                api.post<{ data: { first_name: string | null; last_name: string | null }[] }>("/employees/names", { ids: [id] }),
              )
            ).data?.[0] ?? null,
          )
        : fullName(
            await fetchRow(supabase.from("employees").select("first_name, last_name").eq("id", id).maybeSingle()),
          ),
  },
  {
    patterns: ["/hr/applicants/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ full_name: string }>(`/hr/applicants/${id}`))?.full_name ?? null)
        : ((await fetchRow(supabase.schema("hr").from("applicants").select("full_name").eq("id", id).maybeSingle()))
            ?.full_name ?? null),
  },
  {
    patterns: ["/hr/job-requests/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ position_title: string }>(`/hr/job-requests/${id}`))?.position_title ?? null)
        : ((
            await fetchRow(
              supabase.schema("hr").from("job_requests").select("position_title").eq("id", id).maybeSingle(),
            )
          )?.position_title ?? null),
  },
  {
    patterns: ["/crm/clients/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? fullName(await apiRow<{ first_name: string | null; last_name: string | null }>(`/clients/${id}`))
        : fullName(await fetchRow(supabase.from("clients").select("first_name, last_name").eq("id", id).maybeSingle())),
  },
  {
    patterns: ["/supply-chain/contractors/:id"],
    resolve: contractorName,
  },

  // ---- settings ----
  {
    patterns: ["/settings/roles/:id", "/settings/permissions/roles/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ name: string }>(`/roles/${id}`))?.name ?? null)
        : ((await fetchRow(supabase.from("roles").select("name").eq("id", id).maybeSingle()))?.name ?? null),
  },
  {
    patterns: ["/settings/project-roles/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ id: string; name: string }[]>("/project-roles"))?.find((r) => r.id === id)?.name ?? null)
        : ((await fetchRow(supabase.from("project_roles").select("name").eq("id", id).maybeSingle()))?.name ?? null),
  },
  {
    patterns: ["/settings/expenses/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ name: string }>(`/expense-categories/${id}`))?.name ?? null)
        : ((await fetchRow(supabase.from("expenses").select("name").eq("id", id).maybeSingle()))?.name ?? null),
  },
  {
    patterns: ["/settings/specializations/:id"],
    resolve: async (id) =>
      API_ENABLED
        ? ((await apiRow<{ name: string }>(`/specialities/${id}`))?.name ?? null)
        : ((await fetchRow(supabase.from("specialities").select("name").eq("id", id).maybeSingle()))?.name ?? null),
  },
];
