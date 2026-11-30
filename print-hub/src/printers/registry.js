// Printer adapter registry. The configured `printer.adapter` type selects
// the implementation; the core never imports a concrete adapter directly.
// Phase 2 will register 'epson-c4000' here.
import { assertPrinterAdapter } from './PrinterAdapter.js';
import { MockPrinterAdapter } from './MockPrinterAdapter.js';

const factories = new Map();

export function registerPrinterAdapter(type, factory) {
  if (factories.has(type)) throw new Error(`Printer adapter ${type} is already registered`);
  factories.set(type, factory);
}

export function availablePrinterAdapters() {
  return [...factories.keys()];
}

export function createPrinterAdapter(type, deps) {
  const factory = factories.get(type);
  if (!factory) throw new Error(`Unknown printer adapter "${type}". Available: ${availablePrinterAdapters().join(', ')}`);
  return assertPrinterAdapter(factory(deps));
}

registerPrinterAdapter('mock', deps => new MockPrinterAdapter(deps));
