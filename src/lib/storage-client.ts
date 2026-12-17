import { supabase } from "./supabaseClient";
import type { Tables } from "./supabase";
import { api, API_ENABLED } from "./apiClient";
import { publicFileUrl, uploadToBucket } from "./fileStorage";

type UploadEntity =
  | "round"
  | "quote"
  | "contract"
  | "payment_request"
  | "payment_penalty"
  | "employee"
  | "project"
  | "task"
  | "contractor_penalty"
  | "agreement";

interface UploadFileOptions {
  file: File;
  bucket?: string;

  entityType: UploadEntity;
  entityId: string;

  title?: string;

  isPublic?: boolean;
}

export async function uploadFile({
  file,
  entityType,
  entityId,
  title,
  bucket = "attachments",
  isPublic = false,
}: UploadFileOptions) {
  // safer filename
  const extension = file.name.split(".").pop();
  const cleanName = file.name.replace(/\s+/g, "-");
  const fileName = `${crypto.randomUUID()}.${extension}`;

  // final storage path
  const path = `${entityType}/${entityId}/${fileName}`;

  // The API records the signed-in user as the uploader itself.
  if (API_ENABLED) {
    await uploadToBucket(bucket, path, file);
    const { data: attachment } = await api.post<{ data: Tables<"attachments"> }>("/attachments", {
      entity_type: entityType,
      entity_id: entityId,
      title: title || cleanName,
      file_name: cleanName,
      file_path: path,
      mime_type: file.type,
      file_size: file.size,
    });
    return { attachment, path, url: isPublic ? publicFileUrl(bucket, path) : null };
  }

  // upload to storage
  const { error: uploadError } = await supabase.storage
    .from(bucket)
    .upload(path, file, {
      cacheControl: "3600",
      upsert: false,
    });

  if (uploadError) {
    throw new Error(uploadError.message);
  }

  // optional public url
  let url: string | null = null;

  if (isPublic) {
    const { data } = supabase.storage.from(bucket).getPublicUrl(path);

    url = data.publicUrl;
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("no user");
  }

  // save attachment record
  const { data: attachment, error: dbError } = await supabase
    .from("attachments")
    .insert([
      {
        entity_type: entityType,
        entity_id: entityId,
        title: title || cleanName,
        file_name: cleanName,
        file_path: path,
        mime_type: file.type,
        file_size: file.size,
        uploaded_by: user?.id,
      },
    ])
    .select("*")
    .single();

  if (dbError) {
    throw new Error(dbError.message);
  }

  return {
    attachment,
    path,
    url,
  };
}
