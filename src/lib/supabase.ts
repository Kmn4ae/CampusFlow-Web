import { createClient } from "@supabase/supabase-js";

// Placeholders keep import from throwing when env is empty (tests, first checkout); real calls just fail.
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL || "http://localhost:54321",
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || "placeholder-publishable-key",
);
