// A stand-in AI that writes valid items for any registry type, for tests.
import { CONTENT_TYPES } from '../../shared/industryContent.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

export function createFakeAi({ entry = (value) => value, down = () => false } = {}) {
  let serial = 0;
  const prompts = [];
  return {
    prompts,
    async json({ system, user }) {
      prompts.push({ system, user });
      if (down()) throw Object.assign(new Error('rate limited'), { status: 429 });
      if (/fictional organisation used/.test(system)) {
        return JSON.stringify({ organisationName: 'Quillbrook Institute', summary: 'An invented body for invented people.', tone: 'Warm' });
      }
      const count = Number(/exactly (\d+) item/.exec(user)[1]);
      const label = /(?:of the type|existing|Keep this|Write one new) "([^"]+)"/.exec(user)[1];
      const type = CONTENT_TYPES.find((t) => t.label === label);
      const items = Array.from({ length: count }, () => {
        serial += 1;
        // People need names of their own; everything else shares plain wording.
        const person = { firstName: `Firstname${serial}`, lastName: `Sample${serial}` };
        const content = {};
        for (const f of type.fields.filter((x) => x.kind !== 'asset')) {
          if (f.kind === 'ref' || f.kind === 'refs') {
            const block = user.split(`- "${f.key}" (`)[1].split('\n- "')[0];
            const key = /^\s{4}(\S+) \|/m.exec(block)?.[1];
            if (key) content[f.key] = f.kind === 'ref' ? key : [key, 'invented-key'];
          } else if (person[f.key]) content[f.key] = person[f.key];
          else if (f.kind === 'number') content[f.key] = f.min;
          else if (f.kind === 'select') content[f.key] = f.options[0][0];
          else if (f.kind === 'richtext') content[f.key] = `<p>Text ${serial}</p><script>x()</script>`;
          else if (f.pattern) content[f.key] = f.key === 'url' ? 'https://real-site.co.uk' : f.key === 'slug' ? 'about' : '10:30';
          else content[f.key] = `Words ${serial}`;
        }
        const title = type.key === 'speaker' ? `Speakername${serial} Sample${serial}` : `${type.label} ${serial}`;
        return entry({ title, content, document: { sections: [{ heading: 'Start', paragraphs: ['Guidance.'] }] } }, type, serial);
      });
      return JSON.stringify({ items });
    },
    async image() {
      if (down()) throw Object.assign(new Error('rate limited'), { status: 429 });
      return { buffer: PNG, contentType: 'image/png', extension: 'png' };
    },
  };
}
