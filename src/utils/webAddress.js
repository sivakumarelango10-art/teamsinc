const OPENED = ['https:', 'http:', 'blob:'];

/** The address when it may be opened, or undefined. Rows can hold anything their writer sent, such as "javascript:". */
export function webAddress(address) {
  if (typeof address !== 'string' || !URL.canParse(address)) return undefined;
  return OPENED.includes(new URL(address).protocol) ? address : undefined;
}
