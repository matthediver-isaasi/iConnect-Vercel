import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { finderGroups } from '@/lib/portalNav';

/** Member/Admin switch. It changes only which links are listed. */
export function PortalNavModeSwitch({ mode, onChange }) {
  return (
    <div role="tablist" aria-label="Navigation" data-tour="portal-mode" className="flex gap-1 rounded-lg bg-slate-100 p-1 mb-3 group-data-[collapsible=icon]:hidden">
      {[['member', 'Member'], ['admin', 'Admin']].map(([value, label]) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={mode === value}
          onClick={() => onChange(value)}
          className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium ${mode === value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
          data-testid={`button-nav-mode-${value}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Find a page, among only the links this person can already see. */
export function PortalNavFinder({ memberItems, adminItems }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.defaultPrevented) {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const go = (page) => {
    setOpen(false);
    if (!page.isExternal) navigate(page.url);
    else if (page.openInNewTab) window.open(page.url, '_blank', 'noopener');
    else window.location.assign(page.url);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mb-3 flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-500 group-data-[collapsible=icon]:hidden"
        data-testid="button-nav-finder"
        data-tour="portal-finder"
      >
        <Search className="h-4 w-4" />
        Find a page…
      </button>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <DialogTitle className="sr-only">Find a page</DialogTitle>
        <DialogDescription className="sr-only">Type to search the pages in your menu</DialogDescription>
        <CommandInput placeholder="Find a page…" />
        <CommandList>
          <CommandEmpty>No pages found.</CommandEmpty>
          {finderGroups(memberItems, adminItems).map((section) => (
            <CommandGroup key={section.heading} heading={section.heading}>
              {section.pages.map((page) => (
                <CommandItem
                  key={`${section.heading}-${page.group || ''}-${page.title}`}
                  value={`${section.heading} ${page.group || ''} ${page.title}`}
                  onSelect={() => go(page)}
                >
                  <span className="flex-1">{page.title}</span>
                  {page.group && <span className="text-xs text-slate-500">{page.group}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandDialog>
    </>
  );
}
