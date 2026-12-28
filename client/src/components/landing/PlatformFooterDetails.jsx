/** isaasi's company details, for iConnect's own pages only. Never use on a tenant's site. */
export default function PlatformFooterDetails({ className = "" }) {
  return (
    <div className={`flex flex-wrap justify-between gap-4 text-sm text-muted-foreground ${className}`} data-testid="footer-company-details">
      <div>
        <p>© 2025-2027 isaasi. All rights reserved.</p>
        <p>UK Registered Company No. 16286861</p>
      </div>
      <address className="not-italic sm:text-right">
        <p className="font-semibold text-foreground">Get in Touch</p>
        <p><a href="mailto:hello@isaasi.co.uk" className="hover:text-primary" data-testid="link-footer-email">hello@isaasi.co.uk</a></p>
        <p><a href="tel:+442045724258" className="hover:text-primary" data-testid="link-footer-phone">+44 (0) 20 4572 4258</a></p>
      </address>
    </div>
  );
}
