/** Minimal read-only element interface shared by DOM `Element` and the built-in parser. */
export interface XmlElement {
  localName: string;
  textContent: string | null;
  children: ArrayLike<XmlElement>;
  getAttribute(name: string): string | null;
}

class SimpleElement implements XmlElement {
  children: SimpleElement[] = [];
  text = '';
  constructor(
    public localName: string,
    public attributes: Record<string, string>,
  ) {}
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join('');
  }
  getAttribute(name: string): string | null {
    return name in this.attributes ? this.attributes[name] : null;
  }
}

const ENTITIES: Record<string, string> = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e] ?? m;
  });
}

/** Tiny dependency-free XML parser (elements, attributes, text, CDATA; no DTD). Returns the root element. */
export function parseXmlSimple(xml: string): XmlElement {
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/\s*([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/gi;
  const attrRe = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const stack: SimpleElement[] = [];
  let root: SimpleElement | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[1] !== undefined) {
      if (stack.length) stack[stack.length - 1].text += m[1];
    } else if (m[2] !== undefined) {
      const top = stack.pop();
      if (!top) throw new Error('XML: unexpected closing tag ' + m[2]);
    } else if (m[3] !== undefined) {
      const attributes: Record<string, string> = {};
      let a: RegExpExecArray | null;
      attrRe.lastIndex = 0;
      while ((a = attrRe.exec(m[4] ?? ''))) attributes[a[1]] = decode(a[2] ?? a[3]);
      const el = new SimpleElement(m[3].replace(/^.*:/, ''), attributes);
      if (stack.length) stack[stack.length - 1].children.push(el);
      else if (!root) root = el;
      if (!m[5]) stack.push(el);
    } else if (m[6] !== undefined && stack.length) {
      stack[stack.length - 1].text += decode(m[6]);
    }
  }
  if (!root) throw new Error('XML: no root element');
  return root;
}

/** Parses XML text with `DOMParser` when available, else with the built-in parser. */
export function parseXml(xml: string): XmlElement {
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const root = doc.documentElement;
    if (!root || root.localName === 'parsererror' || doc.getElementsByTagName('parsererror').length) {
      throw new Error('XML: parse error');
    }
    return root;
  }
  return parseXmlSimple(xml);
}

export function getChildren(el: XmlElement, localName?: string): XmlElement[] {
  const out: XmlElement[] = [];
  for (let i = 0; i < el.children.length; ++i) {
    if (localName === undefined || el.children[i].localName === localName) out.push(el.children[i]);
  }
  return out;
}

export function getChild(el: XmlElement, localName: string): XmlElement | undefined {
  return getChildren(el, localName)[0];
}

export function getText(el: XmlElement | undefined): string | undefined {
  const t = el?.textContent;
  return t == null ? undefined : t.trim();
}

export function getChildText(el: XmlElement, localName: string): string | undefined {
  return getText(getChild(el, localName));
}

/** Depth-first search for descendants with the given local name. */
export function getDescendants(el: XmlElement, localName: string, out: XmlElement[] = []): XmlElement[] {
  for (let i = 0; i < el.children.length; ++i) {
    const c = el.children[i];
    if (c.localName === localName) out.push(c);
    getDescendants(c, localName, out);
  }
  return out;
}
