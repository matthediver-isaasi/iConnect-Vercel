import { build } from "esbuild";
const stubs = {
  useMemberAccess: `export const useMemberAccess=()=>({memberInfo:{id:"member",email:"member@example.invalid",page_tours_seen:{Bookings:true}},memberRole:{show_tours:false},isFeatureExcluded:()=>false});`,
  LayoutContext: `export const useLayoutContext=()=>({hasBanner:false});`,
  TenantBrandingContext: `export const useTenantBranding=()=>({branding:{logoUrl:"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='45'%3E%3Crect width='180' height='45' fill='%23234567'/%3E%3Ctext x='10' y='29' fill='white' font-size='20'%3EForum brand%3C/text%3E%3C/svg%3E"}});`,
  publicClient: `export const publicClient=new Proxy({},{get:(_,name)=>()=>{throw Error("Unexpected public programme call: "+String(name));}});`,
  base44Client: `
    const read=async name=>{const r=await fetch('/api/fixture/'+name);if(!r.ok)throw Error('Fixture read failed');return r.json()};
    export const base44={entities:{Booking:{filter:()=>read('bookings')},Event:{list:()=>read('events')},SystemSettings:{list:()=>read('settings')}}};`,
  PageTour: `export default function PageTour(){return null}`,
  TourButton: `export default function TourButton(){return null}`,
  TransferTicketDialog: `import React from 'react';export default function TransferTicketDialog({open}){return open?React.createElement('div',{'role':'dialog','aria-label':'Transfer ticket fixture'},'Transfer ticket'):null}`,
  ChangeZoomDialog: `export default function ChangeZoomDialog(){throw Error('Unexpected Zoom controls')}`,
};
export async function bundleBookingUi({ page = false, browser = false } = {}) {
  return build({
    ...(browser ? {
      stdin: { contents: `
        import React from 'react';import {createRoot} from 'react-dom/client';
        import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
        import {MemoryRouter} from 'react-router-dom';
        import Bookings from './client/src/pages/Bookings.jsx';
        const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
        createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/Bookings']}><Bookings/></MemoryRouter></QueryClientProvider>);
      `, loader: "jsx", resolveDir: process.cwd() },
    } : { entryPoints: [page ? "client/src/pages/Bookings.jsx" : "client/src/components/booking/BookingProgramme.jsx"] }),
    bundle: true, write: false, jsx: "automatic",
    ...(browser ? { format: "iife", platform: "browser", define: { "process.env.NODE_ENV": '"test"' } }
      : { format: "cjs", platform: "node", packages: "external" }),
    alias: { "@": `${process.cwd()}/client/src` },
    plugins: [{ name: "isolated-booking-boundaries", setup(builder) {
      builder.onResolve({ filter: /(?:^|\/)(?:useMemberAccess|LayoutContext|TenantBrandingContext|publicClient|base44Client|PageTour|TourButton|TransferTicketDialog|ChangeZoomDialog)(?:\.[jt]sx?)?$/ },
        args => ({ path: args.path.split("/").at(-1).replace(/\.[jt]sx?$/, ""), namespace: "booking-fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "booking-fixture" }, args => ({ contents: stubs[args.path], loader: "jsx", resolveDir: process.cwd() }));
    } }],
  });
}
