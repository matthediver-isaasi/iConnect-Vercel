import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { setActiveTenantId } from "@/api/base44Client";
import { adminFetch } from "@/lib/adminFetch";
import AdminPageShell from "@/components/admin/AdminPageShell";

export default function AdminPaymentAttention() {
  const navigate = useNavigate();
  const [tenant, setTenant] = useState(null);

  useEffect(() => {
    fetch('/api/auth/tenant-user-me', { credentials: 'include' })
      .then(response => (response.ok ? response.json() : null))
      .then(data => {
        if (data?.authenticated && data.tenantUser) {
          setActiveTenantId(data.tenant?.id);
          setTenant(data.tenant);
        } else navigate('/admin/login');
      })
      .catch(() => navigate('/admin/login'));
  }, [navigate]);

  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ['/api/admin/payment-attention', tenant?.id],
    queryFn: async () => {
      const response = await adminFetch('/api/admin/payment-attention', { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch payment records');
      return response.json();
    },
    enabled: !!tenant,
  });
  const items = data?.items || [];

  return (
    <AdminPageShell title="Payments needing attention"
      intro="Payment records the automated checks cannot finish on their own." loading={!tenant}>
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching} data-testid="button-refresh-attention">
          <RefreshCw className={`w-4 h-4 mr-2 ${isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>
      <Card>
        {isError ? (
          <CardContent className="py-12 text-center text-destructive" role="alert">
            The list could not be loaded. Refresh to try again; this does not mean nothing is waiting.
          </CardContent>
        ) : !data ? (
          <CardContent className="py-12 text-center text-muted-foreground">Loading…</CardContent>
        ) : !items.length ? (
          <CardContent className="py-12 text-center" data-testid="text-attention-empty">
            No payment records are waiting.
          </CardContent>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Record</TableHead>
                  <TableHead>Why</TableHead>
                  <TableHead>What to do</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map(item => (
                  <TableRow key={item.id} data-testid={`row-attention-${item.id}`}>
                    <TableCell className="min-w-44 align-top">
                      <div className="font-medium">{item.name}</div>
                      <div className="text-sm text-muted-foreground">{item.type} · {item.provider}</div>
                      {item.updatedAt && (
                        <div className="text-sm text-muted-foreground">
                          Updated {new Date(item.updatedAt).toLocaleDateString('en-GB', { dateStyle: 'medium' })}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="min-w-64 align-top">{item.reason}</TableCell>
                    <TableCell className="min-w-64 align-top">{item.nextAction}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>
    </AdminPageShell>
  );
}
