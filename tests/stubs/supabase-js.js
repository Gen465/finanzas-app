// Test stub for @supabase/supabase-js: a signed-in owner session, no network.
(function () {
  const session = { access_token: 'test-token', user: { email: 'owner@example.test' } };
  window.supabase = {
    createClient() {
      return {
        functions: { invoke: async (name, opts) => { (window.__fnCalls = window.__fnCalls || []).push({ name, opts }); return window.__fnReply ? window.__fnReply(name, opts) : { data: { ok: true, tickers: [], errors: [] }, error: null }; } },
        auth: {
          getSession: async () => ({ data: { session } }),
          getUser: async () => ({ data: { user: session.user } }),
          onAuthStateChange(cb) { setTimeout(() => cb('INITIAL_SESSION', session), 0); return { data: { subscription: { unsubscribe() {} } } }; },
          passkey: {
            list: async () => ({ data: [{ id: 'pk-1', friendly_name: 'Test passkey', created_at: '2026-01-01' }], error: null }),
            delete: async () => ({ error: null }),
          },
          registerPasskey: async () => ({ data: { id: 'pk-2' }, error: null }),
          signInWithPasskey: async () => ({ data: {}, error: null }),
          signInWithOtp: async () => ({ error: null }),
          verifyOtp: async () => ({ error: null }),
          signOut: async () => ({ error: null }),
        },
      };
    },
  };
})();
