import React from "react";
import { Button } from "@/components/ui/button";
import { Sparkles } from "lucide-react";
import { useQuery } from "@tanstack/react-query";

export default function TourButton({ onClick }) {
  // New (self-serve) workspaces use Show me around instead of these older tours.
  const { data } = useQuery({
    queryKey: ['standard-tours', 'guided'],
    queryFn: async () => {
      const response = await fetch('/api/tenant/tours', { credentials: 'include' });
      return response.ok ? response.json() : null;
    },
    retry: false,
    staleTime: 5 * 60_000,
  });
  if (data?.guided) return null;
  return (
    <Button
      onClick={onClick}
      variant="outline"
      size="sm"
      className="gap-2 border-purple-200 bg-gradient-to-r from-purple-50 to-blue-50 hover:from-purple-100 hover:to-blue-100"
      id="page-tour-button"
    >
      <Sparkles className="w-4 h-4 text-purple-600" />
      <span className="text-purple-700 font-medium">Page Tour</span>
    </Button>
  );
}