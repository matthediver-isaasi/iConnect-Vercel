/** The platform setting holding isaasi's own Google Analytics for isaasi.co.uk. */
export const SALES_ANALYTICS_KEY = 'sales_analytics';
export const isMeasurementId = (value) => /^G-[A-Z0-9]{4,20}$/.test(String(value || ''));
