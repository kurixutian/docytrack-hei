// Explicit opt-in only: a missing Supabase URL must fail loudly, not fall back to the open demo.
export const isLocalMode = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
