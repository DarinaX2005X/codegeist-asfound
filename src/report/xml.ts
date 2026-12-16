// Confluence storage format is XHTML with ac:/ri: elements.
// Escaping is the default: every helper takes a `Part`, and a plain string or number in a Part is escaped. Markup only
// comes from the helpers below (which return `Raw`) or from the `x` template, whose literal text is ours and whose
// interpolated values are escaped. `raw()` is the one explicit door for trusted markup and is used only by these helpers.

export class Raw {
  constructor(readonly xml: string) {}
  toString(): string {
    return this.xml;
  }
}
export type Part = string | number | Raw | readonly Part[];

// Characters XML 1.0 does not allow (control characters except tab, newline, carriage return).
// eslint-disable-next-line no-control-regex
const ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

export function esc(text: unknown): string {
  return String(text ?? '')
    .replace(ILLEGAL, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const raw = (xml: string): Raw => new Raw(xml);

export function render(part: Part): string {
  if (part instanceof Raw) return part.xml;
  if (Array.isArray(part)) return part.map(render).join('');
  return esc(part);
}

/** Template for markup: the literal parts are trusted, every interpolated value is escaped unless it is already Raw. */
export function x(strings: TemplateStringsArray, ...values: Part[]): Raw {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) out += render(values[i]);
  });
  return raw(out);
}

export const join = (parts: readonly Part[], sep: Part): Raw => raw(parts.map(render).join(render(sep)));

export const br: Raw = raw('<br />');
export const p = (...inner: Part[]): Raw => x`<p>${inner}</p>`;
export const strong = (...inner: Part[]): Raw => x`<strong>${inner}</strong>`;
export const em = (...inner: Part[]): Raw => x`<em>${inner}</em>`;
export const h2 = (text: string): Raw => x`<h2>${text}</h2>`;

export const macro = (name: string, params: Record<string, string> = {}, body?: Part): Raw => {
  const ps = Object.entries(params).map(([k, v]) => `<ac:parameter ac:name="${esc(k)}">${esc(v)}</ac:parameter>`).join('');
  return raw(`<ac:structured-macro ac:name="${esc(name)}" ac:schema-version="1">${ps}${body !== undefined ? `<ac:rich-text-body>${render(body)}</ac:rich-text-body>` : ''}</ac:structured-macro>`);
};

export const info = (body: Part): Raw => macro('info', { icon: 'true' }, body);
export const status = (title: string, colour: 'Grey' | 'Green' | 'Red' | 'Yellow' | 'Blue'): Raw => macro('status', { title, colour });
export const jiraIssue = (key: string): Raw => macro('jira', { key });

export interface Column {
  label: string;
  align?: 'right' | 'left';
}

/** A table with a header row. Cells are Parts: plain strings are escaped. */
export function table(columns: Column[], rows: Part[][], layout: 'default' | 'wide' | 'full-width' = 'default'): Raw {
  const cell = (tag: 'th' | 'td', inner: Part, align?: 'right' | 'left') =>
    `<${tag}>${align === 'right' ? '<p style="text-align: right;">' : '<p>'}${render(inner)}</p></${tag}>`;
  const head = `<tr>${columns.map((c) => cell('th', c.label, c.align)).join('')}</tr>`;
  const body = rows.map((r) => `<tr>${r.map((c, i) => cell('td', c, columns[i]?.align)).join('')}</tr>`).join('');
  return raw(`<table data-layout="${layout}"><tbody>${head}${body}</tbody></table>`);
}

export const ul = (items: Part[]): Raw => raw(`<ul>${items.map((i) => `<li><p>${render(i)}</p></li>`).join('')}</ul>`);

export const attachmentImage = (filename: string, alt: string): Raw =>
  raw(`<ac:image ac:align="center" ac:layout="center" ac:alt="${esc(alt)}"><ri:attachment ri:filename="${esc(filename)}" /></ac:image>`);

/** The Forge macro block (Confluence Cloud adf-extension form); every value is escaped. */
export function adfExtension(extensionKey: string, text: string, guestParams: Record<string, string>): Raw {
  const ps = Object.entries(guestParams).map(([k, v]) => `<ac:adf-parameter key="${esc(k)}">${esc(v)}</ac:adf-parameter>`).join('');
  return raw(
    `<ac:adf-extension><ac:adf-node type="extension">` +
      `<ac:adf-attribute key="extension-type">com.atlassian.ecosystem</ac:adf-attribute>` +
      `<ac:adf-attribute key="extension-key">${esc(extensionKey)}</ac:adf-attribute>` +
      `<ac:adf-attribute key="text">${esc(text)}</ac:adf-attribute>` +
      `<ac:adf-attribute key="layout">default</ac:adf-attribute>` +
      `<ac:adf-attribute key="parameters"><ac:adf-parameter key="guestParams">${ps}</ac:adf-parameter></ac:adf-attribute>` +
      `</ac:adf-node><ac:adf-fallback><p>${esc(text)}</p></ac:adf-fallback></ac:adf-extension>`,
  );
}
