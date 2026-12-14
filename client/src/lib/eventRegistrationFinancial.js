export const PAYMENT_METHOD_LABELS = Object.freeze({
  public_invoice_po: 'Invoice / PO',
  card: 'Stripe',
  account: 'Account',
  account_balance: 'Account Balance',
  invoice: 'Invoice',
  voucher: 'Voucher',
  training_fund: 'Training Fund',
  free: 'Free',
  admin_import: 'Imported (financial history unavailable)',
});

export function paymentMethodLabel(method) {
  return PAYMENT_METHOD_LABELS[method] || 'Unknown';
}

export function financialAmount(value) {
  return value == null || value === '' || !Number.isFinite(Number(value))
    ? null
    : Number(value);
}

export function financialExport(value) {
  const amount = financialAmount(value);
  if (amount === null) return '0.00';
  const formatted = amount.toFixed(2);
  return formatted === '-0.00' ? '0.00' : formatted;
}

export function buildFinancialTotalsRow(columns, rows) {
  if (!Array.isArray(columns) || columns.length === 0) return null;
  if (!columns.some((c) => c?.summable)) return null;

  const firstLabelIndex = columns.findIndex((c) => !c?.summable);
  return columns.map((col, colIndex) => {
    if (col?.summable) {
      let cents = 0;
      for (const row of rows || []) {
        const amount = financialAmount(row?.[colIndex]);
        if (amount !== null) cents += Math.round(amount * 100);
      }
      const formatted = (cents / 100).toFixed(2);
      return formatted === '-0.00' ? '0.00' : formatted;
    }
    return colIndex === firstLabelIndex ? 'Total' : '';
  });
}

export function financialCurrency(value) {
  const amount = financialAmount(value);
  return amount === null ? 'Unavailable' : `£${amount.toFixed(2)}`;
}