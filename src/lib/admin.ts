import { createClient } from "@/lib/supabase/client";

// Deletes a row unless other rows still point at it. Returns an error message, or null on success.
export async function deleteUnlessUsed(table: string, id: string, usedBy: [table: string, column: string][]): Promise<string | null> {
  const sb: any = createClient();
  for (const [t, col] of usedBy) {
    const { data } = await sb.from(t).select("id").eq(col, id).limit(1);
    if (data?.length) return `Can't delete: still used by ${t.replace("_", " ")}.`;
  }
  const { error } = await sb.from(table).delete().eq("id", id);
  return error ? error.message : null;
}
