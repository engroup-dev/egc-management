export interface MergeContractorsInput {
  survivorId: string;
  loserId: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phoneNumber: string | null;
  whatsappNumber: string | null;
  bankId: string | null;
  bankNumber: string | null;
  bankHolderName: string | null;
}

// The arguments for the merge_contractors RPC.
//
// p_bank_id is a uuid: an empty bank must be left out (the function's
// default is NULL), never sent as "". "" can't be read as a uuid, so
// PostgREST rejected the whole call (22P02) and every merge whose result
// had no bank failed, from August 2026 until 2026-12-08.
// The text fields keep sending "" for missing values, as they always have.
export function mergeContractorsArgs(input: MergeContractorsInput, userId: string) {
  return {
    p_survivor_id: input.survivorId,
    p_loser_id: input.loserId,
    p_first_name: input.firstName,
    p_last_name: input.lastName ?? "",
    p_email: input.email ?? "",
    p_phone_number: input.phoneNumber ?? "",
    p_whatsapp_number: input.whatsappNumber ?? "",
    ...(input.bankId ? { p_bank_id: input.bankId } : {}),
    p_bank_number: input.bankNumber ?? "",
    p_bank_holder_name: input.bankHolderName ?? "",
    // The function uses auth.uid() regardless; this only has to be a uuid.
    p_created_by: userId,
  };
}
