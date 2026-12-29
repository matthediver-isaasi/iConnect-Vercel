/**
 * The server's Supabase client factory. Use it instead of importing
 * createClient from the package, so database errors never say "tenant".
 */
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { workspaceWordingFetch } from './workspaceWording.js';

export function createClient(url, key, options = {}) {
  return createSupabaseClient(url, key, {
    ...options,
    global: { ...options.global, fetch: workspaceWordingFetch(options.global?.fetch) },
  });
}
