import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { adminFetch } from "@/lib/adminFetch";

export const ADMIN_RETURN_KEY = "admin-return";

/**
 * For /admin pages reached from a link: signs the visitor in first and brings
 * them back. Returns the signed-in workspace, or null while checking.
 */
export function useAdminSignIn() {
  const navigate = useNavigate();
  const [session, setSession] = useState(null);

  useEffect(() => {
    let current = true;
    const leave = () => {
      sessionStorage.setItem(ADMIN_RETURN_KEY, window.location.pathname + window.location.search);
      navigate("/admin/login");
    };
    (async () => {
      try {
        const response = await adminFetch("/api/auth/tenant-user-me");
        const data = response.ok ? await response.json() : null;
        if (!current) return;
        if (data?.authenticated && data.tenantUser) setSession({ user: data.tenantUser, tenant: data.tenant });
        else leave();
      } catch {
        if (current) leave();
      }
    })();
    return () => { current = false; };
  }, [navigate]);

  return session;
}
