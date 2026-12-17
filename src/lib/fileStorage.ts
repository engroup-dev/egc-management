import { api, API_BASE_URL, API_ENABLED as USE_API } from "./apiClient";
import { supabase } from "./supabaseClient";

/**
 * Uploads, deletes and public links for stored files. With VITE_API_URL set
 * they go through the EGC API (egc-api, /api/v1/storage), which checks who
 * may write to each bucket; without it, straight to Supabase Storage as
 * before. Public links from the API use the same path as Supabase's
 * (/storage/v1/object/public/<bucket>/<path>), so code that pulls a path
 * back out of a stored URL works with either.
 */
const encodePath = (path: string) =>
  path.split("/").map(encodeURIComponent).join("/");

export function publicFileUrl(bucket: string, path: string): string {
  if (USE_API) {
    return `${API_BASE_URL}/storage/v1/object/public/${bucket}/${encodePath(path)}`;
  }
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

/**
 * Public link for code that reads the file with fetch(). Always Supabase's:
 * the API sends no CORS headers on its public file route (only on /api/*),
 * so fetch() of its link is refused. Links shown in <img>/<a> don't need them.
 */
export function fetchableFileUrl(bucket: string, path: string): string {
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

/** Stores `file` at `path` (never overwrites). Returns its public link. */
export async function uploadToBucket(
  bucket: string,
  path: string,
  file: Blob,
  contentType?: string,
): Promise<{ path: string; url: string }> {
  const type = contentType || file.type || "application/octet-stream";

  if (USE_API) {
    return api.upload<{ path: string; url: string }>(
      `/storage/${bucket}/${encodePath(path)}`,
      file,
      type,
    );
  }

  const { error } = await supabase.storage
    .from(bucket)
    .upload(path, file, { contentType: type, cacheControl: "3600", upsert: false });
  if (error) throw new Error(error.message);
  return { path, url: publicFileUrl(bucket, path) };
}

/** Deletes files by path. Paths that don't exist are ignored. */
export async function removeFromBucket(bucket: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;

  if (USE_API) {
    await api.delete(`/storage/${bucket}`, { body: { paths } });
    return;
  }

  const { error } = await supabase.storage.from(bucket).remove(paths);
  if (error) throw new Error(error.message);
}
