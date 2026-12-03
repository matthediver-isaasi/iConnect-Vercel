import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { registrationGroupMatches } from "../shared/eventRegistrationSearch.mjs";
import {
  normalizeGroupPayment,
  normalizeGroupPricePaid,
  normalizeGroupTicketPrices,
} from "../api/reports/_pricePaid.js";

/*
 * Task 4733 browser coverage is fixture-only. Every API/Supabase request is
 * intercepted, non-shell writes are rejected, and no tenant or database is
 * contacted.
 */

const APP_ORIGIN = new URL(
  process.env.PLAYWRIGHT_BASE_URL
    || (process.env.REPLIT_DEV_DOMAIN
      ? `https://${process.env.REPLIT_DEV_DOMAIN}`
      : "http://127.0.0.1:5000"),
).origin;

const TENANT = {
  id: "tenant-price-paid",
  name: "Price Paid fixture",
  slug: "price-paid-fixture",
};

const ADMIN = {
  id: "admin-price-paid",
  email: "price-paid-admin@example.invalid",
  first_name: "Price",
  last_name: "Administrator",
  tenant_id: TENANT.id,
  organization_id: null,
  role_id: "role-price-paid",
  member_excluded_features: [],
  is_team_member: true,
  sessionRole: {
    status: "ready",
    member_id: "admin-price-paid",
    tenant_id: TENANT.id,
    role_id: "role-price-paid",
    role: {
      id: "role-price-paid",
      name: "Price Paid administrator",
      excluded_features: [],
    },
  },
};

const EVENT = {
  id: "event-price-paid",
  title: "Price Paid Workshop",
  start_date: "2026-10-15T09:00:00.000Z",
  end_date: "2026-10-15T16:00:00.000Z",
  internal_reference: "PP-4733",
  is_complex: false,
};

function attendee({
  id,
  firstName,
  lastName,
  email,
  ticketPrice,
  pricePaid,
  pricePaidStatus,
  ticketClassName = "Standard",
  ticketPriceStatus,
  paymentMethod,
  createdAt = "2026-09-01T12:00:00.000Z",
}) {
  return {
    id,
    attendee_first_name: firstName,
    attendee_last_name: lastName,
    attendee_email: email,
    ticket_class_name: ticketClassName,
    ticket_price: ticketPrice,
    ticket_price_status: ticketPriceStatus,
    price_paid: pricePaid,
    price_paid_status: pricePaidStatus,
    payment_method: paymentMethod || (pricePaidStatus === "pending" ? "public_invoice_po" : "card"),
    booking_reference: `REF-${id}`,
    status: "confirmed",
    created_at: createdAt,
    third_party_consent: false,
    badge: true,
  };
}

function bookingGroup(row, overrides = {}) {
  const payment = overrides.groupPayment || {};
  return {
    groupRef: overrides.groupRef ?? null,
    isGroup: overrides.isGroup ?? false,
    attendeeCount: overrides.attendeeCount ?? 1,
    eventTitle: EVENT.title,
    internalReference: EVENT.internal_reference,
    eventId: EVENT.id,
    isComplexEvent: overrides.isComplexEvent ?? false,
    eventStartDate: EVENT.start_date,
    eventEndDate: EVENT.end_date,
    hasZoom: false,
    hasTeams: false,
    hasAttendance: false,
    booker: overrides.booker ?? null,
    credits: overrides.credits ?? {
      amount: 0,
      currency: null,
      status: "confirmed",
      breakdown: [],
    },
    groupPayment: {
      ticketTotal: payment.ticketTotal ?? row.ticket_price,
      totalCost: payment.totalCost ?? row.price_paid ?? row.ticket_price,
      totalAfterDiscount: payment.totalAfterDiscount ?? row.ticket_price,
      discount: payment.discount ?? 0,
      offerDiscount: 0,
      codeDiscount: 0,
      discountCode: null,
      voucherAmount: 0,
      trainingFundAmount: 0,
      accountAmount: 0,
      paymentMethod: row.payment_method,
      purchaseOrderNumber: null,
      poToFollow: false,
      stripePaymentIntentId: row.payment_method === "card" ? `pi_${row.id}` : null,
      xeroInvoiceNumber: null,
      xeroInvoiceId: null,
      xeroInvoiceError: null,
      bookingReference: row.booking_reference,
      ...payment,
    },
    attendees: overrides.attendees || [row],
  };
}

const NET_ATTENDEE = attendee({
  id: "nettie",
  firstName: "Nettie",
  lastName: "Net",
  email: "nettie@example.invalid",
  ticketPrice: 25,
  pricePaid: 18.25,
  pricePaidStatus: "net",
});
const PENDING_ATTENDEE = attendee({
  id: "penny",
  firstName: "Penny",
  lastName: "Pending",
  email: "penny@example.invalid",
  ticketPrice: 40,
  pricePaid: 40,
  pricePaidStatus: "pending",
});

function financialFixtureGroups() {
  const make = (details, payment, overrides) => {
    const row = attendee({
      email: `${details.id}@example.invalid`,
      firstName: details.firstName,
      lastName: details.lastName || "Fixture",
      pricePaidStatus: details.pricePaidStatus || "net",
      ticketClassName: details.ticketClassName,
      paymentMethod: details.paymentMethod,
      ...details,
    });
    return bookingGroup(row, { groupPayment: payment, ...overrides });
  };

  const fullCode = make(
    { id: "full-code", firstName: "Fully Code", ticketPrice: 60, pricePaid: 0 },
    {
      ticketTotal: 60,
      totalCost: 60,
      totalAfterDiscount: 0,
      discount: 60,
      codeDiscount: 60,
      discountCode: "FULL60",
    },
  );
  const partial = make(
    { id: "partial", firstName: "Partial", ticketPrice: 100, pricePaid: 60 },
    {
      ticketTotal: 100,
      totalCost: 100,
      totalAfterDiscount: 80,
      discount: 20,
      codeDiscount: 20,
      voucherAmount: 15,
      trainingFundAmount: 5,
      discountCode: "LESS20",
    },
  );
  const noDiscount = make(
    { id: "no-discount", firstName: "No Discount", ticketPrice: 45, pricePaid: 45 },
    { ticketTotal: 45, totalCost: 45, totalAfterDiscount: 45 },
  );
  const unavailable = make(
    {
      id: "unavailable",
      firstName: "Legacy Unavailable",
      ticketPrice: 35,
      pricePaid: null,
      pricePaidStatus: "unavailable",
    },
    { ticketTotal: 35, totalCost: 35, totalAfterDiscount: 35 },
  );
  const pending = make(
    {
      id: "pending-expanded",
      firstName: "Invoice Pending",
      ticketPrice: 50,
      pricePaid: 50,
      pricePaidStatus: "pending",
      paymentMethod: "public_invoice_po",
    },
    { ticketTotal: 50, totalCost: 50, totalAfterDiscount: 50, paymentMethod: "public_invoice_po" },
  );
  const complex = make(
    { id: "complex-applied", firstName: "Complex Applied", ticketPrice: 120, pricePaid: 75 },
    {
      ticketTotal: 120,
      totalCost: 90,
      totalAfterDiscount: 90,
      discount: 30,
      codeDiscount: 30,
      voucherAmount: 10,
      trainingFundAmount: 5,
      discountCode: "ALREADY30",
    },
    { isComplexEvent: true },
  );

  const groupA = attendee({
    id: "group-a",
    firstName: "Grouped",
    lastName: "Alpha",
    email: "group-a@example.invalid",
    ticketPrice: 30,
    pricePaid: 20,
    pricePaidStatus: "net",
  });
  const groupB = attendee({
    id: "group-b",
    firstName: "Grouped",
    lastName: "Beta",
    email: "group-b@example.invalid",
    ticketPrice: 70,
    pricePaid: 40,
    pricePaidStatus: "net",
  });
  const grouped = bookingGroup(groupA, {
    groupRef: "GROUP-PRICE",
    isGroup: true,
    attendeeCount: 2,
    attendees: [groupA, groupB],
    groupPayment: {
      ticketTotal: 100,
      totalCost: 100,
      totalAfterDiscount: 90,
      discount: 10,
      codeDiscount: 10,
      discountCode: "GROUP10",
      voucherAmount: 20,
      trainingFundAmount: 10,
    },
  });

  return [fullCode, partial, noDiscount, complex, grouped, pending, unavailable];
}

function paginationFixtureGroups() {
  return Array.from({ length: 27 }, (_, index) => {
    const number = String(index + 1).padStart(2, "0");
    const row = attendee({
      id: `page-${number}`,
      firstName: "Pagination",
      lastName: `Person ${number}`,
      email: `page-${number}@example.invalid`,
      ticketPrice: 10,
      pricePaid: 10,
      pricePaidStatus: "net",
      ticketClassName: "Pagination Cohort",
    });
    return bookingGroup(row, {
      groupPayment: { ticketTotal: 10, totalCost: 10, totalAfterDiscount: 10 },
      credits: {
        amount: 1,
        currency: "GBP",
        status: "confirmed",
        breakdown: [{
          type: "refund",
          provider: "stripe",
          providerId: `re_page_${number}`,
          amount: 1,
          currency: "GBP",
          status: "confirmed",
          operationKey: `pagination-${number}`,
        }],
      },
    });
  });
}

function creditFixtureGroups() {
  const makeAttendee = (id, firstName, options = {}) => attendee({
    id,
    firstName,
    lastName: options.lastName || "Credit",
    email: `${id}@example.invalid`,
    ticketPrice: options.ticketPrice || 50,
    pricePaid: options.pricePaid ?? 50,
    pricePaidStatus: "net",
    ticketClassName: options.ticketClassName || "Credit fixture",
  });
  const evidence = (type, provider, providerId, amount, currency, operationKey) => ({
    type,
    provider,
    providerId,
    amount,
    currency,
    status: "confirmed",
    operationKey,
  });

  const singleton = makeAttendee("credit-single", "Single");
  const standardA = makeAttendee("credit-standard-a", "Standard Alpha");
  const standardB = makeAttendee("credit-standard-b", "Standard Beta");
  const complexA = makeAttendee("credit-complex-a", "Complex Alpha");
  const complexB = makeAttendee("credit-complex-b", "Complex Beta");
  const pending = makeAttendee("credit-pending", "Pending");

  return [
    bookingGroup(singleton, {
      credits: {
        amount: 12,
        currency: "GBP",
        status: "confirmed",
        breakdown: [evidence("refund", "stripe", "re_single", 12, "GBP", "single-refund")],
      },
    }),
    bookingGroup(standardA, {
      groupRef: "STANDARD-CREDIT",
      isGroup: true,
      attendeeCount: 2,
      attendees: [standardA, standardB],
      credits: {
        amount: 20,
        currency: "GBP",
        status: "confirmed",
        breakdown: [
          evidence("refund", "stripe", "re_group", 20, "GBP", "group-reversal"),
          evidence("credit_note", "xero", "cn_group", 20, "GBP", "group-reversal"),
        ],
      },
    }),
    bookingGroup(complexA, {
      groupRef: "COMPLEX-CREDIT",
      isGroup: true,
      isComplexEvent: true,
      attendeeCount: 2,
      attendees: [complexA, complexB],
      booker: {
        first_name: "External",
        last_name: "Booker",
        email: "external-booker@example.invalid",
      },
      credits: {
        amount: 7.5,
        currency: "USD",
        status: "confirmed",
        breakdown: [evidence("credit_note", "xero", "cn_complex", 7.5, "USD", "complex-credit")],
      },
    }),
    bookingGroup(pending, {
      credits: {
        amount: null,
        currency: "GBP",
        status: "pending",
        breakdown: [{
          type: "refund",
          provider: "stripe",
          providerId: "re_pending",
          amount: null,
          currency: "GBP",
          status: "pending",
          operationKey: "pending-refund",
        }],
      },
    }),
  ];
}

function currencyCreditFixtureGroups() {
  const make = (id, firstName, amount, currency) => {
    const row = attendee({
      id,
      firstName,
      lastName: "Currency",
      email: `${id}@example.invalid`,
      ticketPrice: 20,
      pricePaid: 20,
      pricePaidStatus: "net",
    });
    return bookingGroup(row, {
      credits: {
        amount,
        currency,
        status: "confirmed",
        breakdown: [{
          type: "refund",
          provider: "stripe",
          providerId: `re_${id}`,
          amount,
          currency,
          status: "confirmed",
          operationKey: `${id}-refund`,
        }],
      },
    });
  };
  return [
    make("credit-jpy", "Yen", 1200, "JPY"),
    make("credit-kwd", "Dinar", 1.234, "KWD"),
    make("credit-no-currency", "Unknown", 9, null),
  ];
}

function publicInvoiceOfferGroups() {
  const makeGroup = ({
    groupRef,
    prefix,
    attendeeCount,
    attendeePricePaid,
    discount,
    totalAfterDiscount,
  }) => {
    const attendees = Array.from({ length: attendeeCount }, (_, index) => attendee({
      id: `${prefix}-${index + 1}`,
      firstName: prefix === "bogo" ? "BOGO" : "Bulk",
      lastName: `Attendee ${index + 1}`,
      email: `${prefix}-${index + 1}@example.invalid`,
      ticketPrice: 100,
      pricePaid: attendeePricePaid,
      pricePaidStatus: "pending",
      ticketClassName: prefix === "bogo" ? "BOGO Offer" : "Bulk Offer",
      paymentMethod: "public_invoice_po",
    }));
    return bookingGroup(attendees[0], {
      groupRef,
      isGroup: true,
      attendeeCount,
      attendees,
      groupPayment: {
        ticketTotal: attendeeCount * 100,
        totalCost: totalAfterDiscount,
        totalAfterDiscount,
        discount,
        offerDiscount: discount,
        codeDiscount: 0,
        paymentMethod: "public_invoice_po",
      },
    });
  };

  return [
    makeGroup({
      groupRef: "BOGO-PO",
      prefix: "bogo",
      attendeeCount: 2,
      attendeePricePaid: 50,
      discount: 100,
      totalAfterDiscount: 100,
    }),
    makeGroup({
      groupRef: "BULK-PO",
      prefix: "bulk",
      attendeeCount: 3,
      attendeePricePaid: 80,
      discount: 60,
      totalAfterDiscount: 240,
    }),
  ];
}

function legacyPublicInvoiceOfferGroups() {
  return [
    {
      groupRef: "LEGACY-BOGO-PO",
      prefix: "legacy-bogo",
      attendeeCount: 2,
      attendeePricePaid: 50,
      totalAfterDiscount: 100,
      ticketClassName: "Legacy BOGO Offer",
    },
    {
      groupRef: "LEGACY-BULK-PO",
      prefix: "legacy-bulk",
      attendeeCount: 3,
      attendeePricePaid: 80,
      totalAfterDiscount: 240,
      ticketClassName: "Legacy Bulk Offer",
    },
  ].map((fixture) => {
    const attendees = Array.from({ length: fixture.attendeeCount }, (_, index) => attendee({
      id: `${fixture.prefix}-${index + 1}`,
      firstName: fixture.prefix === "legacy-bogo" ? "Legacy BOGO" : "Legacy Bulk",
      lastName: `Attendee ${index + 1}`,
      email: `${fixture.prefix}-${index + 1}@example.invalid`,
      ticketPrice: null,
      ticketPriceStatus: "unavailable_gross_snapshot",
      pricePaid: fixture.attendeePricePaid,
      pricePaidStatus: "pending",
      ticketClassName: fixture.ticketClassName,
      paymentMethod: "public_invoice_po",
    }));
    return bookingGroup(attendees[0], {
      groupRef: fixture.groupRef,
      isGroup: true,
      attendeeCount: fixture.attendeeCount,
      attendees,
      groupPayment: {
        ticketTotal: null,
        totalCost: fixture.totalAfterDiscount,
        totalAfterDiscount: fixture.totalAfterDiscount,
        discount: null,
        offerDiscount: null,
        codeDiscount: 0,
        totalsStatus: "unavailable_gross_snapshot",
        paymentMethod: "public_invoice_po",
      },
    });
  });
}

function json(route, body, status = 200) {
  return route.fulfill({
    status,
    contentType: "application/json",
    headers: { "Cache-Control": "private, no-store" },
    body: JSON.stringify(body),
  });
}

async function installFixture(page, { bookingGroups, waitingEntries = [], events = [EVENT], paymentSettings = [], paymentSettingsStatus = 200, attendance = false, cpdReplay = false } = {}) {
  const state = { writes: [], unexpectedExternal: [], reportRequests: [], failReport: false, waitingEntries };
  const reportGroups = bookingGroups
    || [bookingGroup(NET_ATTENDEE), bookingGroup(PENDING_ATTENDEE)];

  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    URL.parse ??= (value, base) => {
      try { return new URL(value, base); } catch { return null; }
    };
  });
  await page.context().routeWebSocket("**/realtime/v1/websocket*", (socket) => {
    socket.onMessage(() => {});
  });
  await page.context().route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();

    if (url.hostname.endsWith(".supabase.co")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "content-range": "0-0/0" },
        body: "[]",
      });
    }
    if (url.origin !== APP_ORIGIN) {
      if (["fonts.googleapis.com", "fonts.gstatic.com", "cdnjs.cloudflare.com",
        "js.stripe.com", "va.vercel-scripts.com", "teeone.pythonanywhere.com"].includes(url.hostname)) {
        return route.fulfill({ status: 204, body: "" });
      }
      state.unexpectedExternal.push(`${method} ${url.href}`);
      return route.abort("blockedbyclient");
    }
    if (!url.pathname.startsWith("/api/")) return route.continue();

    // The portal shell persists the current page; keep this isolated write
    // local while rejecting all report-affecting writes.
    if (method === "PATCH" && url.pathname === `/api/entities/Member/${ADMIN.id}`) {
      return json(route, ADMIN);
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
      state.writes.push(`${method} ${url.pathname}`);
      return json(route, { error: "Read-only Price Paid fixture" }, 599);
    }

    if (url.pathname === "/api/auth/me") return json(route, ADMIN);
    if (cpdReplay && url.pathname === "/api/admin/event-cpd-points-replay") return json(route, { replays: [] });
    if (url.pathname === "/api/entities/SystemSettings") return json(route, paymentSettings, paymentSettingsStatus);
    if (url.pathname === "/api/auth/tenant-user-me") return json(route, { authenticated: false }, 401);
    if (url.pathname === "/api/reports/event-registration-report") {
      if (url.searchParams.get("generate") === "true") {
        state.reportRequests.push(Object.fromEntries(url.searchParams));
        if (state.failReport) return json(route, { error: 'Search temporarily unavailable' }, 500);
        return json(route, {
          events,
          waitingEntries: state.waitingEntries,
          bookingGroups: reportGroups.filter(group => registrationGroupMatches(group, url.searchParams.get('name'), url.searchParams.get('email'))),
          organizations: {},
          summary: {},
          hasZoomForSelectedEvents: false,
          hasTeamsForSelectedEvents: false,
          hasAttendanceForSelectedEvents: attendance,
        });
      }
      return json(route, { events });
    }

    if (url.pathname.startsWith("/api/entities/Role/")) return json(route, ADMIN.sessionRole.role);
    if (url.pathname === "/api/entities/Role") return json(route, [ADMIN.sessionRole.role]);
    if (url.pathname === "/api/entities/Member") return json(route, [ADMIN]);
    if (url.pathname.startsWith("/api/entities/Member/")) return json(route, ADMIN);
    if (url.pathname === "/api/entities/Form"
      || url.pathname === "/api/entities/PortalMenu"
      || url.pathname === "/api/entities/RoleAccessItem"
      || url.pathname === "/api/entities/SystemSettings"
      || url.pathname === "/api/entities/MemberGroupAssignment"
      || url.pathname === "/api/entities/Booking"
      || url.pathname === "/api/entities/PageBanner"
      || url.pathname === "/api/entities/ResourceCategory"
      || url.pathname === "/api/entities/PreferenceField"
      || url.pathname === "/api/public/microsites"
      || url.pathname === "/api/public/navigation-items"
      || url.pathname === "/api/public/banners"
      || url.pathname === "/api/public/typography-styles"
      || url.pathname === "/api/entities/TypographyStyle"
      || url.pathname === "/api/public/installed-fonts"
      || url.pathname === "/api/zoom/webinars"
      || url.pathname === "/api/bookmarks"
      || url.pathname === "/api/bookmarks/enriched") return json(route, []);
    if (url.pathname === "/api/custom-objects") return json(route, { objects: [], total: 0 });
    if (url.pathname === "/api/communication/inbox/unread-count") return json(route, { unreadCount: 0 });
    if (url.pathname === "/api/admin/form-submissions/stats") return json(route, {});
    if (url.pathname === "/api/public/article-settings") return json(route, {});
    if (url.pathname === "/api/public/favicon-url") return json(route, { faviconUrl: null });
    if (url.pathname === "/api/public/platform-defaults") return json(route, {});
    if (url.pathname === "/api/public/ai-help-persona") return json(route, { enabled: false });
    if (url.pathname === "/api/public/form-consent-message") return json(route, { message: null });
    if (url.pathname === "/api/tenant-canvas-theme") return json(route, { theme: null });
    if (url.pathname === "/api/public/canvas-symbols") return json(route, { symbols: [] });
    if (url.pathname.startsWith("/api/redirects/resolve")) return json(route, { found: false });
    if (url.pathname === "/api/reports/registrant-survey-email") return json(route, { surveys: [] });
    return json(route, []);
  });

  return state;
}

async function openGeneratedReport(page, options = {}) {
  const state = await installFixture(page, options);
  await page.goto("/EventRegistrationReport", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("text-page-title")).toHaveText("Event Registration Report");
  await page.getByTestId("button-generate-report").click();
  const readyId = options.readyId || options.bookingGroups?.[0]?.attendees?.[0]?.id || "nettie";
  await expect(page.getByTestId(`row-booking-${readyId}`)).toBeVisible();
  return state;
}

for (const width of [390, 1440]) {
  for (const [voucher, fund] of [[true, true], [true, false], [false, true], [false, false]]) {
    test(`payment summary policy ${voucher}/${fund} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await openGeneratedReport(page, { paymentSettings: [
        { setting_key: 'event_allow_voucher_payment', setting_value: String(voucher) },
        { setting_key: 'event_allow_training_fund_payment', setting_value: fund },
      ] });
      await expect(page.getByTestId('text-total-vouchers')).toHaveCount(voucher ? 1 : 0);
      await expect(page.getByTestId('text-total-fund')).toHaveCount(fund ? 1 : 0);
      const grid = page.getByTestId('text-total-registrations').locator('../../..');
      await expect(grid.locator(':scope > div')).toHaveCount(4 + Number(voucher) + Number(fund));
      const bounds = await grid.boundingBox();
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      await grid.screenshot({ path: `/tmp/event-policy-${width}-${voucher}-${fund}.png` });
    });
  }
}

test('failed payment settings leave the generated report usable without optional cards', async ({ page }) => {
  await openGeneratedReport(page, { paymentSettings: { error: 'Unavailable' }, paymentSettingsStatus: 503 });
  await expect(page.getByTestId('text-total-vouchers')).toHaveCount(0);
  await expect(page.getByTestId('text-total-fund')).toHaveCount(0);
  await expect(page.getByTestId('text-total-revenue')).toBeVisible();
});

for (const width of [1440, 390]) {
  test(`anchored registration headings and identity at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const groups = creditFixtureGroups();
    groups[0].attendees[0].attendee_first_name = 'VeryLongUnbrokenAttendeeName'.repeat(3);
    groups[0].attendees[0].attendee_email = `${'longemail'.repeat(8)}@example.invalid`;
    groups[1].attendees[0].is_booker = true;
    groups[1].attendees[0].member_id = 'fixture-member';
    groups.push(...paginationFixtureGroups());
    const state = await openGeneratedReport(page, {
      bookingGroups: groups,
      cpdReplay: true,
      attendance: width === 390,
      paymentSettings: [
        { setting_key: 'event_allow_voucher_payment', setting_value: width === 1440 },
        { setting_key: 'event_allow_training_fund_payment', setting_value: width === 390 },
      ],
    });
    const region = page.getByRole('region', { name: 'Registrations table' });
    await expect(region).toBeVisible();
    // Exercise the maximum action set in both standalone and grouped rows.
    for (const id of ['credit-single', 'credit-standard-a']) {
      const row = region.getByTestId(`row-booking-${id}`);
      const actions = row.locator('[data-pinned="actions"]');
      await expect(actions.getByTestId(`select-cpd-standard-${id}`)).toBeVisible();
      const controls = actions.locator('button, a');
      await expect(controls).toHaveCount(6);
      const layout = await actions.evaluate(cell => {
        const box = cell.getBoundingClientRect();
        const controls = [...cell.querySelectorAll('button, a')].map(control => {
          const rect = control.getBoundingClientRect();
          return { left: rect.left, right: rect.right, centerY: rect.y + rect.height / 2,
            width: rect.width, checkbox: control.getAttribute('role') === 'checkbox' };
        });
        return { left: box.left, right: box.right, height: cell.firstElementChild.getBoundingClientRect().height, controls };
      });
      expect(layout.height).toBe(28);
      for (const control of layout.controls) {
        expect(control.width).toBe(control.checkbox ? 16 : 28);
        expect(control.centerY).toBeCloseTo(layout.controls[0].centerY, 0);
        expect(control.left).toBeGreaterThanOrEqual(layout.left);
        expect(control.right).toBeLessThanOrEqual(layout.right);
      }
    }
    const geometry = () => region.evaluate(el => {
      const box = el.getBoundingClientRect();
      return {
        left: box.left, top: box.top, width: box.width, height: box.height,
        scrollWidth: el.scrollWidth, scrollHeight: el.scrollHeight,
        headers: [...el.querySelectorAll('thead th')].map(cell => ({
          label: cell.textContent, x: cell.getBoundingClientRect().x, y: cell.getBoundingClientRect().y,
        })),
        pins: [...el.querySelectorAll('tbody [data-pinned]')].map(cell => ({
          role: cell.dataset.pinned, x: cell.getBoundingClientRect().x,
          width: cell.getBoundingClientRect().width, scrollWidth: cell.scrollWidth,
          clientWidth: cell.clientWidth, bg: getComputedStyle(cell).backgroundColor,
        })),
      };
    });
    const before = await geometry();
    expect(before.scrollWidth).toBeGreaterThan(before.width);
    expect(before.scrollHeight).toBeGreaterThan(before.height);
    expect(before.height).toBeLessThanOrEqual(850 * .65 + 1);
    expect(before.headers.some(h => h.label === 'Voucher')).toBe(width === 1440);
    expect(before.headers.some(h => h.label === 'Fund')).toBe(width === 390);
    await expect(region.locator('[data-testid="text-attended-credit-single"]')).toHaveCount(width === 390 ? 1 : 0);
    await region.evaluate(el => { el.scrollLeft = 650; el.scrollTop = 180; });
    await page.waitForTimeout(100);
    const after = await geometry();
    for (const header of after.headers) expect(Math.abs(header.y - after.top)).toBeLessThan(2);
    expect(after.headers[0].x).toBeCloseTo(before.headers[0].x, 0);
    expect(after.headers[1].x).toBeCloseTo(before.headers[1].x, 0);
    expect(after.headers[2].x).toBeLessThan(before.headers[2].x - 600);
    after.pins.forEach((cell, i) => {
      expect(cell.x).toBeCloseTo(before.pins[i].x, 0);
      expect(cell.scrollWidth).toBeLessThanOrEqual(cell.clientWidth + 1);
      expect(cell.bg).not.toBe('rgba(0, 0, 0, 0)');
    });
    const actionsWidth = await region.evaluate(el =>
      parseFloat(getComputedStyle(el).getPropertyValue('--report-actions-width')));
    expect(after.pins.filter(p => p.role === 'actions').every(p =>
      Math.abs(p.width - actionsWidth) < 2)).toBe(true);
    expect(after.pins.filter(p => p.role === 'name').every(p =>
      Math.abs(p.x - after.left - actionsWidth) < 2)).toBe(true);
    await region.scrollIntoViewIfNeeded();
    const cornerOnTop = await region.evaluate(el => {
      const corner = el.querySelector('thead [data-pinned="name"]');
      const rect = corner.getBoundingClientRect();
      return corner.contains(document.elementFromPoint(rect.x + 10, rect.y + 10));
    });
    expect(cornerOnTop).toBe(true);
    await page.screenshot({ path: `/tmp/registration-anchors-${width}.png` });
    await expect(region.locator('[data-testid^="row-booker-header-"] [data-pinned]')).toHaveCount(2);
    await expect(region.getByTestId('badge-booker-credit-standard-a')).toBeVisible();
    // Open a real row action after horizontal scrolling without submitting it.
    await region.evaluate(el => { el.scrollTop = 0; });
    await region.getByTestId('button-cancel-credit-single').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    expect((await geometry()).pins.every(p => p.bg !== 'rgba(0, 0, 0, 0)')).toBe(true);
    expect(state.writes).toEqual([]);
    expect(state.unexpectedExternal).toEqual([]);
  });
}

test('anchored short registration report uses natural height', async ({ page }) => {
  await openGeneratedReport(page);
  const region = page.getByRole('region', { name: 'Registrations table' });
  const sizes = await region.evaluate(el => ({
    height: el.clientHeight, tableHeight: el.querySelector('table').offsetHeight,
    viewport: innerHeight,
  }));
  expect(sizes.height).toBeLessThan(sizes.viewport * .65);
  expect(Math.abs(sizes.height - sizes.tableHeight)).toBeLessThan(2);
});

async function readDownload(download) {
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function selectOnlyColumns(page, keys) {
  await page.getByTestId("button-export-csv").click();
  await page.getByTestId("button-clear-all-columns").click();
  for (const key of keys) {
    await page.getByTestId(`checkbox-column-${key}`).click();
  }
}

async function exportSelectedColumns(page) {
  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("button-confirm-export").click();
  return readDownload(await downloadPromise);
}

function financialCells(page, attendeeId) {
  const cells = page.getByTestId(`row-booking-${attendeeId}`).locator("td");
  return {
    ticketPrice: cells.nth(7),
    discount: cells.nth(8),
    totalAfterDiscount: cells.nth(9),
    voucher: cells.nth(10),
    fund: cells.nth(11),
    pricePaid: cells.nth(12),
  };
}

test("explicit payment intentions and unavailable imported financial history survive table, totals and CSV", async ({ page }) => {
  const specs = [
    ["guest-import", "Guest Imported", "admin_import", null, true],
    ["member-import", "Member Imported", "admin_import", null, false],
    ["guest-free", "Guest Free", "free", 0, true],
    ["member-free", "Member Free", "free", 0, false],
    ["guest-paid", "Guest Paid", "card", 25, true],
    ["member-invoice", "Member Invoice", "public_invoice_po", 40, false],
    ["guest-unknown", "Guest Unknown", null, 0, true],
    ["member-account", "Member Account", "account", 10, false],
    ["member-voucher", "Member Voucher", "voucher", 0, false],
    ["guest-fund", "Guest Fund", "training_fund", 0, true],
  ];
  const groups = specs.map(([id, name, method, amount, guest]) => {
    const row = attendee({
      id, firstName: name.split(" ")[0], lastName: name.split(" ")[1],
      email: `${id}@example.invalid`, ticketPrice: amount,
      pricePaid: amount, pricePaidStatus: amount === null ? "unavailable" : "net",
      paymentMethod: method,
    });
    row.is_guest_booking = guest;
    if (amount === null) row.ticket_price_status = "unavailable_import_financials";
    const group = bookingGroup(row);
    // Derive imported canonical fields from the same helper used by the API,
    // while preserving the API's separately recorded in-app allocation zeros.
    const imported = amount === null ? {
      _report_booking_source: "standard",
      payment_method: method,
      ticket_price: 0,
      total_cost: 0,
      voucher_amount: 0,
      training_fund_amount: 0,
      account_amount: 0,
      discount_code_amount: 0,
      status: "confirmed",
    } : null;
    if (imported) {
      row.ticket_price = normalizeGroupTicketPrices([imported])[0];
      Object.assign(row, normalizeGroupPricePaid([imported])[0]);
    }
    Object.assign(group.groupPayment, {
      paymentMethod: method,
      totalCost: amount,
      ...(imported ? normalizeGroupPayment([imported]) : {
        ticketTotal: amount, totalAfterDiscount: amount,
        discount: 0, codeDiscount: 0, totalsStatus: null,
      }),
      voucherAmount: 0,
      trainingFundAmount: 0,
      accountAmount: 0,
    });
    return group;
  });
  const state = await openGeneratedReport(page, { bookingGroups: groups, readyId: "guest-import" });
  // Imported £0 bookings are excluded from a clearly partial total rather
  // than hiding the countable groups' revenue.
  await expect(page.getByTestId("text-total-revenue")).toHaveText("£75.00");
  await expect(page.getByTestId("badge-revenue-partial")).toHaveText("Partial");
  await expect(page.getByTestId("text-revenue-partial")).toHaveText(
    "Partial — excludes 2 bookings (2 imported with no recorded price).");
  await expect(page.getByTestId("text-revenue-incomplete")).toHaveCount(0);
  await page.getByTestId("input-search").fill("Imported");
  await expect(page.getByTestId("text-total-revenue")).toHaveText("Unavailable");
  await expect(page.getByTestId("badge-revenue-partial")).toHaveCount(0);
  await expect(page.getByTestId("text-revenue-incomplete")).toHaveText(
    "No booking can be counted — excludes 2 bookings (2 imported with no recorded price).");
  await page.getByTestId("input-search").fill("");
  await expect(page.getByTestId("text-total-revenue")).toHaveText("£75.00");
  const expected = [
    "Imported (financial history unavailable)", "Imported (financial history unavailable)",
    "Free", "Free", "Stripe", "Invoice / PO", "Unknown", "Account", "Voucher", "Training Fund",
  ];
  for (let i = 0; i < specs.length; i++) {
    const cells = page.getByTestId(`row-booking-${specs[i][0]}`).locator("td");
    await expect(cells.nth(15)).toHaveText(expected[i]);
  }
  await expect(financialCells(page, "guest-import").totalAfterDiscount).toHaveText("Unavailable");
  await expect(financialCells(page, "member-import").voucher).toHaveText("-");
  await expect(financialCells(page, "member-import").fund).toHaveText("-");
  await expect(page.getByTestId("text-price-paid-explanation")).toHaveCount(0);
  await expect(page.getByTestId("text-total-vouchers")).toHaveText("£0.00");
  await expect(page.getByTestId("text-total-fund")).toHaveText("£0.00");
  mkdirSync("screenshots", { recursive: true });
  await page.screenshot({ path: "screenshots/task4789-mocked-registration-report.png", fullPage: true });
  await page.getByTestId("row-booking-guest-import").locator("td").nth(15).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "screenshots/task4789-mocked-payment-badges.png", fullPage: true });
  await selectOnlyColumns(page, ["std:name", "std:groupTotal", "std:voucher", "std:trainingFund", "std:accountAmount", "std:paymentMethod"]);
  const csv = await exportSelectedColumns(page);
  expect(csv).toContain('"Guest Imported","Unavailable","0.00","0.00","0.00","Imported (financial history unavailable)"');
  expect(csv).toContain('"Guest Free","0.00","0.00","0.00","0.00","Free"');
  expect(csv).toContain('"Guest Unknown","0.00","0.00","0.00","0.00","Unknown"');
  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("Price Paid is visible with net and pending semantics and selected by default", async ({ page }) => {
  const state = await openGeneratedReport(page);

  await expect(page.getByRole("columnheader", { name: "Price Paid", exact: true })).toBeVisible();
  await expect(page.getByTestId("text-price-paid-nettie")).toHaveText("£18.25");
  await expect(page.getByTestId("text-price-paid-penny")).toHaveText("Pending/unpaid — £40.00");
  await expect(page.getByTestId("text-price-paid-explanation")).toHaveCount(0);

  await page.getByTestId("button-export-csv").click();
  const pricePaidCheckbox = page.getByTestId("checkbox-column-std:pricePaid");
  await expect(pricePaidCheckbox).toHaveAttribute("data-state", "checked");
  await pricePaidCheckbox.click();
  await expect(pricePaidCheckbox).toHaveAttribute("data-state", "unchecked");
  await pricePaidCheckbox.click();
  await expect(pricePaidCheckbox).toHaveAttribute("data-state", "checked");

  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("filtered selected CSV agrees with the visible Price Paid row", async ({ page }) => {
  const state = await openGeneratedReport(page);

  await page.getByTestId("input-search").fill("Nettie");
  await expect(page.getByTestId("row-booking-nettie")).toBeVisible();
  await expect(page.getByTestId("row-booking-penny")).toHaveCount(0);
  await expect(page.getByTestId("text-price-paid-nettie")).toHaveText("£18.25");

  await page.getByTestId("button-export-csv").click();
  await page.getByTestId("button-clear-all-columns").click();
  await page.getByTestId("checkbox-column-std:name").click();
  await page.getByTestId("checkbox-column-std:pricePaid").click();

  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("button-confirm-export").click();
  const csv = await readDownload(await downloadPromise);

  expect(csv).toBe('"Name","Price Paid"\n"Nettie Net","£18.25"');
  expect(csv).not.toContain("Penny Pending");
  expect(csv).not.toContain("£40.00");
  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("canonical financial columns cover discounts, credits, complex values, and payment evidence", async ({ page }) => {
  const state = await openGeneratedReport(page, {
    bookingGroups: financialFixtureGroups(),
    readyId: "full-code",
  });

  const headers = await page.getByRole("columnheader").allTextContents();
  const ticketPriceIndex = headers.indexOf("Ticket Price");
  expect(headers.slice(ticketPriceIndex, ticketPriceIndex + 6)).toEqual([
    "Ticket Price",
    "Discount",
    "Total after Discount",
    "Voucher",
    "Fund",
    "Price Paid",
  ]);

  const fullyCovered = financialCells(page, "full-code");
  await expect(fullyCovered.ticketPrice).toHaveText("£60.00");
  await expect(fullyCovered.discount).toContainText("-£60.00");
  await expect(fullyCovered.totalAfterDiscount).toHaveText("£0.00");
  await expect(fullyCovered.voucher).toHaveText("-");
  await expect(fullyCovered.fund).toHaveText("-");
  await expect(fullyCovered.pricePaid).toHaveText("£0.00");

  const partial = financialCells(page, "partial");
  await expect(partial.ticketPrice).toHaveText("£100.00");
  await expect(partial.discount).toContainText("-£20.00");
  await expect(partial.totalAfterDiscount).toHaveText("£80.00");
  await expect(partial.voucher).toHaveText("£15.00");
  await expect(partial.fund).toHaveText("£5.00");
  await expect(partial.pricePaid).toHaveText("£60.00");

  const undiscounted = financialCells(page, "no-discount");
  await expect(undiscounted.ticketPrice).toHaveText("£45.00");
  await expect(undiscounted.discount).toHaveText("-");
  await expect(undiscounted.totalAfterDiscount).toHaveText("£45.00");
  await expect(undiscounted.pricePaid).toHaveText("£45.00");

  const complex = financialCells(page, "complex-applied");
  await expect(complex.ticketPrice).toHaveText("£120.00");
  await expect(complex.discount).toContainText("-£30.00");
  await expect(complex.totalAfterDiscount).toHaveText("£90.00");
  await expect(complex.voucher).toHaveText("£10.00");
  await expect(complex.fund).toHaveText("£5.00");
  await expect(complex.pricePaid).toHaveText("£75.00");

  await expect(page.getByTestId("text-price-paid-pending-expanded"))
    .toHaveText("Pending/unpaid — £50.00");
  await expect(page.getByTestId("text-price-paid-unavailable")).toHaveText("Unavailable");

  await page.screenshot({ path: "/tmp/task-4751-price-paid-fixture.png", fullPage: true });
  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("group financials render once while Price Paid remains attendee-specific", async ({ page }) => {
  const groups = financialFixtureGroups();
  const grouped = groups.find((group) => group.groupRef === "GROUP-PRICE");
  const state = await openGeneratedReport(page, { bookingGroups: [grouped], readyId: "group-a" });

  const firstRow = financialCells(page, "group-a");
  await expect(firstRow.ticketPrice).toHaveText("£30.00");
  await expect(firstRow.discount).toContainText("-£10.00");
  await expect(firstRow.totalAfterDiscount).toHaveText("£90.00");
  await expect(firstRow.voucher).toHaveText("£20.00");
  await expect(firstRow.fund).toHaveText("£10.00");
  await expect(firstRow.pricePaid).toHaveText("£20.00");
  await expect(page.getByTestId("text-price-paid-group-b")).toHaveText("£40.00");

  await expect(page.getByTestId("text-discount-code-group-a")).toHaveCount(1);
  await expect(page.getByTestId("text-discount-code-group-b")).toHaveCount(0);
  await expect(page.locator("tbody").getByText("£90.00", { exact: true })).toHaveCount(1);
  await expect(page.locator("tbody").getByText("£20.00", { exact: true })).toHaveCount(2);

  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("authoritative-snapshot public invoice offers keep gross, discount, pending allocation, footer, and CSV aligned", async ({ page }) => {
  const state = await openGeneratedReport(page, {
    bookingGroups: publicInvoiceOfferGroups(),
    readyId: "bogo-1",
  });

  const bogo = financialCells(page, "bogo-1");
  await expect(bogo.ticketPrice).toHaveText("£100.00");
  await expect(bogo.discount).toHaveText("-£100.00");
  await expect(bogo.totalAfterDiscount).toHaveText("£100.00");
  await expect(bogo.voucher).toHaveText("-");
  await expect(bogo.fund).toHaveText("-");
  await expect(bogo.pricePaid).toHaveText("Pending/unpaid — £50.00");
  await expect(page.getByTestId("text-price-paid-bogo-2"))
    .toHaveText("Pending/unpaid — £50.00");

  const bulk = financialCells(page, "bulk-1");
  await expect(bulk.ticketPrice).toHaveText("£100.00");
  await expect(bulk.discount).toHaveText("-£60.00");
  await expect(bulk.totalAfterDiscount).toHaveText("£240.00");
  await expect(bulk.voucher).toHaveText("-");
  await expect(bulk.fund).toHaveText("-");
  await expect(bulk.pricePaid).toHaveText("Pending/unpaid — £80.00");
  await expect(page.getByTestId("text-price-paid-bulk-2"))
    .toHaveText("Pending/unpaid — £80.00");
  await expect(page.getByTestId("text-price-paid-bulk-3"))
    .toHaveText("Pending/unpaid — £80.00");

  await expect(page.locator("tbody").getByText("-£100.00", { exact: true })).toHaveCount(1);
  await expect(page.locator("tbody").getByText("-£60.00", { exact: true })).toHaveCount(1);
  await expect(page.locator("tbody").getByText("£240.00", { exact: true })).toHaveCount(1);

  const footerCells = page.locator("table tfoot td");
  await expect(footerCells.nth(0)).toHaveText("Totals (5 attendees, 2 bookings)");
  await expect(footerCells.nth(1)).toHaveText("£500.00");
  await expect(footerCells.nth(2)).toHaveText("-£160.00");
  await expect(footerCells.nth(3)).toHaveText("£340.00");
  await expect(footerCells.nth(4)).toHaveText("£0.00");
  await expect(footerCells.nth(5)).toHaveText("£0.00");
  await expect(footerCells.nth(6)).toHaveText("£0.00");

  await selectOnlyColumns(page, [
    "std:name",
    "std:ticketPrice",
    "std:groupDiscount",
    "std:groupTotal",
    "std:voucher",
    "std:trainingFund",
    "std:pricePaid",
  ]);
  const csv = await exportSelectedColumns(page);
  expect(csv).toBe([
    '"Name","Ticket Price","Discount","Total after Discount","Voucher Amount","Training Fund","Price Paid"',
    '"BOGO Attendee 1","100.00","-100.00","100.00","0.00","0.00","Pending/unpaid — £50.00"',
    '"BOGO Attendee 2","100.00","","","","","Pending/unpaid — £50.00"',
    '"Bulk Attendee 1","100.00","-60.00","240.00","0.00","0.00","Pending/unpaid — £80.00"',
    '"Bulk Attendee 2","100.00","","","","","Pending/unpaid — £80.00"',
    '"Bulk Attendee 3","100.00","","","","","Pending/unpaid — £80.00"',
  ].join("\n"));

  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("legacy public invoice offers preserve known net values without inventing gross or discount", async ({ page }) => {
  const state = await openGeneratedReport(page, {
    bookingGroups: legacyPublicInvoiceOfferGroups(),
    readyId: "legacy-bogo-1",
  });

  const bogo = financialCells(page, "legacy-bogo-1");
  await expect(bogo.ticketPrice).toHaveText("Unavailable");
  await expect(bogo.discount).toHaveText("Unavailable");
  await expect(bogo.totalAfterDiscount).toHaveText("£100.00");
  await expect(bogo.pricePaid).toHaveText("Pending/unpaid — £50.00");
  await expect(page.getByTestId("text-price-paid-legacy-bogo-2"))
    .toHaveText("Pending/unpaid — £50.00");

  const bulk = financialCells(page, "legacy-bulk-1");
  await expect(bulk.ticketPrice).toHaveText("Unavailable");
  await expect(bulk.discount).toHaveText("Unavailable");
  await expect(bulk.totalAfterDiscount).toHaveText("£240.00");
  await expect(bulk.pricePaid).toHaveText("Pending/unpaid — £80.00");
  await expect(page.getByTestId("text-price-paid-legacy-bulk-2"))
    .toHaveText("Pending/unpaid — £80.00");
  await expect(page.getByTestId("text-price-paid-legacy-bulk-3"))
    .toHaveText("Pending/unpaid — £80.00");

  const footerCells = page.locator("table tfoot td");
  await expect(footerCells.nth(0)).toHaveText("Totals (5 attendees, 2 bookings)");
  await expect(footerCells.nth(1)).toHaveText("Unavailable");
  await expect(footerCells.nth(2)).toHaveText("Unavailable");
  await expect(footerCells.nth(3)).toHaveText("£340.00");
  await expect(footerCells.nth(4)).toHaveText("£0.00");
  await expect(footerCells.nth(5)).toHaveText("£0.00");
  await expect(footerCells.nth(6)).toHaveText("£0.00");

  await selectOnlyColumns(page, [
    "std:name",
    "std:ticketPrice",
    "std:groupDiscount",
    "std:groupTotal",
    "std:pricePaid",
  ]);
  const csv = await exportSelectedColumns(page);
  expect(csv).toBe([
    '"Name","Ticket Price","Discount","Total after Discount","Price Paid"',
    '"Legacy BOGO Attendee 1","Unavailable","Unavailable","100.00","Pending/unpaid — £50.00"',
    '"Legacy BOGO Attendee 2","Unavailable","","","Pending/unpaid — £50.00"',
    '"Legacy Bulk Attendee 1","Unavailable","Unavailable","240.00","Pending/unpaid — £80.00"',
    '"Legacy Bulk Attendee 2","Unavailable","","","Pending/unpaid — £80.00"',
    '"Legacy Bulk Attendee 3","Unavailable","","","Pending/unpaid — £80.00"',
  ].join("\n"));
  expect(csv).not.toContain('"0.00","0.00"');
  expect(csv).not.toContain('"100.00","-100.00"');
  expect(csv).not.toContain('"300.00","-60.00"');

  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("mixed known and unavailable gross snapshots keep aggregate gross and discount unavailable", async ({ page }) => {
  const knownGroup = financialFixtureGroups().find((group) =>
    group.attendees[0].id === "no-discount");
  const state = await openGeneratedReport(page, {
    bookingGroups: [...legacyPublicInvoiceOfferGroups(), knownGroup],
    readyId: "legacy-bogo-1",
  });

  const footerCells = page.locator("table tfoot td");
  await expect(footerCells.nth(0)).toHaveText("Totals (6 attendees, 3 bookings)");
  await expect(footerCells.nth(1)).toHaveText("Unavailable");
  await expect(footerCells.nth(2)).toHaveText("Unavailable");
  await expect(footerCells.nth(3)).toHaveText("£385.00");
  await expect(footerCells.nth(6)).toHaveText("£45.00");
  await expect(page.getByTestId("row-booking-no-discount")).toContainText("£45.00");

  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("financial CSV order uses stable keys and column deselection persists when reopened", async ({ page }) => {
  const state = await openGeneratedReport(page, {
    bookingGroups: [financialFixtureGroups()[0]],
    readyId: "full-code",
  });
  const financialKeys = [
    "std:ticketPrice",
    "std:groupDiscount",
    "std:groupTotal",
    "std:voucher",
    "std:trainingFund",
    "std:pricePaid",
  ];

  await selectOnlyColumns(page, financialKeys);
  for (const key of financialKeys) {
    await expect(page.getByTestId(`checkbox-column-${key}`)).toHaveAttribute("data-state", "checked");
  }

  await page.getByTestId("checkbox-column-std:voucher").click();
  await expect(page.getByTestId("checkbox-column-std:voucher"))
    .toHaveAttribute("data-state", "unchecked");
  await page.getByTestId("button-cancel-export").click();
  await page.getByTestId("button-export-csv").click();
  await expect(page.getByTestId("checkbox-column-std:voucher"))
    .toHaveAttribute("data-state", "unchecked");
  await page.getByTestId("checkbox-column-std:voucher").click();

  const csv = await exportSelectedColumns(page);
  expect(csv).toBe(
    '"Ticket Price","Discount","Total after Discount","Voucher Amount","Training Fund","Price Paid"\n'
    + '"60.00","-60.00","0.00","0.00","0.00","£0.00"',
  );
  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("filtered totals and CSV cover every booking beyond the 25-group page", async ({ page }) => {
  const state = await openGeneratedReport(page, {
    bookingGroups: paginationFixtureGroups(),
    readyId: "page-01",
  });

  await page.getByTestId("input-search").fill("Pagination");
  await expect(page.getByText("Page 1 of 2", { exact: true })).toBeVisible();
  await expect(page.locator('tbody [data-testid^="row-booking-page-"]')).toHaveCount(25);
  await expect(page.getByTestId("row-booking-page-27")).toHaveCount(0);

  const footerCells = page.locator("table tfoot td");
  await expect(footerCells.nth(0)).toHaveText("Totals (27 attendees, 27 bookings)");
  await expect(footerCells.nth(1)).toHaveText("£270.00");
  await expect(footerCells.nth(2)).toHaveText("£0.00");
  await expect(footerCells.nth(3)).toHaveText("£270.00");
  await expect(footerCells.nth(4)).toHaveText("£0.00");
  await expect(footerCells.nth(5)).toHaveText("£0.00");
  await expect(footerCells.nth(6)).toHaveText("£270.00");

  await page.getByTestId("button-next-page").click();
  await expect(page.getByTestId("row-booking-page-27")).toBeVisible();
  await expect(page.locator('tbody [data-testid^="row-booking-page-"]')).toHaveCount(2);

  await selectOnlyColumns(page, ["std:name", "std:pricePaid"]);
  const csv = await exportSelectedColumns(page);
  const lines = csv.split("\n");
  expect(lines).toHaveLength(28);
  expect(lines[0]).toBe('"Name","Price Paid"');
  expect(lines.slice(1).every((line) => /"Pagination Person \d{2}","£10\.00"/.test(line))).toBe(true);
  expect(csv).toContain('"Pagination Person 01","£10.00"');
  expect(csv).toContain('"Pagination Person 27","£10.00"');
  const csvPricePaidTotal = lines.slice(1).reduce((sum, line) => {
    const amount = line.match(/"£(\d+\.\d{2})"$/)?.[1];
    return sum + Number(amount);
  }, 0);
  expect(csvPricePaidTotal).toBe(270);

  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("person filters generate across events, refresh, export all pages and distinguish errors", async ({ page }) => {
  const state = await installFixture(page, { bookingGroups: paginationFixtureGroups() });
  await page.goto(`${APP_ORIGIN}/EventRegistrationReport`);
  await page.getByTestId('input-filter-name').fill(' Pagination Person ');
  await page.getByTestId('input-filter-email').fill(' @example.invalid ');
  await page.getByTestId('button-generate-report').click();
  await expect(page.getByText('Page 1 of 2', { exact: true })).toBeVisible();
  expect(state.reportRequests.at(-1)).toEqual({ generate: 'true', name: 'Pagination Person', email: '@example.invalid' });
  await page.getByTestId('button-next-page').click();
  await expect(page.getByTestId('row-booking-page-27')).toBeVisible();
  await selectOnlyColumns(page, ['std:name', 'std:pricePaid']);
  expect((await exportSelectedColumns(page)).split('\n')).toHaveLength(28);
  const before = state.reportRequests.length;
  await page.getByTestId('button-generate-report').click();
  await expect(page.getByText('Page 1 of 2', { exact: true })).toBeVisible();
  expect(state.reportRequests.length).toBeGreaterThan(before);
  await page.getByTestId('input-search').fill('Pagination Person 27');
  await expect(page.getByTestId('row-booking-page-27')).toBeVisible();
  await expect(page.locator('tbody [data-testid^="row-booking-page-"]')).toHaveCount(1);
  await page.getByTestId('input-filter-name').fill('Nobody');
  await page.getByTestId('button-generate-report').click();
  await expect(page.getByText('No bookings found for the selected filters', { exact: true })).toBeVisible();
  state.failReport = true;
  await page.getByTestId('button-generate-report').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Search temporarily unavailable' })).toBeVisible({ timeout: 20000 });
  await expect(page.getByText('No bookings found for the selected filters', { exact: true })).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test('waiting-list searches show guests without an event selection and refresh with Generate Report', async ({ page }) => {
  const interest = { id: 'guest-interest', event_title: 'AI Fast Track TBC',
    first_name: 'Waiting', last_name: 'Guest', email: 'waiting@example.invalid',
    ticket_name: 'Guest ticket', advertised_price: 99, currency: 'gbp',
    created_at: '2026-12-03T11:00:00.000Z', attendee_details: {} };
  const state = await installFixture(page, {
    bookingGroups: [], waitingEntries: [interest],
    events: [{ ...EVENT, title: interest.event_title, status: 'tbc', start_date: null }],
  });
  await page.goto('/EventRegistrationReport', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('input-filter-email').fill(interest.email);
  await page.getByTestId('button-generate-report').click();
  const panel = page.getByTestId('admin-event-waiting-list');
  await expect(panel.getByText(interest.email, { exact: true })).toBeVisible();
  await expect(panel.getByText(interest.event_title, { exact: true })).toBeVisible();
  await expect(page.getByText('No bookings found for the selected filters', { exact: true })).toBeVisible();
  expect(state.reportRequests.at(-1)).toEqual({ generate: 'true', email: interest.email });
  state.waitingEntries = [];
  await page.getByTestId('button-generate-report').click();
  await expect(panel.getByText('No active waiting list entries match your filters.')).toBeVisible();
  await expect(panel.getByText(interest.email, { exact: true })).toHaveCount(0);
  await page.getByTestId('input-filter-event-name').fill('AI Fast');
  await expect(page.getByTestId('input-filter-event-name-option-0')).toContainText(interest.event_title);
  await page.getByTestId('input-filter-event-name-option-0').click();
  state.waitingEntries = [interest];
  await page.getByTestId('button-generate-report').click();
  await expect(panel.getByText(interest.email, { exact: true })).toBeVisible();
  expect(state.reportRequests.at(-1).eventId).toBe(EVENT.id);
  expect(state.writes).toEqual([]);
});

test('quick search recognizes separate booker full names and email', async ({ page }) => {
  await openGeneratedReport(page, { bookingGroups: creditFixtureGroups(), readyId: 'credit-single' });
  for (const value of [' External Booker ', 'external-booker@example.invalid']) {
    await page.getByTestId('input-search').fill(value);
    await expect(page.getByTestId('row-booking-credit-complex-a')).toBeVisible();
    await expect(page.getByTestId('row-booking-credit-single')).toHaveCount(0);
  }
});

test("Credits align once across singleton, grouped and external-booker layouts", async ({ page }) => {
  const state = await openGeneratedReport(page, {
    bookingGroups: creditFixtureGroups(),
    readyId: "credit-single",
  });

  const creditsHeader = page.getByRole("columnheader", { name: "Credits", exact: true });
  await expect(creditsHeader).toBeVisible();
  await expect(page.getByTestId("text-credits-credit-single")).toHaveText("£12.00");
  await expect(page.getByTestId("text-credits-credit-standard-a")).toHaveText("£20.00");
  await expect(page.locator('[data-testid^="text-credits-credit-standard-"]')).toHaveCount(1);
  await expect(page.getByTestId("row-booker-header-COMPLEX-CREDIT")).toBeVisible();
  await expect(page.getByTestId("text-credits-COMPLEX-CREDIT")).toHaveText("US$7.50");
  await expect(page.locator('[data-testid="text-credits-COMPLEX-CREDIT"]')).toHaveCount(1);
  await expect(page.getByTestId("text-credits-credit-pending")).toHaveText("Pending");

  const headerBox = await creditsHeader.boundingBox();
  const singletonBox = await page.getByTestId("text-credits-credit-single").boundingBox();
  const groupedBox = await page.getByTestId("text-credits-credit-standard-a").boundingBox();
  const bookerBox = await page.getByTestId("text-credits-COMPLEX-CREDIT").boundingBox();
  expect(headerBox).not.toBeNull();
  for (const box of [singletonBox, groupedBox, bookerBox]) {
    expect(box).not.toBeNull();
    expect(Math.abs(box.x - headerBox.x)).toBeLessThan(2);
    expect(Math.abs(box.width - headerBox.width)).toBeLessThan(2);
  }

  await expect(page.getByTestId("text-total-credits"))
    .toHaveText("£32.00 · US$7.50 · Pending: 1");
  await expect(page.getByTestId("text-price-paid-explanation")).toHaveCount(0);

  await page.getByTestId("button-export-csv").click();
  await expect(page.getByTestId("checkbox-column-std:credits"))
    .toHaveAttribute("data-state", "checked");
  await page.getByTestId("button-cancel-export").click();

  const acceptCookies = page.getByRole("button", { name: "Accept", exact: true });
  if (await acceptCookies.isVisible().catch(() => false)) await acceptCookies.click();
  await page.locator(".overflow-x-auto").evaluate((element) => {
    element.scrollLeft = 720;
  });
  mkdirSync("screenshots", { recursive: true });
  await page.screenshot({
    path: "screenshots/task-4759-event-registration-credits.png",
    fullPage: true,
  });

  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("Credits filter and CSV use whole groups once with evidence details", async ({ page }) => {
  const state = await openGeneratedReport(page, {
    bookingGroups: creditFixtureGroups(),
    readyId: "credit-single",
  });

  await page.getByTestId("input-search").fill("Standard Alpha");
  await expect(page.getByTestId("row-booking-credit-standard-a")).toBeVisible();
  await expect(page.getByTestId("row-booking-credit-standard-b")).toBeVisible();
  await expect(page.getByTestId("row-booking-credit-single")).toHaveCount(0);
  await expect(page.getByTestId("text-total-credits")).toHaveText("£20.00");

  await selectOnlyColumns(page, ["std:name", "std:credits"]);
  const csv = await exportSelectedColumns(page);
  expect(csv.split("\n")).toHaveLength(3);
  expect(csv).toContain(
    '"Standard Alpha Credit","£20.00 — Refund (stripe) #re_group: £20.00; Credit note (xero) #cn_group: £20.00"',
  );
  expect(csv).toContain('"Standard Beta Credit",""');

  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("Credits totals and CSV include filtered bookings beyond the first page", async ({ page }) => {
  const state = await openGeneratedReport(page, {
    bookingGroups: paginationFixtureGroups(),
    readyId: "page-01",
  });

  await page.getByTestId("input-search").fill("Pagination");
  await expect(page.getByText("Page 1 of 2", { exact: true })).toBeVisible();
  await expect(page.getByTestId("text-total-credits")).toHaveText("£27.00");
  await page.getByTestId("button-next-page").click();
  await expect(page.getByTestId("row-booking-page-27")).toBeVisible();
  await expect(page.getByTestId("text-total-credits")).toHaveText("£27.00");

  await selectOnlyColumns(page, ["std:name", "std:credits"]);
  const csv = await exportSelectedColumns(page);
  const lines = csv.split("\n");
  expect(lines).toHaveLength(28);
  expect(lines[0]).toBe('"Name","Credits"');
  expect(csv).toContain('"Pagination Person 01","£1.00 — Refund (stripe) #re_page_01: £1.00"');
  expect(csv).toContain('"Pagination Person 27","£1.00 — Refund (stripe) #re_page_27: £1.00"');

  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});

test("Credits table, CSV and footer preserve JPY/KWD digits and reject missing currency", async ({ page }) => {
  const state = await openGeneratedReport(page, {
    bookingGroups: currencyCreditFixtureGroups(),
    readyId: "credit-jpy",
  });

  await expect(page.getByTestId("text-credits-credit-jpy")).toHaveText("JP¥1,200");
  await expect(page.getByTestId("text-credits-credit-kwd")).toHaveText(/KWD\s1\.234/);
  await expect(page.getByTestId("text-credits-credit-no-currency")).toHaveText("Unavailable");
  await expect(page.getByTestId("text-total-credits"))
    .toHaveText(/JP¥1,200 · KWD\s1\.234 · Unavailable: 1/);

  await selectOnlyColumns(page, ["std:name", "std:credits"]);
  const csv = await exportSelectedColumns(page);
  expect(csv).toContain(
    '"Yen Currency","JP¥1,200 — Refund (stripe) #re_credit-jpy: JP¥1,200"',
  );
  expect(csv).toMatch(
    /"Dinar Currency","KWD\s1\.234 — Refund \(stripe\) #re_credit-kwd: KWD\s1\.234"/,
  );
  expect(csv).toContain(
    '"Unknown Currency","Unavailable — Refund (stripe) #re_credit-no-currency: Amount unavailable"',
  );

  expect(state.writes).toEqual([]);
  expect(state.unexpectedExternal).toEqual([]);
});