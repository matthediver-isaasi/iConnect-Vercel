import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/forms/allow-other',
  pretendToBeVisual: true,
});
const { window } = dom;
for (const name of [
  'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement',
  'Element', 'DocumentFragment', 'Node', 'NodeFilter', 'Event', 'CustomEvent',
  'MouseEvent', 'KeyboardEvent', 'PointerEvent',
  'MutationObserver', 'getComputedStyle', 'localStorage', 'sessionStorage',
  'location', 'history',
]) {
  if (window[name] !== undefined) {
    Object.defineProperty(globalThis, name, {
      value: window[name], configurable: true, writable: true,
    });
  }
}
globalThis.window = window;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0);
globalThis.cancelAnimationFrame = clearTimeout;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Module._extensions['.css'] = () => {};

const React = (await import('react')).default;
globalThis.React = React;
const { act, useState } = React;
const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = createRequire(import.meta.url)('@tanstack/react-query');

async function loadBundled(entryPoint, virtualName) {
  const bundle = await build({
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    packages: 'external',
    platform: 'node',
    format: 'cjs',
    loader: { '.css': 'empty' },
    logLevel: 'silent',
  });
  const mod = new Module(`${process.cwd()}/${virtualName}`);
  mod.filename = `${process.cwd()}/${virtualName}`;
  mod.paths = Module._nodeModulePaths(process.cwd());
  mod._compile(bundle.outputFiles[0].text, mod.filename);
  return mod.exports;
}

const FormRenderer = (await loadBundled('client/src/components/forms/FormRenderer.jsx', 'form-renderer-allow-other.cjs')).default;
const SingleFieldEditModal = (await loadBundled('client/src/components/SingleFieldEditModal.jsx', 'single-field-edit-allow-other.cjs')).default;
const { isFieldValueFilled } = await loadBundled('client/src/lib/formFieldPrefill.js', 'form-field-prefill-allow-other.cjs');

after(() => dom.window.close());

function setInputValue(input, nextValue) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, nextValue);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
}

async function mountControlledField({ field, initialValue, disabled = false, allFields = null, allFormValues = null }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  let latestValue = initialValue;
  let externalSetValue = null;

  function Harness({ extraProps = {} }) {
    const [val, setVal] = useState(initialValue);
    externalSetValue = (next) => {
      latestValue = next;
      setVal(next);
    };
    const mergedFields = extraProps.allFields ?? allFields ?? [field];
    const mergedValues = { ...(extraProps.allFormValues ?? allFormValues ?? {}), [field.id]: val };
    return (
      <QueryClientProvider client={client}>
        <FormRenderer
          field={extraProps.field ?? field}
          value={val}
          disabled={extraProps.disabled ?? disabled}
          allFields={mergedFields}
          allFormValues={mergedValues}
          onChange={(next) => {
            latestValue = next;
            setVal(next);
          }}
        />
      </QueryClientProvider>
    );
  }

  await act(async () => {
    root.render(<Harness />);
  });

  return {
    container,
    getValue: () => latestValue,
    setExternalValue: async (next) => {
      await act(async () => {
        externalSetValue(next);
      });
    },
    rerender: async (extraProps) => {
      await act(async () => {
        root.render(<Harness extraProps={extraProps} />);
      });
    },
    cleanup: async () => {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
    },
  };
}

test('FormBuilder exposes Allow "Other" toggle for select, radio, and checkbox fields', () => {
  const source = fs.readFileSync('client/src/pages/FormBuilder.jsx', 'utf8');
  assert.match(
    source,
    /\{\['select',\s*'radio',\s*'checkbox'\]\.includes\(field\.type\)\s*&&\s*\([\s\S]{0,400}id=\{`allow-other-\$\{field\.id\}`\}[\s\S]{0,400}Allow "Other"/,
    'FormBuilder field settings should render the Allow "Other" toggle for select, radio, and checkbox',
  );
  assert.match(source, /allow_other:\s*field\.allow_other\s*\?\?\s*false/);
});

test('Radio Buttons with allow_other support selecting Other, typing custom text, switching back, and required validation', async () => {
  const field = {
    id: 'fav-colour',
    type: 'radio',
    label: 'Favourite colour',
    required: true,
    options: ['Red', 'Blue'],
    allow_other: true,
  };
  const view = await mountControlledField({ field, initialValue: '' });
  try {
    const otherRadio = view.container.querySelector('#fav-colour-other');
    assert.ok(otherRadio, 'Other radio option should render when allow_other is true');
    assert.equal(view.container.querySelector('input[placeholder="Please specify..."]'), null);

    await act(async () => {
      otherRadio.click();
    });
    const otherInput = view.container.querySelector('input[placeholder="Please specify..."]');
    assert.ok(otherInput, 'Selecting Other should reveal the Please specify input');
    assert.equal(view.getValue(), '');
    assert.equal(isFieldValueFilled(field, view.getValue()), false, 'Blank Other must not satisfy required');

    await act(async () => {
      setInputValue(otherInput, 'Teal');
    });
    assert.equal(view.getValue(), 'Teal');
    assert.equal(isFieldValueFilled(field, view.getValue()), true, 'Typed custom text satisfies required');

    const redRadio = view.container.querySelector('#fav-colour-0');
    await act(async () => {
      redRadio.click();
    });
    assert.equal(view.getValue(), 'Red');
    assert.equal(view.container.querySelector('input[placeholder="Please specify..."]'), null);
  } finally {
    await view.cleanup();
  }
});

test('Radio Buttons re-hydrate initial and asynchronously prefilled custom Other answers and respect disabled state', async () => {
  const field = {
    id: 'role-choice',
    type: 'radio',
    label: 'Role',
    options: ['Member', 'Guest'],
    allow_other: true,
  };
  const view = await mountControlledField({ field, initialValue: '' });
  try {
    await view.setExternalValue('Visiting Fellow');
    const otherRadio = view.container.querySelector('#role-choice-other');
    const otherInput = view.container.querySelector('input[placeholder="Please specify..."]');
    assert.equal(otherRadio.getAttribute('aria-checked'), 'true');
    assert.ok(otherInput);
    assert.equal(otherInput.value, 'Visiting Fellow');

    await view.rerender({ disabled: true });
    const disabledInput = view.container.querySelector('input[placeholder="Please specify..."]');
    assert.equal(disabledInput.disabled, true, 'Disabled radio field must disable the Other text input');
  } finally {
    await view.cleanup();
  }
});

test('Checkboxes with allow_other merge custom text, omit blank text, replace on edit, remove on uncheck, and validate required', async () => {
  const field = {
    id: 'interests',
    type: 'checkbox',
    label: 'Interests',
    required: true,
    options: ['AI', 'Design', 'Ops'],
    allow_other: true,
  };
  const view = await mountControlledField({ field, initialValue: [] });
  try {
    const aiCheckbox = view.container.querySelector('#interests-0');
    const otherCheckbox = view.container.querySelector('#interests-other');
    assert.ok(otherCheckbox, 'Other checkbox should render when allow_other is true');

    await act(async () => {
      otherCheckbox.click();
    });
    const otherInput = view.container.querySelector('input[placeholder="Please specify..."]');
    assert.ok(otherInput, 'Checking Other should reveal Please specify input');
    assert.deepEqual(view.getValue(), [], 'Checking Other without typing must omit blank text');
    assert.equal(isFieldValueFilled(field, view.getValue()), false, 'Blank Other checkbox must not satisfy required');

    await act(async () => {
      setInputValue(otherInput, '   ');
    });
    assert.deepEqual(view.getValue(), [], 'Whitespace-only Other text must be omitted');

    await act(async () => {
      setInputValue(otherInput, 'Robotics');
    });
    assert.deepEqual(view.getValue(), ['Robotics']);
    assert.equal(isFieldValueFilled(field, view.getValue()), true);

    await act(async () => {
      aiCheckbox.click();
    });
    assert.deepEqual(view.getValue(), ['Robotics', 'AI']);

    await act(async () => {
      setInputValue(otherInput, 'Quantum');
    });
    assert.deepEqual(view.getValue(), ['AI', 'Quantum'], 'Editing Other text should replace prior custom text');

    await act(async () => {
      otherCheckbox.click();
    });
    assert.deepEqual(view.getValue(), ['AI'], 'Unchecking Other should remove custom text and preserve checked options');
    assert.equal(view.container.querySelector('input[placeholder="Please specify..."]'), null);
  } finally {
    await view.cleanup();
  }
});

test('Checkboxes enforce max_selections across standard options and Other, and re-hydrate prefilled custom answers', async () => {
  const field = {
    id: 'topics',
    type: 'checkbox',
    label: 'Topics',
    options: ['Alpha', 'Beta', 'Gamma'],
    allow_other: true,
    max_selections: 2,
  };
  const view = await mountControlledField({ field, initialValue: [] });
  try {
    const alpha = view.container.querySelector('#topics-0');
    const beta = view.container.querySelector('#topics-1');
    const other = view.container.querySelector('#topics-other');

    // Selecting Alpha + checking Other reserves the 2nd slot even before typing
    await act(async () => {
      alpha.click();
    });
    await act(async () => {
      other.click();
    });
    assert.equal(beta.disabled, true, 'Unchecked options should be disabled when Alpha + Other reach max_selections');

    const otherInput = view.container.querySelector('input[placeholder="Please specify..."]');
    await act(async () => {
      setInputValue(otherInput, 'Delta');
    });
    assert.deepEqual(view.getValue(), ['Alpha', 'Delta']);
    assert.equal(beta.disabled, true);

    // Unchecking Other re-enables Beta; selecting Alpha + Beta disables Other
    await act(async () => {
      other.click();
    });
    assert.equal(beta.disabled, false);
    await act(async () => {
      beta.click();
    });
    assert.deepEqual(view.getValue(), ['Alpha', 'Beta']);
    assert.equal(view.container.querySelector('#topics-other').disabled, true, 'Other must be disabled when max_selections is reached');

    // Prefill re-hydration + disabled state
    await view.setExternalValue(['Alpha', 'Custom Topic']);
    const rehydratedInput = view.container.querySelector('input[placeholder="Please specify..."]');
    assert.ok(rehydratedInput);
    assert.equal(rehydratedInput.value, 'Custom Topic');

    await view.rerender({ disabled: true });
    assert.equal(view.container.querySelector('#topics-other').disabled, true);
    assert.equal(view.container.querySelector('input[placeholder="Please specify..."]').disabled, true);
  } finally {
    await view.cleanup();
  }
});

test('Conditional option filtering preserves custom Other values when Other is allowed and prunes them when excluded', async () => {
  const triggerField = { id: 'region', type: 'select', label: 'Region', options: ['UK', 'EU'] };
  const checkboxField = {
    id: 'channels',
    type: 'checkbox',
    label: 'Channels',
    options: ['Email', 'Phone'],
    allow_other: true,
    conditional_filters: {
      version: 1,
      rules: [
        {
          id: 'uk-rule',
          source_field_id: 'region',
          operator: 'equals',
          value: 'UK',
          is_fallback: false,
          allowed_values: ['Email', 'Other'],
          org_filter: null,
        },
        {
          id: 'eu-rule',
          source_field_id: 'region',
          operator: 'equals',
          value: 'EU',
          is_fallback: false,
          allowed_values: ['Email'],
          org_filter: null,
        },
      ],
    },
  };

  const view = await mountControlledField({
    field: checkboxField,
    initialValue: ['Email', 'Phone', 'Carrier Pigeon'],
    allFields: [triggerField, checkboxField],
    allFormValues: { region: 'UK' },
  });
  try {
    // Phone is disallowed in UK, but Carrier Pigeon is a valid Other answer and must survive
    assert.deepEqual(view.getValue(), ['Email', 'Carrier Pigeon']);
    assert.equal(view.container.querySelector('input[placeholder="Please specify..."]').value, 'Carrier Pigeon');

    // Switching to EU excludes Other -> custom value should be pruned and Other hidden
    await view.rerender({
      allFields: [triggerField, checkboxField],
      allFormValues: { region: 'EU' },
    });
    assert.deepEqual(view.getValue(), ['Email']);
    assert.equal(view.container.querySelector('#channels-other'), null);
    assert.equal(view.container.querySelector('input[placeholder="Please specify..."]'), null);
  } finally {
    await view.cleanup();
  }
});

test('SingleFieldEditModal re-hydrates and edits custom Other answers for select, radio, and checkbox', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  const cases = [
    {
      field: { id: 'f-select', type: 'select', label: 'Select', options: ['A', 'B'], allow_other: true },
      currentValue: 'Custom Select',
    },
    {
      field: { id: 'f-radio', type: 'radio', label: 'Radio', options: ['A', 'B'], allow_other: true },
      currentValue: 'Custom Radio',
    },
    {
      field: { id: 'f-check', type: 'checkbox', label: 'Checkbox', options: ['A', 'B'], allow_other: true },
      currentValue: ['A', 'Custom Check'],
    },
  ];

  try {
    for (const c of cases) {
      await act(async () => {
        root.render(
          <QueryClientProvider client={client}>
            <SingleFieldEditModal
              open={true}
              onOpenChange={() => {}}
              field={c.field}
              currentValue={c.currentValue}
              submissionId="sub-1"
              formId="form-1"
            />
          </QueryClientProvider>,
        );
      });
      const input = document.body.querySelector('[data-testid="input-edit-other"]');
      assert.ok(input, `SingleFieldEditModal should show Other input for ${c.field.type}`);
      const expectedText = Array.isArray(c.currentValue) ? c.currentValue[1] : c.currentValue;
      assert.equal(input.value, expectedText);
    }
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

test('Typing an Other value whose prefix matches a listed option does not unmount Radio input or silently check a Checkbox option', async () => {
  const radioField = {
    id: 'radio-prefix',
    type: 'radio',
    label: 'Topic',
    options: ['AI', 'Design'],
    allow_other: true,
  };
  const radioView = await mountControlledField({ field: radioField, initialValue: '' });
  try {
    await act(async () => {
      radioView.container.querySelector('#radio-prefix-other').click();
    });
    const radioInput = radioView.container.querySelector('input[placeholder="Please specify..."]');
    assert.ok(radioInput);

    await act(async () => {
      setInputValue(radioInput, 'AI');
    });
    assert.equal(radioView.getValue(), 'AI');
    const stillOpenInput = radioView.container.querySelector('input[placeholder="Please specify..."]');
    assert.ok(stillOpenInput, 'Other input must remain mounted when typed text temporarily matches a listed option');

    await act(async () => {
      setInputValue(stillOpenInput, 'AI Ethics');
    });
    assert.equal(radioView.getValue(), 'AI Ethics');
    assert.equal(radioView.container.querySelector('#radio-prefix-other').getAttribute('aria-checked'), 'true');
  } finally {
    await radioView.cleanup();
  }

  const checkboxField = {
    id: 'checkbox-prefix',
    type: 'checkbox',
    label: 'Topics',
    options: ['AI', 'Design'],
    allow_other: true,
  };
  const checkboxView = await mountControlledField({ field: checkboxField, initialValue: [] });
  try {
    await act(async () => {
      checkboxView.container.querySelector('#checkbox-prefix-other').click();
    });
    const checkboxInput = checkboxView.container.querySelector('input[placeholder="Please specify..."]');
    assert.ok(checkboxInput);

    await act(async () => {
      setInputValue(checkboxInput, 'AI');
    });
    assert.equal(
      checkboxView.container.querySelector('#checkbox-prefix-0').getAttribute('aria-checked'),
      'false',
      'Typing AI in Other must not check the listed AI checkbox',
    );

    await act(async () => {
      setInputValue(checkboxInput, 'AI ');
    });
    await act(async () => {
      setInputValue(checkboxInput, 'AI Ethics');
    });
    assert.deepEqual(checkboxView.getValue(), ['AI Ethics'], 'Listed AI option must not be silently added to checkbox values');
    assert.equal(checkboxView.container.querySelector('#checkbox-prefix-0').getAttribute('aria-checked'), 'false');
  } finally {
    await checkboxView.cleanup();
  }
});
