// shortcut: a missing/placeholder Supabase URL falls back to the browser-only demo (needed for the Render demo
// when NEXT_PUBLIC_LOCAL_MODE isn't set in its dashboard). Remove the fallback once the deploy uses real Supabase.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
export const isLocalMode = process.env.NEXT_PUBLIC_LOCAL_MODE === "true" || !url || url.includes("your-project");
