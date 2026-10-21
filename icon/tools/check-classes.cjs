// Verify that a list of Tailwind utility classes actually exist in the
// compiled CSS — Tailwind v4 only emits the classes it saw in the source, so
// any class I hand-write into an injected page would be silently unstyled.
const fs = require('fs');
const css = fs.readFileSync('D:/minimax/coder/biu-ui/asar/dist/web/static/css/index.cbbc5cad.css', 'utf8');

const wanted = [
  'flex', 'flex-col', 'flex-1', 'flex-none', 'min-w-0', 'items-center', 'justify-between',
  'gap-1', 'gap-2', 'gap-3', 'gap-4', 'w-full', 'h-full', 'overflow-hidden', 'relative',
  'absolute', 'px-2', 'px-3', 'px-4', 'py-1', 'py-2', 'py-3', 'py-4', 'mt-1', 'mt-2', 'mt-4',
  'mb-1', 'mb-2', 'mb-4', 'text-xs', 'text-sm', 'text-base', 'text-lg', 'text-xl',
  'truncate', 'whitespace-nowrap', 'rounded-medium', 'rounded-lg', 'rounded-full',
  'font-bold', 'font-medium', 'font-normal', 'cursor-pointer', 'select-none', 'shrink-0',
  'text-foreground', 'text-foreground-500', 'text-primary', 'bg-content1', 'bg-content2',
  'bg-default', 'bg-default-100', 'bg-primary', 'text-danger', 'text-success',
  'hover:bg-default-200', 'hover:text-foreground', 'rounded-md', 'grid', 'w-8', 'h-8',
];

const missing = [];
for (const c of wanted) {
  // a utility exists if it appears as a class selector: ".cls" not followed by
  // another name character (so ".flex" does not match ".flex-col")
  const re = new RegExp('\\.' + c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-zA-Z0-9_-])');
  if (!re.test(css)) missing.push(c);
}
console.log('checked', wanted.length, 'classes; missing:', missing.length ? missing.join(', ') : '(none)');
